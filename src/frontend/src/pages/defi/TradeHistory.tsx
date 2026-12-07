import { EmptyState } from "@/components/common";
import { useAuth } from "@/context/AuthContext";
import { shortPrincipal } from "@/lib/common-format";
import {
  activityLabel,
  fmtAmount,
  fmtRate,
  goldaoBlockUrl,
  icpBlockUrl,
} from "@/lib/defi-format";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ChevronDown, ChevronLeft, ChevronRight, History } from "lucide-react";
import { useState } from "react";
import type { LogEntry, Trade } from "../../backend";
import { TokenLogo } from "./DefiBits";
import { useActivity, useRecentTrades } from "./useDefi";

type View = "trades" | "activity";

/** Trades shown per page. */
const PAGE = 10;

/** Closed trades and the operations log of the whole desk, from every holder. Both are public. */
export default function TradeHistory() {
  const [view, setView] = useState<View>("trades");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-xl font-semibold text-[color:var(--term-ink)]">
          Desk history
        </h2>
        <p className={cn("text-sm", inkMid)}>
          Every trade on the desk, from all holders. Yours are in My offers.
        </p>
      </div>
      <fieldset className="m-0 flex w-fit gap-1 rounded-lg border-0 bg-[var(--term-alt)] p-1">
        <legend className="sr-only">History shown</legend>
        {(
          [
            ["trades", "Recent trades"],
            ["activity", "Activity"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            data-ocid={`defi.history.${v}`}
            className={cn(
              "h-9 rounded-md px-4 text-sm transition-colors",
              view === v
                ? "bg-[var(--term-card)] font-semibold text-[color:var(--term-ink)] shadow-sm"
                : "text-[color:var(--term-ink-mid)] hover:text-[color:var(--term-ink)]",
            )}
          >
            {label}
          </button>
        ))}
      </fieldset>
      <div className={panel}>
        {view === "trades" ? <Trades /> : <Activity />}
      </div>
    </div>
  );
}

function Trades() {
  const { data, isLoading, isError } = useRecentTrades(true);
  const [page, setPage] = useState(0);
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
  const pages = Math.ceil(trades.length / PAGE);
  const current = Math.min(page, pages - 1);
  const shown = trades.slice(current * PAGE, current * PAGE + PAGE);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-xs">
          <thead>
            <tr className={cn("text-left", inkFaint)}>
              {["Time", "GOLDAO", "ICP", "Rate", "Blocks"].map((h) => (
                <th
                  key={h}
                  className={cn(
                    "whitespace-nowrap px-2 py-2.5 font-medium first:pl-4 last:pr-4 last:text-right sm:px-3 sm:first:pl-5 sm:last:pr-5",
                    h === "Rate" && "hidden sm:table-cell",
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr
                key={t.offerId.toString()}
                title={`Offer #${t.offerId.toString()}`}
                className="border-t border-[color:var(--term-border-faint)] text-[color:var(--term-ink)]"
              >
                <td
                  className={cn(
                    "whitespace-nowrap px-2 py-3 pl-4 font-sans sm:px-3 sm:pl-5",
                    inkMid,
                  )}
                >
                  {shortTime(t.at)}
                </td>
                <td className="whitespace-nowrap px-2 py-3 sm:px-3">
                  <span className="inline-flex items-center gap-1.5 sm:gap-2">
                    <TokenLogo asset="GOLDAO" size={18} />
                    {fmtAmount(t.goldao, "GOLDAO")}
                  </span>
                </td>
                <td className="whitespace-nowrap px-2 py-3 sm:px-3">
                  <span className="inline-flex items-center gap-1.5 sm:gap-2">
                    <TokenLogo asset="ICP" size={18} />
                    {fmtAmount(t.icp, "ICP")}
                  </span>
                </td>
                <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell">
                  {fmtRate(Number(t.goldao) / Math.max(1, Number(t.icp)))}
                </td>
                <td className="whitespace-nowrap px-2 py-3 pr-4 text-right sm:px-3 sm:pr-5">
                  <Blocks trade={t} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && <Pager page={current} pages={pages} onPage={setPage} />}
    </>
  );
}

/** Previous, the page numbers and next. */
function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
}) {
  const btn =
    "flex h-9 min-w-9 items-center justify-center rounded-md px-2 font-mono text-sm transition-colors disabled:opacity-40";
  return (
    <nav
      aria-label="Pages of trades"
      className="flex items-center justify-center gap-1 border-t border-[color:var(--term-border-faint)] p-3"
    >
      <button
        type="button"
        aria-label="Previous page"
        disabled={page === 0}
        onClick={() => onPage(page - 1)}
        className={cn(btn, inkMid)}
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
      </button>
      {Array.from({ length: pages }, (_, i) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: the pages are a fixed sequence
          key={i}
          type="button"
          aria-current={i === page ? "page" : undefined}
          onClick={() => onPage(i)}
          className={cn(
            btn,
            i === page
              ? "bg-[var(--term-alt)] font-semibold text-[color:var(--term-ink)]"
              : inkMid,
          )}
        >
          {i + 1}
        </button>
      ))}
      <button
        type="button"
        aria-label="Next page"
        disabled={page >= pages - 1}
        onClick={() => onPage(page + 1)}
        className={cn(btn, inkMid)}
      >
        <ChevronRight className="size-4" aria-hidden="true" />
      </button>
    </nav>
  );
}

/** The two ledger blocks of a trade, each linked to its explorer page. */
function Blocks({ trade }: { trade: Trade }) {
  const icpIsAsk = String(trade.side) === "sellGoldao";
  const icp = icpIsAsk ? trade.askBlock : trade.payoutBlock;
  const goldao = icpIsAsk ? trade.payoutBlock : trade.askBlock;
  return (
    <span className="inline-flex items-center gap-3">
      <BlockLink asset="ICP" block={icp} url={icpBlockUrl(icp)} />
      <BlockLink asset="GOLDAO" block={goldao} url={goldaoBlockUrl(goldao)} />
    </span>
  );
}

function BlockLink({
  asset,
  block,
  url,
}: {
  asset: "GOLDAO" | "ICP";
  block: bigint;
  url: string;
}) {
  if (block <= 0n) return <span className={inkFaint}>-</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${asset} block ${block.toString()}`}
      className="inline-flex items-center gap-1 text-[color:var(--term-gold)] hover:underline"
    >
      <TokenLogo asset={asset} size={14} />
      <span className="hidden sm:inline">{block.toString()}</span>
    </a>
  );
}

/** Day and time of a trade, short: "Dec 7, 10:53". */
function shortTime(ns: bigint): string {
  return new Date(Number(ns / 1_000_000n)).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** The local day of a time in nanoseconds, as a key. */
function dayKey(ns: bigint): string {
  const d = new Date(Number(ns / 1_000_000n));
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday" or the date. */
function dayLabel(ns: bigint, nowMs: number): string {
  const key = dayKey(ns);
  if (key === dayKey(BigInt(nowMs) * 1_000_000n)) return "Today";
  if (key === dayKey(BigInt(nowMs - 86_400_000) * 1_000_000n))
    return "Yesterday";
  return new Date(Number(ns / 1_000_000n)).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

function Activity() {
  const { principalId } = useAuth();
  const { data, isLoading, isError } = useActivity(true);
  // Days opened or closed by the person. The newest day starts open.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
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
  const nowMs = Date.now();
  const days: Array<{ key: string; label: string; items: LogEntry[] }> = [];
  for (const e of entries) {
    const key = dayKey(e.at);
    const last = days[days.length - 1];
    if (last && last.key === key) last.items.push(e);
    else days.push({ key, label: dayLabel(e.at, nowMs), items: [e] });
  }
  return (
    <div>
      {days.map((d, i) => {
        const open = toggled[d.key] ?? i === 0;
        return (
          <section
            key={d.key}
            className="border-t border-[color:var(--term-border-faint)] first:border-t-0"
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setToggled((t) => ({ ...t, [d.key]: !open }))}
              className="flex h-12 w-full items-center gap-2.5 bg-[var(--term-alt)] px-4 text-left text-sm font-semibold text-[color:var(--term-ink)] sm:px-5"
            >
              <ChevronDown
                className={cn(
                  "size-4 transition-transform",
                  !open && "-rotate-90",
                )}
                aria-hidden="true"
              />
              {d.label}
              <span
                className={cn(
                  "ml-auto font-mono text-xs font-normal",
                  inkFaint,
                )}
              >
                {d.items.length} {d.items.length === 1 ? "event" : "events"}
              </span>
            </button>
            {open && (
              <ul>
                {d.items.map((e) => {
                  const who = e.by.toText();
                  return (
                    <li
                      key={`${e.at.toString()}-${e.offerId.toString()}-${e.code}-${who}`}
                      className="flex items-baseline gap-3 border-t border-[color:var(--term-border-faint)] px-4 py-2.5 text-sm sm:px-5"
                    >
                      <span
                        className={cn(
                          "w-12 shrink-0 font-mono text-xs",
                          inkFaint,
                        )}
                      >
                        {new Date(Number(e.at / 1_000_000n)).toLocaleTimeString(
                          "en-US",
                          { hour: "2-digit", minute: "2-digit", hour12: false },
                        )}
                      </span>
                      <span
                        title={who}
                        className={cn(
                          "shrink-0 font-semibold",
                          who === principalId
                            ? "text-[color:var(--term-gold)]"
                            : "text-[color:var(--term-ink)]",
                        )}
                      >
                        {who === principalId ? "You" : shortPrincipal(who)}
                      </span>
                      <span className="min-w-0 flex-1 text-[color:var(--term-ink-mid)]">
                        {activityLabel(e.code)}
                        {e.offerId > 0n && (
                          <span className={inkFaint}>
                            {" "}
                            · #{e.offerId.toString()}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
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
