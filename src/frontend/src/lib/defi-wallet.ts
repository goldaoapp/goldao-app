// Pure helpers of the DeFi wallet tab: amounts typed by the person, the recipient address and
// what is locked in offers. Nothing here talks to the network.

import { Principal } from "@icp-sdk/core/principal";
import type { OfferView, Side, StatusView } from "../backend";
import type { Asset } from "./defi-format";

const E8S = 100_000_000n;
const SELL_GOLDAO = "sellGoldao" as Side;

/** Fee of a transfer, per asset. Same constants as the ledgers. */
export const SEND_FEE: Record<Asset, bigint> = {
  GOLDAO: 1_000_000_000n,
  ICP: 10_000n,
};

/** "12.5" -> 1_250_000_000n. Plain decimals only, at most 8 decimals, never zero or negative. */
export function parseAmount(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d{1,15}(\.\d{1,8})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  const value = BigInt(whole) * E8S + BigInt(frac.padEnd(8, "0"));
  return value > 0n ? value : null;
}

/**
 * An amount typed by the person, with a dot or a comma for decimals. A comma followed by exactly
 * three digits is refused: it could be a thousands separator.
 */
export function parseTyped(text: string): bigint | null {
  const t = text.trim();
  const comma = /^(\d+),(\d+)$/.exec(t);
  if (!comma) return parseAmount(t);
  return comma[2].length === 3 ? null : parseAmount(`${comma[1]}.${comma[2]}`);
}

/** e8s -> exact decimal text without grouping, for input fields. "1250000000" -> "12.5". */
export function fmtExact(e8s: bigint): string {
  const whole = e8s / E8S;
  const frac = (e8s % E8S).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** The most that can be sent from a balance, with the fee paid on top. */
export function maxSendable(balance: bigint, asset: Asset): bigint {
  const fee = SEND_FEE[asset];
  return balance > fee ? balance - fee : 0n;
}

export type Recipient =
  | { ok: true; principal: string }
  | { ok: false; reason: string };

/**
 * Checks a typed address. Only plain principals are accepted: an exchange account ID (64 hex
 * characters) or an address with a subaccount would send funds somewhere this wallet cannot reach.
 * `blocked` are principals that must never receive tokens from here (ledgers, this app's canister).
 */
export function checkRecipient(
  text: string,
  me: string | null,
  blocked: readonly string[],
): Recipient {
  const t = text.trim();
  if (!t) return { ok: false, reason: "Enter the recipient address." };
  if (/^[0-9a-fA-F]{64}$/.test(t)) {
    return {
      ok: false,
      reason:
        "This looks like an account ID. Only principal addresses are supported.",
    };
  }
  if (t.includes(".")) {
    return {
      ok: false,
      reason: "Addresses with a subaccount are not supported.",
    };
  }
  let principal: Principal;
  try {
    principal = Principal.fromText(t);
  } catch {
    return { ok: false, reason: "That is not a valid address." };
  }
  const canonical = principal.toText();
  if (canonical !== t) {
    return { ok: false, reason: "That is not a valid address." };
  }
  if (principal.isAnonymous()) {
    return { ok: false, reason: "That address cannot receive tokens." };
  }
  if (me && canonical === me) {
    return { ok: false, reason: "That is your own address." };
  }
  if (SYSTEM_PRINCIPALS.includes(canonical) || blocked.includes(canonical)) {
    return {
      ok: false,
      reason: "Tokens sent to that address could not be recovered.",
    };
  }
  return { ok: true, principal: canonical };
}

/** Canisters of the Internet Computer system. Tokens sent to them are burned or lost. */
const SYSTEM_PRINCIPALS: readonly string[] = [
  "aaaaa-aa",
  "rrkah-fqaaa-aaaaa-aaaaq-cai",
  "rwlgt-iiaaa-aaaaa-aaaaa-cai",
  "r7inp-6aaaa-aaaaa-aaabq-cai",
  "rkp4c-7iaaa-aaaaa-aaaca-cai",
  "rno2w-sqaaa-aaaaa-aaacq-cai",
  "renrk-eyaaa-aaaaa-aaada-cai",
  "qoctq-giaaa-aaaaa-aaaea-cai",
  "qaa6y-5yaaa-aaaaa-aaafa-cai",
  "qhbym-qaaaa-aaaaa-aaafq-cai",
];

/** A user principal is 29 bytes. Anything else is a canister: sending is allowed only with a warning. */
export function looksLikeCanister(principal: string): boolean {
  try {
    return Principal.fromText(principal).toUint8Array().length !== 29;
  } catch {
    return false;
  }
}

// Escrow that still belongs to the maker. Once the buyer has paid (Paid, or a review of the payout),
// the escrow belongs to the buyer and is no longer counted.
const LOCKED_KINDS = new Set<StatusView["__kind__"]>([
  "Creating",
  "Open",
  "Locked",
  "Refunding",
  "NeedsReview",
]);

function stillMakers(status: StatusView): boolean {
  if (!LOCKED_KINDS.has(status.__kind__)) return false;
  return !(
    status.__kind__ === "NeedsReview" && String(status.NeedsReview) === "payout"
  );
}

export type LockedItem = {
  id: bigint;
  asset: Asset;
  amount: bigint;
  status: StatusView;
};

/** Tokens the person has in escrow for their own offers. They cannot be withdrawn from here. */
export function lockedInOffers(
  offers: readonly OfferView[],
  me: string | null,
): { total: Record<Asset, bigint>; items: LockedItem[] } {
  const total: Record<Asset, bigint> = { GOLDAO: 0n, ICP: 0n };
  const items: LockedItem[] = [];
  if (!me) return { total, items };
  for (const o of offers) {
    if (o.maker.toText() !== me) continue;
    if (!stillMakers(o.status)) continue;
    const asset: Asset = o.side === SELL_GOLDAO ? "GOLDAO" : "ICP";
    // What was already sold in parts is not in escrow anymore.
    const amount = o.sellAmount > o.filled ? o.sellAmount - o.filled : 0n;
    total[asset] += amount;
    items.push({ id: o.id, asset, amount, status: o.status });
  }
  return { total, items };
}
