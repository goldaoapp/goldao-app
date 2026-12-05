import {
  type Asset,
  BOOK_PACK,
  afterTakerFees,
  cooldownMinutes,
  deltaVsSwap,
  fmtAmount,
  fmtRate,
  goldaoIcp,
  isTradable,
  netRateOf,
  priceAtOrBelow,
  rateOf,
  takerLegs,
  takerReceives,
  timeLeft,
} from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkFaint } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import type { OfferView } from "../../backend";
import { Chip, DeltaChip } from "./DefiBits";

type Props = {
  /** Offers that sell GOLDAO, best (cheapest) first. */
  asks: OfferView[];
  /** Offers that buy GOLDAO, best (highest price) first. */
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
  /** Set when there are more offers on that side than the ones shown. */
  onMoreAsks?: () => void;
  onMoreBids?: () => void;
};

const COLUMNS = 5;

// A light tint behind the row. Its width follows the size of the offer.
const ASK_TINT = "rgba(239, 123, 114, 0.10)";
const BID_TINT = "var(--term-green-bg)";

type Row = {
  o: OfferView;
  /** What the taker really gets or pays per ICP, all fees counted. */
  rate: number;
  /** The price of the offer before fees. */
  gross: number;
  goldao: bigint;
  icp: bigint;
  delta: number | null;
  swapOut: bigint | null;
  asset: Asset;
  mine: boolean;
  tradable: boolean;
  wait: number;
  crossed: boolean;
  share: number;
};

/**
 * The order book as a ladder. Offers that sell GOLDAO are above the middle, the cheapest one right
 * above it. Offers that buy GOLDAO are below it, the highest one right below it. The middle shows
 * the best price to buy at, the best price to sell at, and the gap between them.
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
  onMoreAsks,
  onMoreBids,
}: Props) {
  const bestAsk = asks[0] ?? null;
  const bestBid = bids[0] ?? null;
  // No matching engine: a buyer can offer more than a seller asks, and both stay open.
  const crossed =
    bestAsk !== null && bestBid !== null && priceAtOrBelow(bestAsk, bestBid);

  const biggest = [...asks, ...bids].reduce(
    (m, o) => (goldaoIcp(o).goldao > m ? goldaoIcp(o).goldao : m),
    0n,
  );

  // Each side is ordered by what the taker really gets: the most GOLDAO per ICP first for offers
  // that sell GOLDAO, the fewest GOLDAO per ICP first for offers that buy it.
  const rows = (
    list: OfferView[],
    quotes: Array<bigint | null>,
    isAsk: boolean,
  ): Row[] =>
    list
      .map((o, i) => ({ o, quote: quotes[i] ?? null }))
      .map(({ o, quote }) => ({
        o,
        quote,
        net: netRateOf(o, SEND_FEE, swapFeeBps),
      }))
      .sort((a, b) => (isAsk ? b.net - a.net : a.net - b.net))
      .map(({ o, quote, net }) => {
        const { get, pay } = takerLegs(o);
        const { goldao, icp } = goldaoIcp(o);
        return {
          o,
          rate: net,
          gross: rateOf(o),
          goldao,
          icp,
          delta: deltaVsSwap(
            afterTakerFees(
              takerReceives(get.amount, SEND_FEE[get.asset], swapFeeBps),
              pay.amount,
              SEND_FEE[pay.asset],
            ),
            quote,
          ),
          swapOut: quote,
          asset: get.asset,
          mine: me !== null && o.maker.toText() === me,
          tradable: isTradable(o, nowMs),
          wait: cooldownMinutes(o.acceptAfter, nowMs),
          crossed:
            crossed &&
            (isAsk
              ? bestBid !== null && priceAtOrBelow(o, bestBid)
              : bestAsk !== null && priceAtOrBelow(bestAsk, o)),
          share: biggest > 0n ? Number((goldao * 100n) / biggest) : 0,
        };
      });

  // The asks are listed from the worst to the best, so the best one touches the middle.
  const bestAskRows = rows(asks, askQuotes, true);
  const askRows = [...bestAskRows].reverse();
  const bidRows = rows(bids, bidQuotes, false);
  const bestAskRate = bestAskRows[0]?.rate ?? null;
  const bestBidRate = bidRows[0]?.rate ?? null;

  const note = (r: Row): ReactNode => {
    if (r.mine || r.tradable) return action ? action(r.o) : null;
    if (r.wait > 0) {
      return (
        <Chip
          tone="warn"
          title={`A recent accept failed. The offer can be taken again in ${r.wait} minutes.`}
        >
          In {r.wait}m
        </Chip>
      );
    }
    return null;
  };

  const rowView = (r: Row, isAsk: boolean) => {
    const expiry = timeLeft(r.o.expiresAt, nowMs);
    return (
      <tr
        key={r.o.id.toString()}
        title={`Offer #${r.o.id.toString()}. ${expiry === "No expiry" ? expiry : `Expires in ${expiry}`}`}
        className={cn(
          "border-t border-[color:var(--term-border-faint)] text-[color:var(--term-ink)]",
          r.mine && "bg-primary/10",
        )}
        style={{
          backgroundImage: `linear-gradient(to left, ${isAsk ? ASK_TINT : BID_TINT} ${r.share}%, transparent ${r.share}%)`,
        }}
      >
        <td
          className={cn(
            "whitespace-nowrap px-2 py-2 pl-4 md:px-3 md:pl-5",
            r.crossed && "border-l-2 border-l-[color:var(--term-warn)]",
          )}
        >
          <span
            className={
              isAsk ? "text-destructive" : "text-[color:var(--term-green)]"
            }
            title={`Offer price ${fmtRate(r.gross)} before fees`}
          >
            {fmtRate(r.rate)}
          </span>
          {r.mine && (
            <span
              className={cn("ml-1.5 hidden text-[10px] md:inline", inkFaint)}
            >
              you
            </span>
          )}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-right md:px-3">
          {fmtAmount(r.goldao, "GOLDAO")}
        </td>
        <td className="hidden whitespace-nowrap px-3 py-2 text-right md:table-cell">
          {fmtAmount(r.icp, "ICP")}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-right md:px-3">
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

  const spread =
    bestAskRate && bestBidRate && !crossed
      ? (bestBidRate / bestAskRate - 1) * 100
      : null;

  return (
    <div className="overflow-x-auto">
      <table
        className="w-full table-fixed border-collapse font-mono text-xs"
        aria-label="Order book"
      >
        <thead>
          <tr className={cn("text-left", inkFaint)}>
            <th className="w-[24%] whitespace-nowrap px-2 py-2 pl-4 font-medium md:w-[18%] md:px-3 md:pl-5">
              <span className="md:hidden">Rate</span>
              <span className="hidden md:inline">Rate (GOLDAO per ICP)</span>
            </th>
            <th className="w-[26%] whitespace-nowrap px-2 py-2 text-right font-medium md:w-[22%] md:px-3">
              <span className="md:hidden">GOLDAO</span>
              <span className="hidden md:inline">Amount (GOLDAO)</span>
            </th>
            <th className="hidden w-[18%] whitespace-nowrap px-3 py-2 text-right font-medium md:table-cell">
              Total (ICP)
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
          {onMoreAsks && (
            <tr className="border-t border-[color:var(--term-border-faint)]">
              <td colSpan={COLUMNS} className="p-0">
                <MoreButton onClick={onMoreAsks} id="asks" />
              </td>
            </tr>
          )}
          {askRows.length === 0 ? (
            <Empty>No GOLDAO for sale right now</Empty>
          ) : (
            askRows.map((r) => rowView(r, true))
          )}
          <tr className="border-y border-[color:var(--term-border)] bg-[var(--term-gold-soft)]">
            <td colSpan={COLUMNS} className="px-4 py-3 md:px-5">
              <div className="flex items-center justify-between gap-3">
                <Best
                  label="You get per ICP"
                  rate={bestAskRate}
                  tone="text-destructive"
                />
                <div className="text-center">
                  {crossed ? (
                    <Chip
                      tone="warn"
                      title="A buyer offers more than a seller asks. Both offers stay open until someone takes them."
                    >
                      Crossed book
                    </Chip>
                  ) : (
                    <>
                      <span className={cn("block text-[11px]", inkFaint)}>
                        Spread
                      </span>
                      <span className="text-[13px] text-[color:var(--term-ink)]">
                        {spread === null ? "-" : `${spread.toFixed(1)}%`}
                      </span>
                    </>
                  )}
                </div>
                <Best
                  label="You pay per ICP"
                  rate={bestBidRate}
                  tone="text-[color:var(--term-green)]"
                  right
                />
              </div>
            </td>
          </tr>
          {bidRows.length === 0 ? (
            <Empty>Nobody is buying GOLDAO right now</Empty>
          ) : (
            bidRows.map((r) => rowView(r, false))
          )}
          {onMoreBids && (
            <tr className="border-t border-[color:var(--term-border-faint)]">
              <td colSpan={COLUMNS} className="p-0">
                <MoreButton onClick={onMoreBids} id="bids" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Best({
  label,
  rate,
  tone,
  right = false,
}: {
  label: string;
  rate: number | null;
  tone: string;
  right?: boolean;
}) {
  return (
    <div className={cn(right && "text-right")}>
      <span className={cn("block text-[11px]", inkFaint)}>{label}</span>
      <b className={cn("text-xl font-medium tabular-nums", tone)}>
        {rate === null ? "-" : fmtRate(rate)}
      </b>
    </div>
  );
}

function MoreButton({ onClick, id }: { onClick: () => void; id: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-ocid={`defi.book.more.${id}`}
      className={cn(
        "w-full py-2 text-center font-mono text-[11px] transition-colors hover:text-[color:var(--term-ink)]",
        inkFaint,
      )}
    >
      Show {BOOK_PACK} more
    </button>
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
