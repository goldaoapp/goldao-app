import { fmtAmount, fmtPrice, lastTradePrice } from "@/lib/defi-format";
import { eyebrow, inkFaint, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { useDefiSummary, useRecentTrades, useSwapPrice } from "./useDefi";

function Kpi({
  label,
  value,
  caption,
}: { label: string; value: string; caption: string }) {
  return (
    <div className={cn(panel, "flex flex-col gap-0.5 p-3")}>
      <span className={cn(eyebrow, inkFaint, "text-[10px]")}>{label}</span>
      <b className="font-display text-xl font-semibold tabular-nums text-[color:var(--term-ink)]">
        {value}
      </b>
      <small className={cn("font-mono text-[11px]", inkFaint)}>{caption}</small>
    </div>
  );
}

/** The two reference prices, in ICP per GOLDAO: ICPSwap now and the last trade of the desk. */
function PriceKpi({ swap, last }: { swap: string; last: string }) {
  return (
    <div className={cn(panel, "flex flex-col gap-1 p-3")}>
      <span className={cn(eyebrow, inkFaint, "text-[10px]")}>
        GOLDAO price (ICP)
      </span>
      <dl className="flex flex-col gap-0.5 font-mono text-[13px] text-[color:var(--term-ink)]">
        {[
          ["ICPSwap", swap],
          ["Last trade", last],
        ].map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between">
            <dt className={cn("text-[11px]", inkFaint)}>{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function DefiKpis() {
  const { data: s } = useDefiSummary();
  const { data: swapPrice } = useSwapPrice();
  const { data: trades } = useRecentTrades(true);
  const dash = "-";
  const offers = s ? s.openOffers.toString() : dash;
  const goldao = s ? fmtAmount(s.openGoldao, "GOLDAO") : dash;
  const icp = s ? fmtAmount(s.openIcp, "ICP") : dash;
  const volume = s ? `${fmtAmount(s.icp7d, "ICP")} ICP` : dash;
  const swap = swapPrice ? fmtPrice(swapPrice) : dash;
  const lastPrice = lastTradePrice(trades ?? []);
  const last = lastPrice === null ? dash : fmtPrice(lastPrice);
  return (
    <>
      <div className="hidden grid-cols-5 gap-3 md:grid">
        <Kpi label="Open offers" value={offers} caption="waiting for a taker" />
        <Kpi label="GOLDAO for sale" value={goldao} caption="in open offers" />
        <Kpi label="ICP for sale" value={icp} caption="in open offers" />
        <Kpi
          label="Volume 7D"
          value={volume}
          caption={
            s
              ? `${fmtAmount(s.goldao7d, "GOLDAO")} GOLDAO, last 7 days`
              : "last 7 days"
          }
        />
        <PriceKpi swap={swap} last={last} />
      </div>
      <div
        className={cn(
          panel,
          "divide-y divide-[color:var(--term-border-faint)] py-1 md:hidden",
        )}
      >
        {[
          [
            ["Offers", offers],
            ["GOLDAO", goldao],
            ["ICP", icp],
          ],
          [
            ["ICPSwap", swap],
            ["Last trade", last],
          ],
        ].map((cells) => (
          <dl
            key={cells[0][0]}
            className={cn(
              "grid divide-x divide-[color:var(--term-border-faint)] py-2",
              cells.length === 3 ? "grid-cols-3" : "grid-cols-2",
            )}
          >
            {cells.map(([label, value]) => (
              <div key={label} className="flex flex-col items-center px-2">
                <dt className={cn(eyebrow, inkFaint, "text-[9px]")}>{label}</dt>
                <dd className="font-mono text-sm font-semibold tabular-nums text-[color:var(--term-ink)]">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
    </>
  );
}
