import { Progress } from "@/components/ui/progress";
import { inkFaint } from "@/lib/term-ui";
import { cn } from "@/lib/utils";

/** Progress bar of a multi-step operation, with the name of the step in progress. */
export default function TradeProgress({
  steps,
  current,
}: {
  steps: readonly string[];
  /** Index of the step in progress. */
  current: number;
}) {
  const index = Math.min(Math.max(current, 0), steps.length - 1);
  const value = Math.round(((index + 1) / steps.length) * 100);
  return (
    <div className="flex flex-col gap-2">
      <Progress value={value} aria-label="Progress" />
      <p className={cn("font-mono text-[11px]", inkFaint)} aria-live="polite">
        Step {index + 1} of {steps.length} · {steps[index]}
      </p>
    </div>
  );
}
