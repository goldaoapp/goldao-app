import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import {
  fmtAmount,
  fmtDateNs,
  fmtRate,
  goldaoIcp,
  isPending,
  rateOf,
  statusInfo,
  timeLeft,
} from "@/lib/defi-format";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { LogIn, UserRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type OfferView, Side } from "../../backend";
import { StatusChip, TokenLogo } from "./DefiBits";
import { useMyOffers, useNow } from "./useDefi";

type Filter = "open" | "completed" | "cancelled";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "open", label: "Open" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
];

/** Open offers and trades still moving count as open, so they stay in sight until they end. */
function filterOf(o: OfferView): Filter {
  const kind = o.status.__kind__;
  if (kind === "Completed") return "completed";
  if (kind === "Cancelled") return "cancelled";
  return "open";
}

/** Offers of the signed-in person, as maker or as taker, newest first, by state. */
export default function MyOffers({
  action,
}: {
  action?: (offer: OfferView) => ReactNode;
}) {
  const { isAuthenticated, login, principalId } = useAuth();
  const { data, isLoading, isError } = useMyOffers(isAuthenticated);
  const nowMs = useNow();
  const [filter, setFilter] = useState<Filter>("open");

  if (!isAuthenticated) {
    return (
      <div className={cn(panel, "p-4")}>
        <EmptyState
          icon={UserRound}
          title="Sign in to see your offers"
          description="Your offers and your trades show up here."
        />
        <div className="mt-4 flex justify-center">
          <Button onClick={() => login()} data-ocid="defi.mine.signin">
            <LogIn className="mr-2 size-4" aria-hidden="true" />
            Sign in
          </Button>
        </div>
      </div>
    );
  }

  const offers = data ?? [];
  const count = (f: Filter) => offers.filter((o) => filterOf(o) === f).length;
  const shown = offers.filter((o) => filterOf(o) === filter);

  return (
    <div className={panel}>
      <div className="px-3 py-3 md:px-4">
        <fieldset className="m-0 flex w-fit gap-1 rounded-lg border-0 bg-[var(--term-alt)] p-1">
          <legend className="sr-only">Offers shown</legend>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              aria-pressed={filter === f.id}
              data-ocid={`defi.mine.filter.${f.id}`}
              className={cn(
                "h-9 rounded-md px-3 text-sm transition-colors sm:px-4",
                filter === f.id
                  ? "bg-[var(--term-card)] font-semibold text-[color:var(--term-ink)] shadow-sm"
                  : "text-[color:var(--term-ink-mid)] hover:text-[color:var(--term-ink)]",
              )}
            >
              {f.label}
              <span className={cn("ml-1.5 font-mono text-xs", inkFaint)}>
                {count(f.id)}
              </span>
            </button>
          ))}
        </fieldset>
      </div>

      {isLoading ? (
        <p className={cn("px-5 py-8 text-center font-mono text-xs", inkFaint)}>
          Loading…
        </p>
      ) : isError && !data ? (
        <p className="px-5 py-8 text-center font-mono text-xs text-[color:var(--term-warn)]">
          Could not load your offers. They refresh automatically.
        </p>
      ) : shown.length === 0 ? (
        <p className={cn("px-5 py-8 text-center text-sm", inkFaint)}>
          {filter === "open"
            ? "No open offers"
            : filter === "completed"
              ? "No completed trades yet"
              : "No cancelled offers"}
        </p>
      ) : (
        <ul>
          {shown.map((o) => (
            <OfferRow
              key={o.id.toString()}
              o={o}
              me={principalId}
              nowMs={nowMs}
              action={action}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One offer told from the side of the person: what they buy or sell and for how much. */
function OfferRow({
  o,
  me,
  nowMs,
  action,
}: {
  o: OfferView;
  me: string | null;
  nowMs: number;
  action?: (offer: OfferView) => ReactNode;
}) {
  const maker = o.maker.toText() === me;
  // The person buys GOLDAO when they offer ICP, or when they take an offer that sells GOLDAO.
  const buys = maker ? o.side === Side.sellIcp : o.side === Side.sellGoldao;
  const done = o.status.__kind__ === "Completed";
  const verb = buys ? (done ? "Bought" : "Buy") : done ? "Sold" : "Sell";
  const { goldao, icp } = goldaoIcp(o);
  const when =
    o.status.__kind__ === "Open"
      ? `Expires in ${timeLeft(o.expiresAt, nowMs)}`
      : fmtDateNs(o.createdAt);
  return (
    <li className="flex flex-col gap-2 border-t border-[color:var(--term-border-faint)] px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="flex shrink-0 items-center">
          <TokenLogo asset="GOLDAO" size={32} />
          <TokenLogo
            asset="ICP"
            size={26}
            className="-ml-2.5 ring-2 ring-[var(--term-card)]"
          />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[15px] font-semibold text-[color:var(--term-ink)]">
            {verb}{" "}
            <span className="font-mono">
              {fmtAmount(goldao, "GOLDAO")} GOLDAO
            </span>{" "}
            <span className={cn("font-normal", inkFaint)}>for</span>{" "}
            <span className="font-mono">{fmtAmount(icp, "ICP")} ICP</span>
          </span>
          <span className={cn("font-mono text-xs", inkFaint)}>
            Rate {fmtRate(rateOf(o))} · {when}
          </span>
          {(isPending(o.status) || o.status.__kind__ === "NeedsReview") && (
            <span className={cn("text-xs", inkMid)}>
              {statusInfo(o.status).help}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <StatusChip status={o.status} />
        {action?.(o)}
      </div>
    </li>
  );
}
