import { EmptyState } from "@/components/common";
import { BOOK_PACK } from "@/lib/defi-format";
import { eyebrow, gold, inkFaint, panel, panelHeader } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ArrowLeftRight, ListOrdered } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type OfferView, Side } from "../../backend";
import OfferList from "./OfferList";
import { useDefiConfig, useNow, useOpenOffers, useSwapQuotes } from "./useDefi";

/**
 * Open offers of both sides at once: the ones that sell GOLDAO above the middle and the ones that
 * buy GOLDAO below it, best price first. Each side shows ten offers and grows ten at a time.
 */
export default function OfferBook({
  me,
  action,
}: {
  me: string | null;
  action?: (offer: OfferView) => ReactNode;
}) {
  const [askCount, setAskCount] = useState(BOOK_PACK);
  const [bidCount, setBidCount] = useState(BOOK_PACK);
  const asks = useOpenOffers(Side.sellGoldao, askCount);
  const bids = useOpenOffers(Side.sellIcp, bidCount);
  const askQuotes = useSwapQuotes(asks.offers);
  const bidQuotes = useSwapQuotes(bids.offers);
  const nowMs = useNow();
  const { data: config } = useDefiConfig();

  const isLoading = asks.isLoading || bids.isLoading;
  const isError = asks.isError || bids.isError;
  const total = asks.total + bids.total;

  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold, "flex items-center gap-2")}>
          <ListOrdered className="size-3.5" aria-hidden="true" />
          Order book
        </span>
        <span className={cn("font-mono text-[11px]", inkFaint)}>
          {total} open {total === 1 ? "offer" : "offers"}
        </span>
      </div>

      {isLoading ? (
        <p className={cn("px-5 py-8 text-center font-mono text-xs", inkFaint)}>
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
          onMoreAsks={
            asks.total > asks.offers.length
              ? () => setAskCount((n) => n + BOOK_PACK)
              : undefined
          }
          onMoreBids={
            bids.total > bids.offers.length
              ? () => setBidCount((n) => n + BOOK_PACK)
              : undefined
          }
        />
      )}

      <p
        className={cn(
          "border-t border-[color:var(--term-border-faint)] px-4 py-2 text-[11px]",
          inkFaint,
        )}
      >
        vs ICPSwap compares what you would receive with swapping the same
        payment on ICPSwap right now. It uses ICPSwap's own quote for that exact
        amount, so price impact is included, and it counts the transfer fee of
        the escrow and the swap fee. Rates are net: what you really get or pay
        per ICP once the network fees, the release fee and the swap fee are
        counted; hover a rate to see the price of the offer before fees. Green
        with a plus means you get more. Gray with a minus means you get less.
      </p>
    </div>
  );
}
