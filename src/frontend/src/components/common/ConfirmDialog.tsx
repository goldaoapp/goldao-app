import { Button } from "@/components/ui/button";
import { ink, inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

interface Props {
  title: string;
  detail: string;
  /** When set, the user must type this word before confirming. */
  word?: string;
  busy?: boolean;
  cancelLabel?: string;
  confirmLabel?: string;
  /** Shown instead of the buttons while busy. */
  progress?: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Modal confirmation used before any action that moves funds or state. */
export function ConfirmDialog({
  title,
  detail,
  word,
  busy,
  progress,
  cancelLabel = "Cancel",
  confirmLabel = "Confirm",
  onCancel,
  onConfirm,
}: Props) {
  const [typed, setTyped] = useState("");
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onCancel);
  // Escape never closes the panel while the action is running.
  close.current = busy ? () => {} : onCancel;
  // The focus moves into the panel and goes back where it was; Escape closes it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div
        ref={box}
        // biome-ignore lint/a11y/useSemanticElements: a native dialog needs its own open and close handling
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-[color:var(--term-border)] bg-card text-card-foreground shadow-2xl p-6 outline-none"
      >
        <p
          id={titleId}
          className={cn("font-display text-lg font-semibold", ink)}
        >
          {title}
        </p>
        <p className={cn("text-sm", inkMid)}>{detail}</p>
        {word && (
          <label className="flex flex-col gap-1.5">
            <span className={cn("font-mono text-[11px]", inkFaint)}>
              Type {word} to continue
            </span>
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              className="rounded-md border border-[color:var(--term-border)] bg-transparent px-3 py-1.5 font-mono text-sm"
            />
          </label>
        )}
        {busy && progress ? (
          progress
        ) : (
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button
              disabled={!!busy || (!!word && typed !== word)}
              className="gradient-primary text-primary-foreground"
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
