// Amounts of a partial purchase. The formulas and rounding are the same as the ones of the desk, so
// the screen shows and authorizes exactly what the desk will ask. The desk checks everything again.

import type { OfferView } from "../backend";
import { takerLegs } from "./defi-format";
import { SEND_FEE } from "./defi-wallet";

type Sized = Pick<
  OfferView,
  "side" | "sellAmount" | "askAmount" | "filled" | "minPart"
>;

export function remainingOf(
  o: Pick<OfferView, "sellAmount" | "filled">,
): bigint {
  return o.sellAmount > o.filled ? o.sellAmount - o.filled : 0n;
}

/** What the maker is paid for the first `sold` units, rounded up. */
const askUpTo = (o: Sized, sold: bigint): bigint =>
  (sold * o.askAmount + o.sellAmount - 1n) / o.sellAmount;

/** What the taker pays the maker for a part of `sell` units, without network fees. */
export function partAsk(o: Sized, sell: bigint): bigint {
  return askUpTo(o, o.filled + sell) - askUpTo(o, o.filled);
}

/** The share of the swap fee of a part. */
export function partSwapFee(o: Sized, sell: bigint, bps: bigint): bigint {
  const ledgerFee = SEND_FEE[takerLegs(o).get.asset];
  if ((o.sellAmount * bps) / 10_000n <= ledgerFee) return 0n;
  return ((o.filled + sell) * bps) / 10_000n - (o.filled * bps) / 10_000n;
}

/** What reaches the wallet of the taker: the part minus the ledger fee and its share of the swap fee. */
export function partReceives(o: Sized, sell: bigint, bps: bigint): bigint {
  const cost = SEND_FEE[takerLegs(o).get.asset] + partSwapFee(o, sell, bps);
  return sell > cost ? sell - cost : 0n;
}

/** Why a part of this size cannot be taken, or null when it can. */
export function partProblem(o: Sized, sell: bigint): string | null {
  const rest = remainingOf(o);
  if (sell <= 0n) return "Enter an amount.";
  if (sell > rest) return "There is not that much left in this offer.";
  if (sell < rest) {
    if (sell < o.minPart) {
      return "The amount is below the minimum of this offer.";
    }
    if (rest - sell < o.minPart) {
      return "What would be left is below the minimum. Take less or take all of it.";
    }
  }
  if (sell < 2n * SEND_FEE[takerLegs(o).get.asset]) {
    return "This offer is too small for the current ledger fee.";
  }
  return null;
}

/** The smallest part that can be taken now: the minimum of the offer, or all that is left. */
export function smallestPart(o: Sized): bigint {
  const rest = remainingOf(o);
  return rest >= 2n * o.minPart ? o.minPart : rest;
}

/** Half of what is left, moved inside the limits of the offer. */
export function halfPart(o: Sized): bigint {
  const rest = remainingOf(o);
  if (rest < 2n * o.minPart) return rest;
  const half = rest / 2n;
  return half < o.minPart ? o.minPart : half;
}

/** What is left of an offer, as an offer of its own. */
export function restView<T extends Sized>(o: T): T {
  return o.filled > 0n ? partView(o, remainingOf(o)) : o;
}

/** The part as an offer of its own, for the helpers that compare prices and amounts. */
export function partView<T extends Sized>(o: T, sell: bigint): T {
  return { ...o, sellAmount: sell, askAmount: partAsk(o, sell) };
}
