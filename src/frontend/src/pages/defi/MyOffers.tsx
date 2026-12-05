import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import {
  fmtRate,
  isPending,
  rateOf,
  statusInfo,
  takerLegs,
  timeLeft,
} from "@/lib/defi-format";
import {
  eyebrow,
  gold,
  inkFaint,
  inkMid,
  panel,
  panelHeader,
} from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Info, LogIn, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { type OfferView, Side } from "../../backend";
import { StatusChip, TokenAmount } from "./DefiBits";
import { useMyOffers, useNow } from "./useDefi";

/** Offers of the signed-in person as maker or as taker, newest first. */
export default function MyOffers({
  action,
}: {
  action?: (offer: OfferView) => ReactNode;
}) {
  const { isAuthenticated, login, principalId } = useAuth();
  const { data, isLoading, isError } = useMyOffers(isAuthenticated);
  const nowMs = useNow();

  if (!isAuthenticated) {
    return (
      <div className={cn(panel, "p-4")}>
        <EmptyState
          icon={UserRound}
          title="Sign in to see your offers"
          description="Your offers, and the trades where you were the taker, show up here."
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
  const pending = offers.filter((o) => isPending(o.status));

  return (
    <div className="flex flex-col gap-4">
      <div className={panel}>
        <div className={panelHeader}>
          <span className={cn(eyebrow, gold)}>My offers</span>
          <span className={cn("font-mono text-[11px]", inkFaint)}>
            {offers.length} {offers.length === 1 ? "offer" : "offers"}
          </span>
        </div>
        {isLoading ? (
          <p
            className={cn("px-5 py-8 text-center font-mono text-xs", inkFaint)}
          >
            Loading…
          </p>
        ) : isError && !data ? (
          <p className="px-5 py-8 text-center font-mono text-xs text-[color:var(--term-warn)]">
            Could not load your offers. They refresh automatically.
          </p>
        ) : offers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={UserRound}
              title="No offers yet"
              description="Offers you publish or accept will be listed here."
            />
          </div>
        ) : (
          <ul>
            {offers.map((o) => {
              const { get, pay } = takerLegs(o);
              const role = o.maker.toText() === principalId ? "Maker" : "Taker";
              const info = statusInfo(o.status);
              return (
                <li
                  key={o.id.toString()}
                  className="flex flex-col gap-2 border-t border-[color:var(--term-border-faint)] px-4 py-3 first:border-t-0 sm:px-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs text-[color:var(--term-ink)]">
                      #{o.id.toString()} · {role}
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusChip status={o.status} />
                      {action?.(o)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-sm text-[color:var(--term-ink)]">
                    {role === "Maker" ? (
                      <>
                        <TokenAmount
                          asset={o.side === Side.sellGoldao ? "GOLDAO" : "ICP"}
                          amount={o.sellAmount}
                        />
                        <span className={inkFaint}>for</span>
                        <TokenAmount
                          asset={o.side === Side.sellGoldao ? "ICP" : "GOLDAO"}
                          amount={o.askAmount}
                        />
                      </>
                    ) : (
                      <>
                        <TokenAmount asset={pay.asset} amount={pay.amount} />
                        <span className={inkFaint}>for</span>
                        <TokenAmount asset={get.asset} amount={get.amount} />
                      </>
                    )}
                  </div>
                  <div
                    className={cn(
                      "flex flex-wrap gap-x-4 font-mono text-[11px]",
                      inkFaint,
                    )}
                  >
                    <span>Rate {fmtRate(rateOf(o))} GOLDAO per ICP</span>
                    {o.status.__kind__ === "Open" && (
                      <span>Expires in {timeLeft(o.expiresAt, nowMs)}</span>
                    )}
                  </div>
                  {isPending(o.status) && (
                    <p className={cn("text-xs", inkMid)}>{info.help}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {pending.length > 0 && (
        <div className="flex gap-2.5 rounded-lg border border-[color:var(--term-green-border)] bg-[var(--term-green-bg)] p-3 text-[13px] text-[color:var(--term-ink-mid)]">
          <Info
            className="mt-0.5 size-4 shrink-0 text-[color:var(--term-green)]"
            aria-hidden="true"
          />
          <span>
            Some offers are finishing a transfer. A transfer that does not get a
            clear answer from the ledger is retried with the same data, so it
            can never be paid twice. Nothing needs to be done on your side.
          </span>
        </div>
      )}
    </div>
  );
}
