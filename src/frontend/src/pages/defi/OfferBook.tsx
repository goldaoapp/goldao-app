import { EmptyState } from "@/components/common";
import {
  BOOK_PACK,
  fmtAmount,
  fmtAmountExact,
  isTradable,
  lastTradeRate,
  takerLegs,
  takerReceives,
} from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkFaint, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ArrowLeftRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type OfferView, Side } from "../../backend";
import { DeltaChip, TOKEN_TEXT } from "./DefiBits";
import OfferList, { type BookView, deltaOf, fmtBookIcp } from "./OfferList";
import {
  useDefiConfig,
  useNow,
  useOpenOffers,
  useRecentTrades,
  useSwapPrice,
  useSwapQuotes,
} from "./useDefi";

const VIEWS: Array<{ id: BookView; label: string }> = [
  { id: "all", label: "Show all offers" },
  { id: "bids", label: "Show only buy offers" },
  { id: "asks", label: "Show only sell offers" },
];

const RED = "oklch(var(--destructive))";
const GREEN = "var(--term-green)";

/** Small bars in the colors of the book: sell offers red, buy offers green. */
function ViewIcon({ view }: { view: BookView }) {
  const rows =
    view === "all"
      ? [RED, RED, GREEN, GREEN]
      : view === "bids"
        ? [GREEN, GREEN, GREEN, GREEN]
        : [RED, RED, RED, RED];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {rows.map((c, i) => (
        <rect
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed drawing
          key={i}
          x={i % 2 === 0 ? 1 : 4}
          y={1.5 + i * 3.5}
          width={i % 2 === 0 ? 14 : 11}
          height="2.2"
          rx="1"
          fill={c}
        />
      ))}
    </svg>
  );
}

type Best = { o: OfferView; delta: number; swapOut: bigint };

/**
 * The best offer of one side compared with ICPSwap: the one that gives the most more than swapping
 * the same payment there, whatever its rate. Own offers and offers that cannot be taken are left out.
 */
function bestOf(
  offers: OfferView[],
  quotes: Array<bigint | null>,
  swapFeeBps: bigint,
  me: string | null,
  nowMs: number,
): Best | null {
  let best: Best | null = null;
  offers.forEach((o, i) => {
    const swapOut = quotes[i] ?? null;
    if (swapOut === null) return;
    if (me !== null && o.maker.toText() === me) return;
    if (!isTradable(o, nowMs)) return;
    const delta = deltaOf(o, swapOut, swapFeeBps);
    if (delta === null) return;
    if (best === null || delta > best.delta) best = { o, delta, swapOut };
  });
  return best;
}

/**
 * Open offers of both sides: the ones that sell GOLDAO above the middle and the ones that buy GOLDAO
 * below it, best price first. All shows the best ten of each side; Buy and Sell show every offer of
 * that side. Above the book, the best offer of each side compared with ICPSwap.
 */
export default function OfferBook({
  me,
  action,
}: {
  me: string | null;
  action?: (offer: OfferView) => ReactNode;
}) {
  const [view, setView] = useState<BookView>("all");
  const asks = useOpenOffers(Side.sellGoldao);
  const bids = useOpenOffers(Side.sellIcp);
  const askQuotes = useSwapQuotes(asks.offers);
  const bidQuotes = useSwapQuotes(bids.offers);
  const nowMs = useNow();
  const { data: config } = useDefiConfig();
  const { data: swapRate } = useSwapPrice();
  const { data: trades } = useRecentTrades(true);
  const swapFeeBps = config?.swapFeeBps ?? 0n;

  const isLoading = asks.isLoading || bids.isLoading;
  const isError = asks.isError || bids.isError;
  const total = asks.total + bids.total;
  const bestAsk = bestOf(asks.offers, askQuotes, swapFeeBps, me, nowMs);
  const bestBid = bestOf(bids.offers, bidQuotes, swapFeeBps, me, nowMs);

  return (
    <div className="flex flex-col gap-3">
      {(bestAsk || bestBid) && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {bestAsk && (
            <BestCard
              title="Best to buy"
              best={bestAsk}
              swapFeeBps={swapFeeBps}
              action={action}
            />
          )}
          {bestBid && (
            <BestCard
              title="Best to sell"
              best={bestBid}
              swapFeeBps={swapFeeBps}
              action={action}
            />
          )}
        </div>
      )}

      <div className={panel}>
        <div className="flex items-center justify-between gap-3 px-3 py-3 md:px-4">
          <fieldset className="m-0 flex gap-1 rounded-lg border-0 bg-[var(--term-alt)] p-1">
            <legend className="sr-only">Offers shown</legend>
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setView(v.id)}
                aria-pressed={view === v.id}
                aria-label={v.label}
                title={v.label}
                data-ocid={`defi.book.view.${v.id}`}
                className={cn(
                  "flex size-9 items-center justify-center rounded-md transition-colors",
                  view === v.id
                    ? "bg-[var(--term-card)] shadow-sm"
                    : "opacity-60 hover:opacity-100",
                )}
              >
                <ViewIcon view={v.id} />
              </button>
            ))}
          </fieldset>
        </div>

        {isLoading ? (
          <p
            className={cn("px-5 py-8 text-center font-mono text-xs", inkFaint)}
          >
            Loading offers…
          </p>
        ) : isError ? (
          <p className="px-5 py-8 text-center font-mono text-xs text-[color:var(--term-warn)]">
            Could not load the offers. They refresh automatically.
          </p>
        ) : total === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={ArrowLeftRight}
              title="No offers right now"
              description="New offers appear here as soon as they are published."
            />
          </div>
        ) : (
          <OfferList
            asks={asks.offers}
            bids={bids.offers}
            askQuotes={askQuotes}
            bidQuotes={bidQuotes}
            nowMs={nowMs}
            me={me}
            swapFeeBps={config?.swapFeeBps}
            action={action}
            view={view}
            limit={BOOK_PACK}
            lastRate={lastTradeRate(trades ?? [])}
            swapRate={swapRate ?? null}
          />
        )}
      </div>
    </div>
  );
}

/** One best offer: what you get, what you pay, how it compares with ICPSwap, and its button. */
function BestCard({
  title,
  best,
  swapFeeBps,
  action,
}: {
  title: string;
  best: Best;
  swapFeeBps: bigint;
  action?: (offer: OfferView) => ReactNode;
}) {
  const { get, pay } = takerLegs(best.o);
  const net = takerReceives(get.amount, SEND_FEE[get.asset], swapFeeBps);
  const amount = (value: bigint, asset: string) =>
    asset === "ICP" ? fmtBookIcp(value) : fmtAmount(value, "GOLDAO");
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[color:color-mix(in_srgb,var(--term-gold)_35%,transparent)] bg-[var(--term-card)] py-3 pl-4 pr-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-2 text-xs font-semibold text-[color:var(--term-gold)]">
          {title}
          <DeltaChip
            compact
            delta={best.delta}
            swapOut={best.swapOut}
            asset={get.asset}
          />
        </span>
        <span className="truncate font-mono text-base font-semibold">
          <span className={TOKEN_TEXT[get.asset]}>
            {amount(net, get.asset)} {get.asset}
          </span>{" "}
          <span className={cn("text-xs font-normal", inkFaint)}>for</span>{" "}
          <span className={cn("text-xs font-normal", TOKEN_TEXT[pay.asset])}>
            {fmtAmountExact(pay.amount)} {pay.asset}
          </span>
        </span>
      </div>
      {action?.(best.o)}
    </div>
  );
}
