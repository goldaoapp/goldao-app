import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";
import { fmtPrice } from "@/lib/defi-format";
import { eyebrow, gold, inkFaint, panel, panelHeader } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  ListOrdered,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { type OfferView, Side } from "../../backend";
import OfferList from "./OfferList";
import { useNow, useOpenOffers, useSwapPrice, useSwapQuotes } from "./useDefi";

const PAGE_SIZE = 20;

type View = "buy" | "sell";

/** Open offers, best price first. Buying GOLDAO means taking the offers that sell GOLDAO. */
export default function OfferBook({
  me,
  action,
}: {
  me: string | null;
  action?: (offer: OfferView) => ReactNode;
}) {
  const [view, setView] = useState<View>("buy");
  const [page, setPage] = useState(0);
  const side = view === "buy" ? Side.sellGoldao : Side.sellIcp;
  const { data, isLoading, isError } = useOpenOffers(side, page);
  const offers = data?.offers ?? [];
  const quotes = useSwapQuotes(offers);
  const { data: price } = useSwapPrice();
  const nowMs = useNow();
  const total = Number(data?.total ?? 0n);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const change = (v: View) => {
    setView(v);
    setPage(0);
  };

  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold, "flex items-center gap-2")}>
          <ListOrdered className="size-3.5" aria-hidden="true" />
          Order book
        </span>
        <div className="inline-flex rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
          {(["buy", "sell"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => change(v)}
              data-ocid={`defi.book.${v}`}
              className={cn(
                "rounded px-2.5 py-1 transition-colors",
                view === v
                  ? "bg-primary text-primary-foreground"
                  : "text-[color:var(--term-ink-faint)] hover:text-[color:var(--term-ink)]",
              )}
            >
              {v === "buy" ? "Buy GOLDAO" : "Sell GOLDAO"}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className={cn("px-5 py-8 text-center font-mono text-xs", inkFaint)}>
          Loading offers…
        </p>
      ) : isError ? (
        <p className="px-5 py-8 text-center font-mono text-xs text-[color:var(--term-warn)]">
          Could not load the offers. They refresh automatically.
        </p>
      ) : offers.length === 0 ? (
        <div className="p-4">
          <EmptyState
            icon={ArrowLeftRight}
            title={
              view === "buy"
                ? "No GOLDAO for sale right now"
                : "No ICP for sale right now"
            }
            description="New offers appear here as soon as they are published."
          />
        </div>
      ) : (
        <OfferList
          offers={offers}
          quotes={quotes}
          nowMs={nowMs}
          me={me}
          action={action}
        />
      )}

      {pages > 1 && (
        <div
          className={cn(
            "flex items-center justify-between border-t border-[color:var(--term-border-faint)] px-4 py-2 font-mono text-[11px]",
            inkFaint,
          )}
        >
          <span>
            Page {page + 1} of {pages}
          </span>
          <span className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
              aria-label="Previous page"
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page + 1 >= pages}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Next page"
            >
              <ChevronRight className="size-4" />
            </Button>
          </span>
        </div>
      )}
      <p
        className={cn(
          "border-t border-[color:var(--term-border-faint)] px-4 py-2 text-[11px]",
          inkFaint,
        )}
      >
        Compared with swapping the same payment on ICPSwap right now, using
        ICPSwap's own quote for that exact amount, so price impact is included.
        Network fees are not included on either side. Larger amounts usually
        gain more.
        {price ? ` ICPSwap price: ${fmtPrice(price)} ICP per GOLDAO.` : ""}
      </p>
    </div>
  );
}
