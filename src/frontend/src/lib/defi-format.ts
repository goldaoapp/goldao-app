// Pure helpers of the DeFi page: amounts, prices, times and plain-language statuses.
// Nothing here talks to the network, and nothing here depends on another page.

import { POOLS } from "@/lib/api";
import type { OfferView, Side, StatusView, TradeView } from "../backend";

export type Asset = "GOLDAO" | "ICP";

// The side as the backend sends it. Compared as a string so this file loads without the generated actor.
const SELL_GOLDAO = "sellGoldao" as Side;

const E8S = 100_000_000n;
const NS_PER_MS = 1_000_000n;

/** Maximum decimals shown per asset. Amounts are always rounded down, never up. */
const DECIMALS: Record<Asset, number> = { GOLDAO: 2, ICP: 4 };

/** e8s -> "1,234.56". Rounds down, groups thousands and drops trailing zeros. */
export function fmtAmount(e8s: bigint, asset: Asset): string {
  const decimals = DECIMALS[asset];
  const unit = E8S / 10n ** BigInt(decimals);
  const cents = e8s / unit;
  const scale = 10n ** BigInt(decimals);
  const whole = (cents / scale).toLocaleString("en-US");
  const frac = (cents % scale).toString().padStart(decimals, "0");
  const trimmed = frac.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

/**
 * The exact amount, all 8 decimals kept (trailing zeros dropped), with a thousands separator.
 * Used for what a person pays or sends, so the screen never shows less than what leaves the wallet.
 */
export function fmtAmountExact(e8s: bigint): string {
  const whole = (e8s / E8S).toLocaleString("en-US");
  const frac = (e8s % E8S).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** GOLDAO per 1 ICP of an offer. Display only. */
export function rateOf(
  o: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
) {
  const { goldao, icp } = goldaoIcp(o);
  return icp === 0n ? 0 : Number(goldao) / Number(icp);
}

/**
 * GOLDAO per 1 ICP as the taker really lives it: for an offer that sells GOLDAO, the GOLDAO received
 * per ICP spent; for an offer that sells ICP, the GOLDAO spent per ICP received. It counts the two
 * fees of the payment, the release fee of the escrow and the swap fee. Display and ordering only.
 */
export function netRateOf(
  o: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
  fees: Record<Asset, bigint>,
  swapFeeBps: bigint,
): number {
  const { get, pay } = takerLegs(o);
  const got = takerReceives(get.amount, fees[get.asset], swapFeeBps);
  const spent = pay.amount + 2n * fees[pay.asset];
  if (got === 0n || spent === 0n) return 0;
  return get.asset === "GOLDAO"
    ? Number(got) / Number(spent)
    : Number(spent) / Number(got);
}

/** A rate in GOLDAO per ICP, with a thousands separator and one decimal below 1,000. */
export function fmtRate(r: number): string {
  if (r >= 1000) return Math.round(r).toLocaleString("en-US");
  return r.toFixed(1);
}

/** GOLDAO per ICP of the newest trade, or null when there is none. The backend lists trades oldest first. */
export function lastTradeRate(
  trades: Array<Pick<TradeView, "goldao" | "icp">>,
): number | null {
  const t = trades[trades.length - 1];
  if (!t || t.icp === 0n) return null;
  return Number(t.goldao) / Number(t.icp);
}

/** True when the price of offer `a` is lower than or equal to the price of offer `b`. Exact, no rounding. */
export function priceAtOrBelow(
  a: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
  b: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
): boolean {
  const x = goldaoIcp(a);
  const y = goldaoIcp(b);
  return x.icp * y.goldao <= y.icp * x.goldao;
}

/** The gap between the best buy rate and the best sell rate, in percent of the sell rate shown first. */
export function spreadPercent(
  bestSell: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
  bestBuy: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
): number | null {
  const ask = rateOf(bestSell);
  if (ask <= 0) return null;
  return (rateOf(bestBuy) / ask - 1) * 100;
}

/** Pages of one side joined in order, without repeats, cut to `limit` offers. */
export function mergeOfferPages(
  pages: OfferView[][],
  limit: number,
): OfferView[] {
  const seen = new Set<string>();
  const out: OfferView[] = [];
  for (const page of pages) {
    for (const o of page) {
      const key = o.id.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(o);
    }
  }
  return out.slice(0, limit);
}

/** The GOLDAO and ICP amounts of an offer, whatever its side. */
export function goldaoIcp(
  o: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
) {
  return o.side === SELL_GOLDAO
    ? { goldao: o.sellAmount, icp: o.askAmount }
    : { goldao: o.askAmount, icp: o.sellAmount };
}

export type Leg = { asset: Asset; amount: bigint };

/** What the person taking the offer pays and receives. */
export function takerLegs(
  o: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
): {
  pay: Leg;
  get: Leg;
} {
  return o.side === SELL_GOLDAO
    ? {
        get: { asset: "GOLDAO", amount: o.sellAmount },
        pay: { asset: "ICP", amount: o.askAmount },
      }
    : {
        get: { asset: "ICP", amount: o.sellAmount },
        pay: { asset: "GOLDAO", amount: o.askAmount },
      };
}

/** Direction of the ICPSwap pool for a payment in `asset` (token0 = ICP, token1 = GOLDAO). */
export function swapDirection(payAsset: Asset): boolean {
  const icpToGoldao = POOLS.GOLDAO_ICP.zeroForOne;
  return payAsset === "ICP" ? icpToGoldao : !icpToGoldao;
}

/**
 * How much better the offer is than swapping the same payment on ICPSwap, in percent.
 * Positive means the offer gives more. Null when there is no quote.
 */
export function deltaVsSwap(
  receive: bigint,
  swapOut: bigint | null | undefined,
): number | null {
  if (swapOut === null || swapOut === undefined || swapOut <= 0n) return null;
  return ((Number(receive) - Number(swapOut)) / Number(swapOut)) * 100;
}

/** How much more (positive) or less (negative) the offer gives than ICPSwap, or null with no quote. */
export function gainVsSwap(
  receive: bigint,
  swapOut: bigint | null | undefined,
): bigint | null {
  if (swapOut === null || swapOut === undefined || swapOut <= 0n) return null;
  return receive - swapOut;
}

/** A fee with a fixed number of decimals, rounded half up: 2 for GOLDAO ("5.50"), 4 for ICP. */
export function fmtFee(e8s: bigint, asset: Asset): string {
  const decimals = DECIMALS[asset];
  const unit = E8S / 10n ** BigInt(decimals);
  const scale = 10n ** BigInt(decimals);
  const units = (e8s + unit / 2n) / unit;
  const whole = (units / scale).toLocaleString("en-US");
  return `${whole}.${(units % scale).toString().padStart(decimals, "0")}`;
}

/** What the taker really gets per unit paid once their own two fees (authorize and pay) are counted. */
export function afterTakerFees(
  receive: bigint,
  pay: bigint,
  payFee: bigint,
): bigint {
  const spent = pay + 2n * payFee;
  return spent > 0n ? (receive * pay) / spent : receive;
}

/** Offers shown per side of the order book, and how many more each "Show more" adds. */
export const BOOK_PACK = 10;

/** The comparison as a short chip text: "+1.5%" when the offer gives more, "−8.8%" when it gives less. */
export function fmtDeltaShort(d: number): string {
  const text = Math.abs(d).toFixed(1);
  if (text === "0.0") return "0.0%";
  return d > 0 ? `+${text}%` : `\u2212${text}%`;
}

/** The comparison as a sentence fragment: "+15.7% more" or "3.0% less". */
export function fmtMore(d: number): string {
  const text = Math.abs(d).toFixed(1);
  if (text === "0.0") return "same";
  return d > 0 ? `+${text}% more` : `${text}% less`;
}

/** Nanoseconds since the epoch -> milliseconds. */
export function nsToMs(ns: bigint): number {
  return Number(ns / NS_PER_MS);
}

/** "6d 4h", "20h", "35m" or "Expired". */
export function timeLeft(expiresAtNs: bigint, nowMs: number): string {
  const ms = nsToMs(expiresAtNs) - nowMs;
  if (ms > NO_EXPIRY_FROM_MS) return "No expiry";
  if (ms <= 0) return "Expired";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

/** An offer that expires further away than this was published without an expiry. */
const NO_EXPIRY_FROM_MS = 10 * 365 * 86_400_000;

/** A limit this large means the desk has no maximum. */
export const isUnbounded = (max: bigint): boolean => max >= 10n ** 18n;

/** Official explorer page of one ICP ledger block. */
export const icpBlockUrl = (block: bigint): string =>
  `https://dashboard.internetcomputer.org/tokens/tx/${block.toString()}`;

/** Explorer page of a block of the GOLDAO ledger. */
export const goldaoBlockUrl = (block: bigint): string =>
  `https://dashboard.internetcomputer.org/tokens/tyyy3-4aaaa-aaaaq-aab7a-cai/tx/${block.toString()}`;

/** True when a new taker can accept the offer right now. */
export function isTradable(o: OfferView, nowMs: number): boolean {
  return o.status.__kind__ === "Open" && nsToMs(o.expiresAt) > nowMs;
}

export type Tone = "good" | "warn" | "gold" | "mute";

export type StatusInfo = { label: string; tone: Tone; help: string };

/** Plain-language status of an offer for the person who made it. */
export function statusInfo(s: StatusView): StatusInfo {
  switch (s.__kind__) {
    case "Creating":
      return {
        label: "Publishing",
        tone: "gold",
        help: "Your tokens are being moved into escrow. The offer opens when that is confirmed.",
      };
    case "Open":
      return { label: "Open", tone: "gold", help: "Waiting for a taker." };
    case "Locked":
      return {
        label: "Paying",
        tone: "warn",
        help: "A payment is in progress. Keep this page open.",
      };
    case "Paid":
      return {
        label: "Settling",
        tone: "warn",
        help: "The payment to the maker has been made and the escrow is being released to the taker. Keep this page open or come back later.",
      };
    case "Refunding":
      return {
        label: "Refunding",
        tone: "warn",
        help: "The escrow is being returned to the maker. Keep this page open or come back later.",
      };
    case "Completed":
      return { label: "Completed", tone: "good", help: "The trade is done." };
    case "Cancelled":
      return {
        label: "Cancelled",
        tone: "mute",
        help: "The escrow was returned to the maker.",
      };
    case "NeedsReview":
      return {
        label: "Under review",
        tone: "warn",
        help: "Under review. An admin has to check it. The funds stay where they are.",
      };
  }
}

/** Offers that still need someone to push them forward. */
export function isPending(s: StatusView): boolean {
  return (
    s.__kind__ === "Creating" ||
    s.__kind__ === "Locked" ||
    s.__kind__ === "Paid" ||
    s.__kind__ === "Refunding"
  );
}

/**
 * Own offers that need a push: a transfer still pending, or an open offer past its expiry. With `me`,
 * a deposit in progress is pushed only by its maker and a payment in progress only by its taker,
 * the same rule the desk applies.
 */
export function needsAdvance(
  o: OfferView,
  nowMs: number,
  me?: string,
): boolean {
  if (me !== undefined) {
    if (o.status.__kind__ === "Creating" && o.maker.toText() !== me) {
      return false;
    }
    if (
      o.status.__kind__ === "Locked" &&
      o.taker?.toText() !== me &&
      o.maker.toText() !== me
    ) {
      return false;
    }
  }
  if (isPending(o.status)) return true;
  return o.status.__kind__ === "Open" && nsToMs(o.expiresAt) <= nowMs;
}

/** What the destination receives from an escrow release or refund: the amount minus the ledger fee. */
export function afterReleaseFee(amount: bigint, fee: bigint): bigint {
  return amount > fee ? amount - fee : 0n;
}

/**
 * Swap fee of a trade, as the desk computes it: basis points of the amount sold, and zero when it
 * would not cover the ledger fee of sending it to the treasury.
 */
export function swapFeeOf(
  amount: bigint,
  ledgerFee: bigint,
  bps: bigint,
): bigint {
  const c = (amount * bps) / 10_000n;
  return c > ledgerFee ? c : 0n;
}

/** What the taker receives from the escrow: the amount minus the ledger fee and the swap fee. */
export function takerReceives(
  amount: bigint,
  ledgerFee: bigint,
  bps: bigint,
): bigint {
  const cost = ledgerFee + swapFeeOf(amount, ledgerFee, bps);
  return amount > cost ? amount - cost : 0n;
}

/** Basis points as a percentage: 30n -> "0.3%". */
export function fmtBps(bps: bigint): string {
  const whole = bps / 100n;
  const rest = (bps % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return rest ? `${whole}.${rest}%` : `${whole}%`;
}

/** Operation log codes written by the backend, as short labels. */
export function activityLabel(code: string): string {
  switch (code) {
    case "created":
      return "Offer opened";
    case "accept_failed":
      return "Accept failed";
    case "paid":
      return "Taker paid";
    case "completed":
      return "Trade completed";
    case "cancel":
      return "Cancel requested";
    case "expired":
      return "Offer expired";
    case "cancelled":
      return "Escrow returned";
    case "resolved":
      return "Resolved by admin";
    case "admin_refund":
      return "Returned by admin";
    case "swap_fee":
      return "Swap fee to treasury";
    case "paused":
      return "Desk paused";
    case "resumed":
      return "Desk resumed";
    default: {
      const text = code.replace(/_/g, " ");
      return text.charAt(0).toUpperCase() + text.slice(1);
    }
  }
}

export function fmtDateNs(ns: bigint): string {
  return new Date(nsToMs(ns)).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

// Price of a new offer. Rates are GOLDAO per ICP, kept as e8s bigints so no precision is lost.

const SELLS_ICP = "sellIcp" as Side;

/** What the maker asks for `sell` at `rateE8` GOLDAO per ICP. Rounded down. */
export function askFromRate(side: Side, sell: bigint, rateE8: bigint): bigint {
  if (rateE8 <= 0n) return 0n;
  return side === SELLS_ICP ? (sell * rateE8) / E8S : (sell * E8S) / rateE8;
}

/** GOLDAO per ICP of a sell amount and an ask, in e8s. Zero when either is zero. */
export function rateE8Of(side: Side, sell: bigint, ask: bigint): bigint {
  if (sell <= 0n || ask <= 0n) return 0n;
  return side === SELLS_ICP ? (ask * E8S) / sell : (sell * E8S) / ask;
}

/**
 * A market rate moved by `percent` in the direction that is better for the maker: more GOLDAO per ICP
 * when the maker sells ICP, fewer when the maker sells GOLDAO.
 */
export function rateInFavor(
  side: Side,
  market: number,
  percent: number,
): number {
  const f = side === SELLS_ICP ? 1 + percent / 100 : 1 - percent / 100;
  return market * f;
}

/** Text for a rate input: at most 4 decimals, no grouping. */
export const rateText = (r: number): string =>
  r > 0 ? String(Math.round(r * 10_000) / 10_000) : "";

/** Above this, the maker must tick a box: the price is this much worse than swapping on ICPSwap. */
export const CREATE_CONFIRM_PCT = 20;
/** Beyond this, in either direction, an offer cannot be published. */
export const CREATE_BLOCK_PCT = 90;

export type CreatePrice = {
  /** Percent the ask differs from swapping the same amount on ICPSwap; positive is better for the maker. */
  vsSwap: number | null;
  note: string;
  confirm: boolean;
  blocked: boolean;
};

/**
 * Checks the price of a new offer. Against ICPSwap's quote for the exact amount sold (price impact
 * included) for a price worse for the maker, and against the spot rate for a price far above the
 * market, so a large sale on a thin pool is not blocked for asking the normal market price.
 * Only a guard for the person: the desk does not depend on it.
 */
export function createPriceCheck(input: {
  side: Side;
  sell: bigint;
  ask: bigint;
  /** What ICPSwap gives for `sell`, or null when there is no quote. */
  swapOut: bigint | null;
  loading: boolean;
  /** Spot GOLDAO per ICP, or null when unknown. */
  spot: number | null;
  /** GOLDAO per ICP of the last trade of the desk, used when there is no ICPSwap price. */
  lastRate?: number | null;
}): CreatePrice {
  const { side, sell, ask, swapOut, loading, spot, lastRate = null } = input;
  const none = { vsSwap: null, note: "", confirm: false, blocked: false };
  if (sell <= 0n || ask <= 0n) return none;
  if (spot !== null && spot > 0) {
    const spotOut =
      side === SELLS_ICP
        ? (Number(sell) / 1e8) * spot
        : Number(sell) / 1e8 / spot;
    const above = (Number(ask) / 1e8 / spotOut - 1) * 100;
    if (above > CREATE_BLOCK_PCT) {
      return {
        vsSwap: null,
        note: `This price is ${Math.round(above)}% above the market. Offers more than ${CREATE_BLOCK_PCT}% away from the market cannot be published.`,
        confirm: false,
        blocked: true,
      };
    }
  }
  if (loading) return none;
  const vsSwap = deltaVsSwap(ask, swapOut);
  if (vsSwap === null) {
    const ref = spot ?? lastRate;
    let compared = "";
    if (ref !== null && ref > 0) {
      const refOut =
        side === SELLS_ICP
          ? (Number(sell) / 1e8) * ref
          : Number(sell) / 1e8 / ref;
      const diff = (Number(ask) / 1e8 / refOut - 1) * 100;
      compared = ` Your price is ${Math.round(Math.abs(diff))}% ${diff >= 0 ? "better" : "worse"} for you than ${spot ? "the ICPSwap rate" : "the last trade"}.`;
    }
    return {
      vsSwap: null,
      note: `There is no ICPSwap price to compare this offer with right now.${compared}`,
      confirm: true,
      blocked: false,
    };
  }
  const worse = -vsSwap;
  if (worse > CREATE_BLOCK_PCT) {
    return {
      vsSwap,
      note: `This price is ${Math.round(worse)}% worse for you than swapping it on ICPSwap. Offers more than ${CREATE_BLOCK_PCT}% worse cannot be published.`,
      confirm: false,
      blocked: true,
    };
  }
  if (worse > CREATE_CONFIRM_PCT) {
    return {
      vsSwap,
      note: `This price is ${Math.round(worse)}% worse for you than swapping it on ICPSwap.`,
      confirm: true,
      blocked: false,
    };
  }
  return { vsSwap, note: "", confirm: false, blocked: false };
}
