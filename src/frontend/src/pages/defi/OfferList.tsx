import {
  type Asset,
  afterTakerFees,
  deltaVsSwap,
  fmtAmount,
  fmtRate,
  goldaoIcp,
  isTradable,
  rateOf,
  takerLegs,
  timeLeft,
} from "@/lib/defi-format";
import { partReceives } from "@/lib/defi-parts";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import type { OfferView } from "../../backend";
import { DeltaChip, TOKEN_TEXT } from "./DefiBits";

/** Which offers the book shows: both sides, only the buy offers or only the sell offers. */
export type BookView = "all" | "bids" | "asks";

type Props = {
  /** Offers that sell GOLDAO. */
  asks: OfferView[];
  /** Offers that buy GOLDAO. */
  bids: OfferView[];
  /** What ICPSwap gives for the same payment, indexed like `asks`. */
  askQuotes: Array<bigint | null>;
  /** What ICPSwap gives for the same payment, indexed like `bids`. */
  bidQuotes: Array<bigint | null>;
  nowMs: number;
  me: string | null;
  /** Swap fee of the desk in basis points; it is taken off what the taker receives. */
  swapFeeBps?: bigint;
  /** Button of the row. Added by the page, so this file does not depend on the dialogs. */
  action?: (offer: OfferView) => ReactNode;
  view?: BookView;
  /** Most offers shown on each side when both sides are shown. */
  limit?: number;
  /** Rate of the last trade of the desk, in GOLDAO per ICP. */
  lastRate?: number | null;
  /** Rate on ICPSwap for a tiny trade, in GOLDAO per ICP. */
  swapRate?: number | null;
};

const COLUMNS = 5;

const ASK_ROW = "shadow-[inset_3px_0_0_oklch(var(--destructive))]";
const BID_ROW = "shadow-[inset_3px_0_0_var(--term-green)]";

type Row = {
  o: OfferView;
  /** The price of the offer in GOLDAO per ICP, before fees. */
  rate: number;
  goldao: bigint;
  icp: bigint;
  delta: number | null;
  swapOut: bigint | null;
  asset: Asset;
  mine: boolean;
  tradable: boolean;
};

/**
 * How much more (positive) or less the taker gets than swapping the same payment on ICPSwap, in
 * percent, all fees counted. Null without a quote.
 */
export function deltaOf(
  o: OfferView,
  swapOut: bigint | null,
  swapFeeBps: bigint,
): number | null {
  const { get, pay } = takerLegs(o);
  // `o` is what is left of an offer. The desk decides the swap fee by the size of the whole one.
  const whole = { ...o, sellAmount: o.sellAmount + o.filled };
  return deltaVsSwap(
    afterTakerFees(
      partReceives(whole, get.amount, swapFeeBps),
      pay.amount,
      SEND_FEE[pay.asset],
    ),
    swapOut,
  );
}

/** ICP in the book, with two decimals, rounded down. */
export function fmtBookIcp(e8s: bigint): string {
  const cents = e8s / 1_000_000n;
  const whole = (cents / 100n).toLocaleString("en-US");
  return `${whole}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/**
 * The order book as a ladder. Offers that sell GOLDAO are above the middle, the best one right above
 * it. Offers that buy GOLDAO are below it, the best one right below it. The middle shows the last
 * trade and the ICPSwap rate.
 */
export default function OfferList({
  asks,
  bids,
  askQuotes,
  bidQuotes,
  nowMs,
  me,
  swapFeeBps = 0n,
  action,
  view = "all",
  limit,
  lastRate = null,
  swapRate = null,
}: Props) {
  // Each side is ordered by the offer price: the most GOLDAO per ICP first for offers that sell
  // GOLDAO, the fewest GOLDAO per ICP first for offers that buy it.
  const rows = (
    list: OfferView[],
    quotes: Array<bigint | null>,
    isAsk: boolean,
  ): Row[] => {
    const sorted = list
      .map((o, i) => ({
        o,
        quote: quotes[i] ?? null,
        rate: rateOf(o),
      }))
      .sort((a, b) => (isAsk ? b.rate - a.rate : a.rate - b.rate));
    const shown =
      view === "all" && limit !== undefined ? sorted.slice(0, limit) : sorted;
    return shown.map(({ o, quote, rate }) => {
      const { get } = takerLegs(o);
      const { goldao, icp } = goldaoIcp(o);
      return {
        o,
        rate,
        goldao,
        icp,
        delta: deltaOf(o, quote, swapFeeBps),
        swapOut: quote,
        asset: get.asset,
        mine: me !== null && o.maker.toText() === me,
        tradable: isTradable(o, nowMs),
      };
    });
  };

  // The asks are listed from the worst to the best, so the best one touches the middle.
  const askRows = [...rows(asks, askQuotes, true)].reverse();
  const bidRows = rows(bids, bidQuotes, false);
  const showAsks = view !== "bids";
  const showBids = view !== "asks";

  const note = (r: Row): ReactNode =>
    (r.mine || r.tradable) && action ? action(r.o) : null;

  const rowView = (r: Row, isAsk: boolean) => {
    const expiry = timeLeft(r.o.expiresAt, nowMs);
    return (
      <tr
        key={r.o.id.toString()}
        title={`Offer #${r.o.id.toString()}. ${expiry === "No expiry" ? expiry : `Expires in ${expiry}`}`}
        className={cn(
          "border-t border-[color:var(--term-border-faint)] text-[color:var(--term-ink)]",
          isAsk ? ASK_ROW : BID_ROW,
        )}
      >
        <td className="whitespace-nowrap px-2 py-2.5 pl-4 md:px-3 md:pl-5">
          <span
            className={cn(
              "text-sm font-semibold",
              isAsk ? "text-destructive" : "text-[color:var(--term-green)]",
            )}
          >
            {fmtRate(r.rate)}
          </span>
          {r.mine && (
            <span
              className={cn(
                "ml-1.5 hidden text-[11px] text-[color:var(--term-gold)] md:inline",
              )}
            >
              you
            </span>
          )}
        </td>
        <td
          className={cn(
            "whitespace-nowrap px-2 py-2.5 text-right text-sm font-semibold md:px-3",
            TOKEN_TEXT.GOLDAO,
          )}
        >
          {fmtAmount(r.goldao, "GOLDAO")}
        </td>
        <td
          className={cn(
            "hidden whitespace-nowrap px-3 py-2.5 text-right text-sm font-semibold md:table-cell",
            TOKEN_TEXT.ICP,
          )}
        >
          {fmtBookIcp(r.icp)}
        </td>
        <td className="whitespace-nowrap px-2 py-2.5 text-right md:px-3">
          <DeltaChip
            compact
            delta={r.delta}
            swapOut={r.swapOut}
            asset={r.asset}
          />
        </td>
        <td className="whitespace-nowrap px-2 py-2 pr-4 text-right md:px-3 md:pr-5">
          {note(r)}
        </td>
      </tr>
    );
  };

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full table-fixed border-collapse font-mono text-xs"
        aria-label="Order book"
      >
        <thead>
          <tr className={cn("text-left", inkFaint)}>
            <th className="w-[24%] whitespace-nowrap px-2 py-2 pl-4 font-medium md:w-[18%] md:px-3 md:pl-5">
              Rate
            </th>
            <th
              className={cn(
                "w-[26%] whitespace-nowrap px-2 py-2 text-right font-medium md:w-[22%] md:px-3",
                TOKEN_TEXT.GOLDAO,
              )}
            >
              GOLDAO
            </th>
            <th
              className={cn(
                "hidden w-[18%] whitespace-nowrap px-3 py-2 text-right font-medium md:table-cell",
                TOKEN_TEXT.ICP,
              )}
            >
              ICP
            </th>
            <th className="w-[24%] whitespace-nowrap px-2 py-2 text-right font-medium md:w-[18%] md:px-3">
              vs ICPSwap
            </th>
            <th className="w-[26%] px-2 py-2 pr-4 md:w-[24%] md:px-3 md:pr-5">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {showAsks &&
            (askRows.length === 0 ? (
              <Empty>No GOLDAO for sale right now</Empty>
            ) : (
              askRows.map((r) => rowView(r, true))
            ))}
          {view === "all" && (
            <tr className="border-y border-[color:var(--term-border)]">
              <td colSpan={COLUMNS} className="px-4 py-3 md:px-5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="flex items-baseline gap-2.5">
                    <b className="text-xl font-semibold tabular-nums text-[color:var(--term-ink)]">
                      {lastRate === null ? "-" : fmtRate(lastRate)}
                    </b>
                    <span className={cn("font-sans text-xs", inkMid)}>
                      Last trade
                    </span>
                  </span>
                  <span className={cn("text-xs", inkMid)}>
                    ICPSwap{" "}
                    <b className="font-semibold text-[color:var(--term-ink)]">
                      {swapRate === null ? "-" : fmtRate(swapRate)}
                    </b>
                  </span>
                </div>
              </td>
            </tr>
          )}
          {showBids &&
            (bidRows.length === 0 ? (
              <Empty>Nobody is buying GOLDAO right now</Empty>
            ) : (
              bidRows.map((r) => rowView(r, false))
            ))}
        </tbody>
      </table>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <tr className="border-t border-[color:var(--term-border-faint)]">
      <td
        colSpan={COLUMNS}
        className={cn("px-5 py-3 text-center text-[11px]", inkFaint)}
      >
        {children}
      </td>
    </tr>
  );
}
