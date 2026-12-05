import { Progress } from "@/components/ui/progress";
import { inkFaint } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { useEffect, useState } from "react";

/** Typical length of one step on the network. Only shapes the movement of the bar. */
const STEP_MS = 2_500;

/**
 * Progress bar of a multi-step operation, with the name of the step in progress. The bar keeps
 * moving inside the current step and slows down before the next mark, so it never looks stuck and
 * never reaches the end before the last step is done.
 */
export default function TradeProgress({
  steps,
  current,
}: {
  steps: readonly string[];
  /** Index of the step in progress. */
  current: number;
}) {
  const index = Math.min(Math.max(current, 0), steps.length - 1);
  const [mark, setMark] = useState(() => ({ index, at: Date.now() }));
  const [now, setNow] = useState(() => Date.now());
  if (mark.index !== index) setMark({ index, at: Date.now() });
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  const elapsed = mark.index === index ? Math.max(now - mark.at, 0) : 0;
  const inside = 0.9 * (1 - Math.exp(-elapsed / STEP_MS));
  const value = Math.round(((index + inside) / steps.length) * 100);
  return (
    <div className="flex flex-col gap-2">
      <Progress
        value={value}
        aria-label="Progress"
        className="[&>*]:duration-300 [&>*]:ease-linear"
      />
      <p className={cn("font-mono text-[11px]", inkFaint)} aria-live="polite">
        Step {index + 1} of {steps.length} · {steps[index]}
      </p>
    </div>
  );
}
