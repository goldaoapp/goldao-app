import { EmptyState } from "@/components/common";
import { BOOK_PACK, lastTradeRate } from "@/lib/defi-format";
import { restView } from "@/lib/defi-parts";
import { inkFaint, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ArrowLeftRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type OfferView, Side } from "../../backend";
import OfferList, { type BookView } from "./OfferList";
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

/**
 * Open offers of both sides: the ones that sell GOLDAO above the middle and the ones that buy GOLDAO
 * below it, best price first. All shows the best ten of each side; Buy and Sell show every offer of
 * that side. Every amount is what is left of the offer.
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
  const askLeft = asks.offers.map(restView);
  const bidLeft = bids.offers.map(restView);
  const askQuotes = useSwapQuotes(askLeft);
  const bidQuotes = useSwapQuotes(bidLeft);
  // The button of a row acts on the offer as the desk has it, not on what is left of it.
  const all = [...asks.offers, ...bids.offers];
  const rowAction = action
    ? (v: OfferView) => action(all.find((o) => o.id === v.id) ?? v)
    : undefined;
  const nowMs = useNow();
  const { data: config } = useDefiConfig();
  const { data: swapRate } = useSwapPrice();
  const { data: trades } = useRecentTrades(true);

  const isLoading = asks.isLoading || bids.isLoading;
  const isError = asks.isError || bids.isError;
  const total = asks.total + bids.total;

  return (
    <div className="flex flex-col gap-3">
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
            asks={askLeft}
            bids={bidLeft}
            askQuotes={askQuotes}
            bidQuotes={bidQuotes}
            nowMs={nowMs}
            me={me}
            swapFeeBps={config?.swapFeeBps}
            action={rowAction}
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
