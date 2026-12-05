// Flows that move the person's funds on the DeFi page. Each one re-reads everything it depends on
// right before acting, and compares it with fixed constants instead of trusting what the backend or
// the page state says. The network calls are passed in, so the rules can be tested alone.

import type { DefiConfig, OfferView, Side, StatusView } from "../backend";
import { type Asset, fmtAmount, isUnbounded, takerLegs } from "./defi-format";
import { SEND_FEE, checkRecipient } from "./defi-wallet";
import { GOLDAO_LEDGER, ICP_LEDGER, TransferUnknown } from "./goldao-ledger";

/** The production canister. Offers are made and accepted only there. Fixed in the code on purpose. */
export const DEFI_CANISTER = "epksw-wiaaa-aaaad-agwna-cai";

/** Spender account of the desk: the label "DEFI" followed by zeros. Same bytes as the backend. */
export const DEFI_SPENDER_SUB: Uint8Array = (() => {
  const b = new Uint8Array(32);
  b.set([0x44, 0x45, 0x46, 0x49]);
  return b;
})();

/** An offer must stay open at least this long after the last check, so it cannot expire mid-flow. */
const MIN_LIFE_MS = 90_000;

/** The authorization for a payment ends by itself after this long, used or not. */
export const APPROVE_TTL_MS = 10 * 60_000;

/** An existing authorization that ends sooner than this is replaced instead of reused. */
export const ALLOWANCE_MIN_LIFE_MS = 6 * 60_000;

/**
 * Time of the canister in ms, as read with the desk settings. Every time decision of the flows uses
 * it, never the clock of the device, so the app and the desk always agree.
 */
export const deskNowMs = (config: DefiConfig): number =>
  Number(config.now / 1_000_000n);

/** When a new authorization ends, counted from the time of the canister. */
const approveExpiry = (config: DefiConfig): bigint =>
  config.now + BigInt(APPROVE_TTL_MS) * 1_000_000n;

/** Longest wait for a list refresh after an action. The action is already done; the lists catch up. */
export const REFRESH_WAIT_MS = 5_000;

/** The result of `p`, or `fallback` when it fails or takes longer than `ms`. */
export function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export type Failure = { ok: false; code: string; message: string };
export type Pass = { ok: true };

const fail = (code: string, message: string): Failure => ({
  ok: false,
  code,
  message,
});

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** What the person saw on screen when they chose the offer, including the swap fee shown. */
export type SeenOffer = Pick<
  OfferView,
  "id" | "side" | "sellAmount" | "askAmount"
> & { feeBps: bigint };

/** Config values that must match this app's own constants before any funds are touched. */
export function checkConfig(
  config: DefiConfig,
  isProduction: boolean,
): Pass | Failure {
  // The spender is the production canister, so any other deployment is refused whatever it reports.
  if (!isProduction) {
    return fail(
      "preview",
      "Offers cannot be made or accepted in preview mode.",
    );
  }
  if ((config.pause as string) !== "none") {
    return fail("paused", "The desk is paused. Try again later.");
  }
  if (!config.ledgersChecked) {
    return fail("closed", "The desk is not open yet.");
  }
  if (config.productionCanister !== DEFI_CANISTER) {
    return fail(
      "config",
      "The desk settings do not match this app. Reload the page.",
    );
  }
  if (
    config.goldaoLedger !== GOLDAO_LEDGER ||
    config.icpLedger !== ICP_LEDGER ||
    config.goldaoFee !== SEND_FEE.GOLDAO ||
    config.icpFee !== SEND_FEE.ICP ||
    !sameBytes(config.spenderSubaccount, DEFI_SPENDER_SUB)
  ) {
    return fail(
      "config",
      "The desk settings do not match this app. Reload the page.",
    );
  }
  return { ok: true };
}

/** The offer as it is now against what the person saw. */
export function checkOffer(
  seen: SeenOffer,
  fresh: OfferView | null,
  me: string,
  nowMs: number,
): Pass | Failure {
  if (!fresh) return fail("gone", "This offer is no longer available.");
  if (
    fresh.id !== seen.id ||
    fresh.side !== seen.side ||
    fresh.sellAmount !== seen.sellAmount ||
    fresh.askAmount !== seen.askAmount
  ) {
    return fail("changed", "This offer changed. Review it again.");
  }
  if (fresh.status.__kind__ !== "Open") {
    return fail("taken", "This offer is no longer open.");
  }
  if (fresh.maker.toText() === me) {
    return fail("own", "You cannot accept your own offer.");
  }
  if (Number(fresh.expiresAt / 1_000_000n) - nowMs < MIN_LIFE_MS) {
    return fail("expiring", "This offer is about to expire.");
  }
  return { ok: true };
}

export type AcceptDeps = {
  me: string;
  isProduction: () => Promise<boolean>;
  readConfig: () => Promise<DefiConfig>;
  /** A fresh read of one open offer, or null when it is not in the book anymore. */
  readOffer: (id: bigint, side: Side) => Promise<OfferView | null>;
  /** Balance and allowance straight from the ledger. An allowance ending before nowMs plus a margin counts as 0. */
  readBalance: (asset: Asset) => Promise<bigint>;
  readAllowance: (asset: Asset, nowMs: number) => Promise<bigint>;
  /** Authorizes the desk for exactly `amount`; the ledger drops it at `expiresAtNs`. */
  approve: (asset: Asset, amount: bigint, expiresAtNs: bigint) => Promise<void>;
  accept: (
    id: bigint,
    side: Side,
    sell: bigint,
    ask: bigint,
    feeBps: bigint,
  ) => Promise<{ ok: true; status: StatusView } | { ok: false; err: string }>;
  onStep?: (step: AcceptStep) => void;
};

export type AcceptStep = "check" | "approve" | "recheck" | "accept";

/** Wallets with a transfer whose result is not known. They cannot send again until the page is reloaded. */
const unsure = new Set<string>();

/** For tests only: forget an unconfirmed transfer. */
export function clearUnsureForTests(me: string): void {
  unsure.delete(me);
}

/** One operation at a time per wallet, whatever it is: they all spend the same balance. */
const busyWallets = new Set<string>();

const clean = (e: unknown): string => {
  const text = e instanceof Error ? e.message : String(e);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
};

/** The last call was sent but no answer came back: it may have gone through. */
const unknownOutcome = (me: string, e: unknown): Failure => {
  unsure.add(me);
  return fail(
    "unknown",
    `The result could not be confirmed (${clean(e)}). Check My offers and your balance, then reload the page before trying again.`,
  );
};

const UNSURE_MESSAGE =
  "A previous operation could not be confirmed. Check My offers and your balance, then reload the page before continuing.";

async function gate(
  deps: AcceptDeps,
  seen: SeenOffer,
): Promise<{ ok: true; config: DefiConfig } | Failure> {
  const [config, prod, offer] = await Promise.all([
    deps.readConfig(),
    deps.isProduction(),
    deps.readOffer(seen.id, seen.side),
  ]);
  const c = checkConfig(config, prod);
  if (!c.ok) return c;
  if (config.swapFeeBps !== seen.feeBps) {
    return fail("fee", "The swap fee changed. Review the offer again.");
  }
  const o = checkOffer(seen, offer, deps.me, deskNowMs(config));
  return o.ok ? { ok: true, config } : o;
}

/**
 * Accepts an offer. Before anything is authorized the offer, the desk settings, the balance and
 * the authorization are read. Right before the desk is asked to take the payment, the balance and
 * the authorization are read again from the ledger. Nothing is sent when any of them does not hold.
 */
export async function runAccept(
  deps: AcceptDeps,
  seen: SeenOffer,
): Promise<{ ok: true; status: StatusView } | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail(
      "busy",
      "Another operation is in progress. Wait for it to finish.",
    );
  }
  if (unsure.has(deps.me)) return fail("unsure", UNSURE_MESSAGE);
  busyWallets.add(deps.me);
  let reachedFinalCall = false;
  try {
    const { pay } = takerLegs(seen);
    const fee = SEND_FEE[pay.asset];
    const need = pay.amount + fee;

    deps.onStep?.("check");
    const first = await gate(deps, seen);
    if (!first.ok) return first;
    const nowMs = deskNowMs(first.config);
    const [balance, allowance] = await Promise.all([
      deps.readBalance(pay.asset),
      deps.readAllowance(pay.asset, nowMs),
    ]);
    // An authorization of exactly this payment is reused. Any other one, smaller or larger, is
    // replaced by one of the exact amount, so nothing more than the payment stays authorized.
    const approveFee = allowance === need ? 0n : fee;
    if (balance < need + approveFee) {
      return fail(
        "funds",
        `Not enough ${pay.asset}. You need the payment plus the network fees.`,
      );
    }

    if (allowance !== need) {
      deps.onStep?.("approve");
      await deps.approve(pay.asset, need, approveExpiry(first.config));
    }

    // Only the ledger is read again: its answers are verified. The desk repeats its own checks.
    deps.onStep?.("recheck");
    const [balance2, allowance2] = await Promise.all([
      deps.readBalance(pay.asset),
      deps.readAllowance(pay.asset, nowMs),
    ]);
    if (allowance2 < need) {
      return fail(
        "allowance",
        "The authorization is missing. Nothing was paid.",
      );
    }
    if (balance2 < need) {
      return fail("funds", `Not enough ${pay.asset} to complete the payment.`);
    }

    deps.onStep?.("accept");
    reachedFinalCall = true;
    const res = await deps.accept(
      seen.id,
      seen.side,
      seen.sellAmount,
      seen.askAmount,
      seen.feeBps,
    );
    if (!res.ok) return fail("rejected", clean(res.err));
    return { ok: true, status: res.status };
  } catch (e) {
    return reachedFinalCall
      ? unknownOutcome(deps.me, e)
      : fail("error", clean(e));
  } finally {
    busyWallets.delete(deps.me);
  }
}

export type SendDeps = {
  me: string;
  /** Principals that must never receive tokens from the wallet. */
  blocked: readonly string[];
  readBalance: (asset: Asset) => Promise<bigint>;
  transfer: (asset: Asset, to: string, amount: bigint) => Promise<void>;
};

/**
 * Sends tokens from the person's wallet. The address and the funds are checked again right before
 * signing, and a second send from the same wallet cannot start while one is in progress.
 */
export async function runSend(
  deps: SendDeps,
  input: { asset: Asset; to: string; amount: bigint },
): Promise<Pass | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail(
      "busy",
      "Another operation is in progress. Wait for it to finish.",
    );
  }
  if (unsure.has(deps.me)) {
    return fail("unsure", UNSURE_MESSAGE);
  }
  busyWallets.add(deps.me);
  try {
    const to = checkRecipient(input.to, deps.me, deps.blocked);
    if (!to.ok) return fail("recipient", to.reason);
    if (input.amount <= 0n) return fail("amount", "Enter an amount.");
    const balance = await deps.readBalance(input.asset);
    if (balance < input.amount + SEND_FEE[input.asset]) {
      return fail(
        "funds",
        `Not enough ${input.asset}. The network fee is paid on top.`,
      );
    }
    await deps.transfer(input.asset, to.principal, input.amount);
    return { ok: true };
  } catch (e) {
    // "unknown": the transfer may have gone through, so the person must check before trying again.
    if (e instanceof TransferUnknown) unsure.add(deps.me);
    return fail(e instanceof TransferUnknown ? "unknown" : "error", clean(e));
  } finally {
    busyWallets.delete(deps.me);
  }
}

export type CreateStep = "check" | "approve" | "recheck" | "create";

export type CreateInput = Pick<
  OfferView,
  "side" | "sellAmount" | "askAmount"
> & {
  expiresInSeconds: bigint;
};

export type CreateDeps = {
  me: string;
  isProduction: () => Promise<boolean>;
  readConfig: () => Promise<DefiConfig>;
  readBalance: (asset: Asset) => Promise<bigint>;
  readAllowance: (asset: Asset, nowMs: number) => Promise<bigint>;
  approve: (asset: Asset, amount: bigint, expiresAtNs: bigint) => Promise<void>;
  create: (
    input: CreateInput,
  ) => Promise<{ ok: true; id: bigint } | { ok: false; err: string }>;
  onStep?: (step: CreateStep) => void;
};

/** Why these terms cannot be published, or null when they are inside the limits of the desk. */
export function termsProblem(
  config: DefiConfig,
  input: CreateInput,
): string | null {
  const { get: sell, pay: ask } = takerLegs(input);
  const range = (asset: Asset) =>
    asset === "GOLDAO"
      ? { min: config.goldaoMin, max: config.goldaoMax }
      : { min: config.icpMin, max: config.icpMax };
  const s = range(sell.asset);
  const a = range(ask.asset);
  const between = (min: bigint, max: bigint, asset: Asset) =>
    isUnbounded(max)
      ? `at least ${fmtAmount(min, asset)} ${asset}`
      : `between ${fmtAmount(min, asset)} and ${fmtAmount(max, asset)} ${asset}`;
  if (input.sellAmount < s.min || input.sellAmount > s.max) {
    return `You can offer ${between(s.min, s.max, sell.asset)}.`;
  }
  if (input.askAmount < a.min || input.askAmount > a.max) {
    return `You can ask ${between(a.min, a.max, ask.asset)}.`;
  }
  const lifeNs = input.expiresInSeconds * 1_000_000_000n;
  if (lifeNs < config.minExpiryNs || lifeNs > config.maxExpiryNs) {
    return "Choose another expiry time.";
  }
  return null;
}

/**
 * Publishes an offer. The tokens to sell are authorized for exactly the amount plus the fee, then
 * the desk moves them into escrow. Balance and authorization are read again from the ledger between
 * the two steps.
 */
export async function runCreate(
  deps: CreateDeps,
  input: CreateInput,
): Promise<{ ok: true; id: bigint } | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail(
      "busy",
      "Another operation is in progress. Wait for it to finish.",
    );
  }
  if (unsure.has(deps.me)) return fail("unsure", UNSURE_MESSAGE);
  busyWallets.add(deps.me);
  let reachedFinalCall = false;
  try {
    const { get: sell } = takerLegs(input);
    const fee = SEND_FEE[sell.asset];
    const need = input.sellAmount + fee;

    deps.onStep?.("check");
    const first = await createGate(deps, input);
    if (!first.ok) return first;
    const nowMs = deskNowMs(first.config);
    const [balance, allowance] = await Promise.all([
      deps.readBalance(sell.asset),
      deps.readAllowance(sell.asset, nowMs),
    ]);
    // Same rule as for a payment: only an authorization of exactly this amount is reused.
    const approveFee = allowance === need ? 0n : fee;
    if (balance < need + approveFee) {
      return fail(
        "funds",
        `Not enough ${sell.asset}. You need the amount plus the network fees.`,
      );
    }

    if (allowance !== need) {
      deps.onStep?.("approve");
      await deps.approve(sell.asset, need, approveExpiry(first.config));
    }

    deps.onStep?.("recheck");
    const [balance2, allowance2] = await Promise.all([
      deps.readBalance(sell.asset),
      deps.readAllowance(sell.asset, nowMs),
    ]);
    if (allowance2 < need) {
      return fail(
        "allowance",
        "The authorization is missing. Nothing was locked.",
      );
    }
    if (balance2 < need) {
      return fail("funds", `Not enough ${sell.asset} to lock the offer.`);
    }

    deps.onStep?.("create");
    reachedFinalCall = true;
    const res = await deps.create(input);
    if (!res.ok) return fail("rejected", clean(res.err));
    return { ok: true, id: res.id };
  } catch (e) {
    return reachedFinalCall
      ? unknownOutcome(deps.me, e)
      : fail("error", clean(e));
  } finally {
    busyWallets.delete(deps.me);
  }
}

async function createGate(
  deps: CreateDeps,
  input: CreateInput,
): Promise<{ ok: true; config: DefiConfig } | Failure> {
  const [config, prod] = await Promise.all([
    deps.readConfig(),
    deps.isProduction(),
  ]);
  const c = checkConfig(config, prod);
  if (!c.ok) return c;
  const problem = termsProblem(config, input);
  return problem ? fail("terms", problem) : { ok: true, config };
}
