import { Progress } from "@/components/ui/progress";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

/** Typical length of a whole operation on the network. Only shapes the movement of the bar. */
const TOTAL_MS = 4_000;

/** The bar slows down towards this value and never passes it while the operation runs. */
const MAX_VALUE = 92;

/**
 * Progress of a multi-step operation. The bar moves on its own in one continuous movement, without
 * jumps between steps, and never reaches the end while the operation runs. The name of the step in
 * progress is shown above it.
 */
export default function TradeProgress({
  steps,
  marks,
  current,
}: {
  steps: readonly string[];
  /** Short name of each step, shown under the bar. */
  marks?: readonly string[];
  /** Index of the step in progress. */
  current: number;
}) {
  const index = Math.min(Math.max(current, 0), steps.length - 1);
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, []);
  const elapsed = Math.max(now - start, 0);
  const value = MAX_VALUE * (1 - Math.exp(-elapsed / TOTAL_MS));
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-[var(--term-alt)] px-4 py-4">
      <div
        className="flex items-center justify-between gap-3 text-[15px] font-semibold"
        aria-live="polite"
      >
        <span className="flex items-center gap-2.5">
          <LoaderCircle
            className="size-4 animate-spin text-[color:var(--term-gold)]"
            aria-hidden="true"
          />
          {steps[index]}
        </span>
        {steps.length > 1 && (
          <span className={cn("font-mono text-xs font-normal", inkMid)}>
            {index + 1} of {steps.length}
          </span>
        )}
      </div>
      <Progress
        value={value}
        aria-label="Progress"
        className="h-2.5 bg-[var(--term-gold-soft)] [&>*]:bg-[var(--term-gold)] [&>*]:duration-100 [&>*]:ease-linear"
      />
      {marks && (
        <div
          className="grid gap-1.5 text-center text-xs"
          style={{
            gridTemplateColumns: `repeat(${marks.length}, minmax(0, 1fr))`,
          }}
        >
          {marks.map((m, i) => (
            <span
              key={m}
              className={cn(
                "transition-colors",
                i < index
                  ? "font-semibold text-[color:var(--term-green)]"
                  : i === index
                    ? "font-semibold"
                    : inkFaint,
              )}
            >
              {m}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
