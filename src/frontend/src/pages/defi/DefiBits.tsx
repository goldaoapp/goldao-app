import { shortPrincipal } from "@/lib/common-format";
import {
  type Asset,
  type Tone,
  fmtAmount,
  fmtAmountExact,
  fmtDeltaShort,
  fmtMore,
  statusInfo,
} from "@/lib/defi-format";
import { cn } from "@/lib/utils";
import type { StatusView } from "../../backend";

const TONES: Record<Tone, string> = {
  good: "border-[color:var(--term-green-border)] bg-[var(--term-green-bg)] text-[color:var(--term-green)]",
  warn: "border-transparent bg-[var(--term-warn-bg)] text-[color:var(--term-warn)]",
  gold: "border-transparent bg-[var(--term-gold-soft)] text-[color:var(--term-gold)]",
  mute: "border-[color:var(--term-border-faint)] bg-[var(--term-alt)] text-[color:var(--term-ink-faint)]",
};

export function Chip({
  tone,
  children,
  title,
}: {
  tone: Tone;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-px font-mono text-[11px]",
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export function StatusChip({ status }: { status: StatusView }) {
  const info = statusInfo(status);
  return (
    <Chip tone={info.tone} title={info.help}>
      {info.label}
    </Chip>
  );
}

/**
 * What the taker gains against swapping the same payment on ICPSwap.
 * Positive reads as "more", so it is never mistaken for a higher price.
 */
export function DeltaChip({
  delta,
  swapOut,
  asset,
  compact = false,
}: {
  delta: number | null;
  swapOut?: bigint | null;
  asset?: Asset;
  /** "+1.5%" or "−8.8%" instead of "+1.5% more" or "8.8% less". */
  compact?: boolean;
}) {
  if (delta === null) {
    return (
      <span
        className="font-mono text-[11px] text-[color:var(--term-ink-faint)]"
        title="No ICPSwap quote available right now"
      >
        n/a
      </span>
    );
  }
  const title =
    swapOut && asset
      ? `ICPSwap would give you ${fmtAmount(swapOut, asset)} ${asset} for the same payment, price impact included`
      : "Compared with swapping the same payment on ICPSwap right now, price impact included";
  return (
    <Chip tone={delta > 0 ? "good" : "mute"} title={title}>
      {compact ? fmtDeltaShort(delta) : fmtMore(delta)}
    </Chip>
  );
}

const LOGOS: Record<Asset, string> = {
  GOLDAO: "/logos/goldao.png",
  ICP: "/logos/icp.png",
};

/** Soft color of each token's amounts, so GOLDAO and ICP numbers are told apart at a glance. */
export const TOKEN_TEXT: Record<Asset, string> = {
  GOLDAO: "text-[#94690f] dark:text-[#ecd08a]",
  ICP: "text-[#6d4fb0] dark:text-[#c9b2f2]",
};

/** The logo of a token, round, at the given size in pixels. */
export function TokenLogo({
  asset,
  size = 16,
  className,
}: {
  asset: Asset;
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={LOGOS[asset]}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn("shrink-0 rounded-full", className)}
    />
  );
}

export function TokenAmount({
  asset,
  amount,
  className,
  exact = false,
}: {
  asset: Asset;
  amount: bigint;
  className?: string;
  /** All decimals, for what leaves the wallet. Otherwise rounded down to the display decimals. */
  exact?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <img src={LOGOS[asset]} alt="" className="size-4 rounded-full" />
      <span>{exact ? fmtAmountExact(amount) : fmtAmount(amount, asset)}</span>
      <span className="text-[color:var(--term-ink-faint)]">{asset}</span>
    </span>
  );
}

export function Who({ principal, me }: { principal: string; me: boolean }) {
  if (me) {
    return <span className="text-[color:var(--term-gold)]">You</span>;
  }
  return <span title={principal}>{shortPrincipal(principal)}</span>;
}
