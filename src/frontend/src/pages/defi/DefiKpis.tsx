import { fmtAmount } from "@/lib/defi-format";
import { eyebrow, inkFaint, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { useDefiSummary } from "./useDefi";

function Kpi({
  label,
  value,
  caption,
}: { label: string; value: string; caption: string }) {
  return (
    <div className={cn(panel, "flex flex-col gap-1 p-4")}>
      <span className={cn(eyebrow, inkFaint)}>{label}</span>
      <b className="font-display text-2xl font-semibold tabular-nums text-[color:var(--term-ink)]">
        {value}
      </b>
      <small className={cn("font-mono text-[11px]", inkFaint)}>{caption}</small>
    </div>
  );
}

export default function DefiKpis() {
  const { data: s } = useDefiSummary();
  const dash = "-";
  const offers = s ? s.openOffers.toString() : dash;
  const goldao = s ? fmtAmount(s.openGoldao, "GOLDAO") : dash;
  const icp = s ? fmtAmount(s.openIcp, "ICP") : dash;
  const volume = s ? `${fmtAmount(s.icp7d, "ICP")} ICP` : dash;
  return (
    <>
      <div className="hidden grid-cols-4 gap-3 md:grid">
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
      </div>
      <dl
        className={cn(
          panel,
          "grid grid-cols-3 divide-x divide-[color:var(--term-border-faint)] py-2 md:hidden",
        )}
      >
        {[
          ["Offers", offers],
          ["GOLDAO", goldao],
          ["ICP", icp],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col items-center px-2">
            <dt className={cn(eyebrow, inkFaint, "text-[9px]")}>{label}</dt>
            <dd className="font-mono text-sm font-semibold tabular-nums text-[color:var(--term-ink)]">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
