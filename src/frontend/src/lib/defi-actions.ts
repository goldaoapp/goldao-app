// Flows that move the person's funds on the DeFi page. Ledgers and the desk account always come from
// the constants of this app, never from what the backend reports. The checks here only spare the
// person a fee or a call that would fail: the desk and the ledgers enforce the rules themselves.
// The network calls are passed in, so the rules can be tested alone.

import type { DefiConfig, OfferView, Side, StatusView } from "../backend";
import { type Asset, fmtAmount, isUnbounded, takerLegs } from "./defi-format";
import { partAsk, partProblem } from "./defi-parts";
import { SEND_FEE, checkRecipient } from "./defi-wallet";
import { TransferUnknown } from "./goldao-ledger";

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

/**
 * What the person saw on screen when they chose the offer: its terms, how much of it was already
 * sold, how much they take and the swap fee shown.
 */
export type SeenOffer = Pick<
  OfferView,
  "id" | "side" | "sellAmount" | "askAmount" | "filled" | "minPart"
> & { feeBps: bigint; take: bigint };

/** Whether the desk takes new operations, and charges the fees this app counts with. */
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
  // The fees go into the amount authorized, so a different fee would waste an authorization.
  if (config.goldaoFee !== SEND_FEE.GOLDAO || config.icpFee !== SEND_FEE.ICP) {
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
  if (!fresh) return fail("gone", "This offer is busy or no longer available.");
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
  if (fresh.filled !== seen.filled) {
    return fail(
      "filled",
      "Someone else took part of this offer first. Review it again.",
    );
  }
  const size = partProblem(fresh, seen.take);
  if (size) return fail("size", size);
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
  /** The offers where the person is maker or taker, read fresh. */
  readMine: () => Promise<OfferView[]>;
  /** Balance and allowance straight from the ledger. An allowance ending before nowMs plus a margin counts as 0. */
  readBalance: (asset: Asset) => Promise<bigint>;
  readAllowance: (asset: Asset, nowMs: number) => Promise<bigint>;
  /** Authorizes the desk for exactly `amount`; the ledger drops it at `expiresAtNs`. */
  approve: (asset: Asset, amount: bigint, expiresAtNs: bigint) => Promise<void>;
  accept: (
    seen: SeenOffer,
  ) => Promise<
    { ok: true; n: bigint; status: StatusView } | { ok: false; err: string }
  >;
  onStep?: (step: AcceptStep) => void;
};

export type AcceptStep = "check" | "approve" | "accept";

/** Wallets with a transfer whose result is not known. They cannot send again until the page is reloaded. */
const unsure = new Set<string>();

/** For tests only: forget an unconfirmed transfer. */
export function clearUnsureForTests(me: string): void {
  unsure.delete(me);
}

/** One operation at a time per wallet, whatever it is: they all spend the same balance. */
const busyWallets = new Set<string>();

const BUSY_MESSAGE = "Another operation is in progress. Wait for it to finish.";

/** Runs `job` only when no other tab of this browser is operating the same wallet. */
async function withWalletLock<T>(
  me: string,
  job: () => Promise<T>,
): Promise<T | Failure> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return job();
  return locks.request(
    `goldao-wallet-${me}`,
    { ifAvailable: true },
    async (lock) => (lock ? job() : fail("busy", BUSY_MESSAGE)),
  );
}

const NETWORK_MESSAGE =
  "Could not reach the network. Check your connection and try again.";

/** Signs that a message comes from the network layer and not from this app. */
const TECHNICAL = /fetch|network|request|status:|body:|https?:|replica|\n/i;

/** A thrown error as the person should read it. The technical detail stays in the console. */
const clean = (e: unknown): string => {
  const text = e instanceof Error ? e.message : String(e);
  if (text.length <= 200 && !TECHNICAL.test(text)) return text;
  console.error(e);
  return NETWORK_MESSAGE;
};

/** The last call was sent but no answer came back: it may have gone through. */
const unknownOutcome = (me: string, e: unknown): Failure => {
  unsure.add(me);
  console.error(e);
  return fail(
    "unknown",
    "The result could not be confirmed. Check My offers and your balance, then reload the page before trying again.",
  );
};

const UNSURE_MESSAGE =
  "A previous operation could not be confirmed. Check My offers and your balance, then reload the page before continuing.";

/** True while a payment of this person is in progress or under review: the desk takes no other. */
export function hasPendingPayment(mine: OfferView[], me: string): boolean {
  return mine.some(
    (o) =>
      o.taker?.toText() === me &&
      (o.status.__kind__ === "Locked" ||
        (o.status.__kind__ === "NeedsReview" &&
          String(o.status.NeedsReview) === "ask")),
  );
}

async function gate(
  deps: AcceptDeps,
  seen: SeenOffer,
): Promise<{ ok: true; config: DefiConfig } | Failure> {
  const [config, prod, offer, mine] = await Promise.all([
    deps.readConfig(),
    deps.isProduction(),
    deps.readOffer(seen.id, seen.side),
    deps.readMine(),
  ]);
  const c = checkConfig(config, prod);
  if (!c.ok) return c;
  if (config.swapFeeBps !== seen.feeBps) {
    return fail("fee", "The swap fee changed. Review the offer again.");
  }
  if (hasPendingPayment(mine, deps.me)) {
    return fail(
      "pending",
      "You have a payment in progress. Wait for it to finish.",
    );
  }
  const o = checkOffer(seen, offer, deps.me, deskNowMs(config));
  return o.ok ? { ok: true, config } : o;
}

export type Accepted = { ok: true; n: bigint; status: StatusView };

/**
 * Buys all or part of an offer. Before anything is authorized the offer, the desk settings, the balance and
 * the authorization are read, so no authorization fee is spent on an offer that cannot be taken.
 * The desk checks the balance and the authorization again on the ledger before it moves anything.
 */
export function runAccept(
  deps: AcceptDeps,
  seen: SeenOffer,
): Promise<Accepted | Failure> {
  return withWalletLock(deps.me, () => acceptNow(deps, seen));
}

async function acceptNow(
  deps: AcceptDeps,
  seen: SeenOffer,
): Promise<Accepted | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail("busy", BUSY_MESSAGE);
  }
  if (unsure.has(deps.me)) return fail("unsure", UNSURE_MESSAGE);
  busyWallets.add(deps.me);
  let reachedFinalCall = false;
  try {
    const { pay } = takerLegs(seen);
    const size = partProblem(seen, seen.take);
    if (size) return fail("size", size);
    const fee = SEND_FEE[pay.asset];
    const need = partAsk(seen, seen.take) + fee;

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

    deps.onStep?.("accept");
    reachedFinalCall = true;
    const res = await deps.accept(seen);
    if (!res.ok) return fail("rejected", res.err);
    return { ok: true, n: res.n, status: res.status };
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
  transfer: (asset: Asset, to: string, amount: bigint) => Promise<void>;
};

/**
 * Sends tokens from the person's wallet. The address and the funds are checked again right before
 * signing, and a second send from the same wallet cannot start while one is in progress.
 */
export function runSend(
  deps: SendDeps,
  input: { asset: Asset; to: string; amount: bigint },
): Promise<Pass | Failure> {
  return withWalletLock(deps.me, () => sendNow(deps, input));
}

async function sendNow(
  deps: SendDeps,
  input: { asset: Asset; to: string; amount: bigint },
): Promise<Pass | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail("busy", BUSY_MESSAGE);
  }
  if (unsure.has(deps.me)) {
    return fail("unsure", UNSURE_MESSAGE);
  }
  busyWallets.add(deps.me);
  try {
    const to = checkRecipient(input.to, deps.me, deps.blocked);
    if (!to.ok) return fail("recipient", to.reason);
    if (input.amount <= 0n) return fail("amount", "Enter an amount.");
    // The ledger refuses a transfer the balance cannot cover, without charging a fee.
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

export type CreateStep = "check" | "approve" | "create";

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
  /** The offers where the person is maker or taker, read fresh. */
  readMine: () => Promise<OfferView[]>;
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
 * the desk moves them into escrow. The ledger refuses the deposit when either is missing.
 */
export function runCreate(
  deps: CreateDeps,
  input: CreateInput,
): Promise<{ ok: true; id: bigint } | Failure> {
  return withWalletLock(deps.me, () => createNow(deps, input));
}

async function createNow(
  deps: CreateDeps,
  input: CreateInput,
): Promise<{ ok: true; id: bigint } | Failure> {
  if (busyWallets.has(deps.me)) {
    return fail("busy", BUSY_MESSAGE);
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

    deps.onStep?.("create");
    reachedFinalCall = true;
    const res = await deps.create(input);
    if (!res.ok) return fail("rejected", res.err);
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
  const [config, prod, mine] = await Promise.all([
    deps.readConfig(),
    deps.isProduction(),
    deps.readMine(),
  ]);
  const c = checkConfig(config, prod);
  if (!c.ok) return c;
  if (hasPendingPayment(mine, deps.me)) {
    return fail(
      "pending",
      "You have a payment in progress. Wait for it to finish.",
    );
  }
  const problem = termsProblem(config, input);
  return problem ? fail("terms", problem) : { ok: true, config };
}
