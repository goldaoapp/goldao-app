import { EmptyState } from "@/components/common";
import { useAuth } from "@/context/AuthContext";
import { shortPrincipal } from "@/lib/common-format";
import {
  activityLabel,
  fmtDateNs,
  fmtRate,
  icpBlockUrl,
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
import { History } from "lucide-react";
import { useState } from "react";
import type { Trade } from "../../backend";
import { TokenAmount } from "./DefiBits";
import { useActivity, useRecentTrades } from "./useDefi";

type View = "trades" | "activity";

/** Closed trades and the operations log of the desk. Both are public. */
export default function TradeHistory() {
  const [view, setView] = useState<View>("trades");
  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold)}>
          {view === "trades" ? "Recent trades" : "Activity"}
        </span>
        <div className="inline-flex rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
          {(["trades", "activity"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              data-ocid={`defi.history.${v}`}
              className={cn(
                "rounded px-2.5 py-1 capitalize transition-colors",
                view === v
                  ? "bg-primary text-primary-foreground"
                  : "text-[color:var(--term-ink-faint)] hover:text-[color:var(--term-ink)]",
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {view === "trades" ? <Trades /> : <Activity />}
    </div>
  );
}

function Trades() {
  const { data, isLoading, isError } = useRecentTrades(true);
  if (isLoading) return <Note>Loading trades…</Note>;
  if (isError && !data)
    return (
      <Note warn>Could not load the trades. They refresh automatically.</Note>
    );
  const trades = [...(data ?? [])].reverse();
  if (trades.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          icon={History}
          title="No trades yet"
          description="Completed trades are listed here, newest first."
        />
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono text-xs">
        <thead>
          <tr className={cn("text-left", inkFaint)}>
            {[
              "Offer",
              "Time",
              "GOLDAO",
              "ICP",
              "GOLDAO per ICP",
              "Ledger blocks",
            ].map((h) => (
              <th
                key={h}
                className="whitespace-nowrap px-3 py-2 font-medium first:pl-5 last:pr-5"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr
              key={t.offerId.toString()}
              className="border-t border-[color:var(--term-border-faint)] text-[color:var(--term-ink)]"
            >
              <td className="whitespace-nowrap px-3 py-2.5 pl-5">
                #{t.offerId.toString()}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                {fmtDateNs(t.at)}
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                <TokenAmount asset="GOLDAO" amount={t.goldao} />
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                <TokenAmount asset="ICP" amount={t.icp} />
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                {fmtRate(Number(t.goldao) / Math.max(1, Number(t.icp)))}
              </td>
              <td
                className={cn("whitespace-nowrap px-3 py-2.5 pr-5", inkFaint)}
              >
                <Blocks trade={t} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The two ledger blocks of a trade. The explorer page used here is for ICP blocks, so the GOLDAO
 * block is shown as a plain number.
 */
function Blocks({ trade }: { trade: Trade }) {
  const icpIsAsk = String(trade.side) === "sellGoldao";
  const icp = icpIsAsk ? trade.askBlock : trade.payoutBlock;
  const goldao = icpIsAsk ? trade.payoutBlock : trade.askBlock;
  return (
    <span>
      ICP{" "}
      {icp > 0n ? (
        <a
          href={icpBlockUrl(icp)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[color:var(--term-gold)] hover:underline"
        >
          {icp.toString()}
        </a>
      ) : (
        "-"
      )}{" "}
      · GOLDAO {goldao > 0n ? goldao.toString() : "-"}
    </span>
  );
}

function Activity() {
  const { principalId } = useAuth();
  const { data, isLoading, isError } = useActivity(true);
  if (isLoading) return <Note>Loading activity…</Note>;
  if (isError && !data)
    return (
      <Note warn>Could not load the activity. It refreshes automatically.</Note>
    );
  const entries = [...(data ?? [])].reverse();
  if (entries.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          icon={History}
          title="No activity yet"
          description="Every operation of the desk is recorded here with who did it."
        />
      </div>
    );
  }
  return (
    <ul>
      {entries.map((e) => {
        const who = e.by.toText();
        return (
          <li
            key={`${e.at.toString()}-${e.offerId.toString()}-${e.code}-${who}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-t border-[color:var(--term-border-faint)] px-4 py-2.5 font-mono text-xs first:border-t-0 sm:px-5"
          >
            <span className="text-[color:var(--term-ink)]">
              {activityLabel(e.code)}
              {e.offerId > 0n && (
                <span className={inkFaint}> · #{e.offerId.toString()}</span>
              )}
            </span>
            <span className={cn("flex gap-3", inkMid)}>
              <span title={who}>
                {who === principalId ? "You" : shortPrincipal(who)}
              </span>
              <span className={inkFaint}>{fmtDateNs(e.at)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Note({
  children,
  warn,
}: { children: React.ReactNode; warn?: boolean }) {
  return (
    <p
      className={cn(
        "px-5 py-8 text-center font-mono text-xs",
        warn ? "text-[color:var(--term-warn)]" : inkFaint,
      )}
    >
      {children}
    </p>
  );
}
