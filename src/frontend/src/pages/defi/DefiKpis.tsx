import { fmtAmount } from "@/lib/defi-format";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { useDefiSummary } from "./useDefi";

/** Traded volume of the last seven days, next to the title of the page. */
export default function DefiKpis() {
  const { data: s } = useDefiSummary();
  return (
    <div className={cn(panel, "flex w-fit flex-col gap-0.5 px-4 py-2.5")}>
      <span className={cn("text-xs", inkMid)}>Volume 7d</span>
      <b className="font-mono text-lg font-semibold leading-tight tabular-nums text-[color:var(--term-ink)]">
        {s ? `${fmtAmount(s.icp7d, "ICP")} ICP` : "-"}
      </b>
      <small className={cn("font-mono text-[11px]", inkFaint)}>
        {s ? `${fmtAmount(s.goldao7d, "GOLDAO")} GOLDAO` : "last 7 days"}
      </small>
    </div>
  );
}
