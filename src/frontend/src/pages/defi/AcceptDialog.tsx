import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import type { AcceptStep } from "@/lib/defi-actions";
import {
  type Asset,
  afterTakerFees,
  deltaVsSwap,
  fmtAmount,
  fmtAmountExact,
  gainVsSwap,
  statusInfo,
  takerLegs,
  takerReceives,
} from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { OfferView, StatusView } from "../../backend";
import { Chip } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { useDefiConfig, useSwapQuoteState, useWatchedOffer } from "./useDefi";
import { useAcceptOffer } from "./useDefiTrade";
import { useWalletBalances } from "./useDefiWallet";

const STEPS: Record<AcceptStep, number> = {
  check: 0,
  approve: 1,
  accept: 2,
};
const STEP_LABELS = [
  "Checking the offer",
  "Authorizing the payment",
  "Paying",
] as const;
const STEP_MARKS = ["Check", "Authorize", "Pay"] as const;

/** How long the accept button waits for the ICPSwap price before going on without it. */
const QUOTE_WAIT_MS = 5_000;

/** How long the result panel follows the trade before pointing to My offers. */
const WATCH_MS = 60_000;

/** Length of the count up of the amount received. */
const COUNT_MS = 700;

const PILL =
  "inline-flex items-center self-start rounded-full px-3 py-1 font-mono text-sm font-semibold";
const PILL_TONES = {
  good: "bg-[var(--term-green-bg)] text-[color:var(--term-green)]",
  warn: "bg-[var(--term-warn-bg)] text-[color:var(--term-warn)]",
  mute: "bg-[var(--term-alt)] text-[color:var(--term-ink-faint)]",
} as const;

type Stage =
  | { kind: "review" }
  | { kind: "working"; step: number }
  | { kind: "done"; status: StatusView }
  | { kind: "failed"; message: string; unknown: boolean };

/** Accept an offer: what you get, one button, a progress bar and the result. */
export default function AcceptDialog({
  offer,
  onClose,
}: {
  offer: OfferView | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={offer !== null} onOpenChange={(o) => !o && onClose()}>
      {offer && <Body offer={offer} onClose={onClose} />}
    </Dialog>
  );
}

function Body({
  offer,
  onClose,
}: {
  offer: OfferView;
  onClose: () => void;
}) {
  // The offer as the person saw it when they opened the panel. The flow compares it with a fresh read.
  const [seen] = useState(offer);
  const [stage, setStage] = useState<Stage>({ kind: "review" });
  const accept = useAcceptOffer();
  const { data: balances } = useWalletBalances();
  const { quote: swapOut, loading: quoteFetching } = useSwapQuoteState(seen);
  // The price is waited for a few seconds at most; after that it counts as missing.
  const [quoteWaitOver, setQuoteWaitOver] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQuoteWaitOver(true), QUOTE_WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  const quoteLoading = quoteFetching && !quoteWaitOver;
  // The warning the person accepted. A new warning, for example a price arriving late, needs a new tick.
  const [acceptedNote, setAcceptedNote] = useState<string | null>(null);
  const { data: config, isError: configError } = useDefiConfig();
  const feeBps = config?.swapFeeBps;

  const { get, pay } = takerLegs(seen);
  const payFee = SEND_FEE[pay.asset];
  const getFee = SEND_FEE[get.asset];
  const net = takerReceives(get.amount, getFee, feeBps ?? 0n);
  // What can leave the wallet: the payment and the fees of the authorization and the payment.
  const spend = pay.amount + 2n * payFee;
  const compared = afterTakerFees(net, pay.amount, payFee);
  const delta = deltaVsSwap(compared, swapOut);
  const gain = gainVsSwap(compared, swapOut);
  const have = balances?.[pay.asset];
  const busy = stage.kind === "working";
  // Only while the person reviews the offer: during and after a payment the balance already moved.
  const reviewing =
    stage.kind === "review" || (stage.kind === "failed" && !stage.unknown);
  const short = reviewing && have !== undefined && have < pay.amount + payFee;
  // Compared with swapping the same payment on ICPSwap: an explicit confirmation from 20% worse or
  // when there is no price to compare with.
  const market = marketCheck(delta, swapOut, quoteLoading);
  const understood = acceptedNote === market.note;
  const title = `${get.asset === "GOLDAO" ? "Buy" : "Sell"} GOLDAO`;

  const confirm = async () => {
    if (feeBps === undefined) return;
    setStage({ kind: "working", step: 0 });
    const result = await accept(
      {
        id: seen.id,
        side: seen.side,
        sellAmount: seen.sellAmount,
        askAmount: seen.askAmount,
        feeBps,
      },
      (s) => setStage({ kind: "working", step: STEPS[s] }),
    );
    setStage(
      result.ok
        ? { kind: "done", status: result.status }
        : {
            kind: "failed",
            message: result.message,
            unknown: result.code === "unknown",
          },
    );
  };

  return (
    <DialogContent
      className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto overflow-x-hidden sm:max-w-md"
      showCloseButton={!busy}
      onInteractOutside={(e) => busy && e.preventDefault()}
      onEscapeKeyDown={(e) => busy && e.preventDefault()}
    >
      <DialogHeader>
        <DialogTitle className="text-xl">
          <span className="text-[color:var(--term-ink-faint)]">
            #{seen.id.toString()}
          </span>{" "}
          {title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Review and confirm this trade.
        </DialogDescription>
      </DialogHeader>

      {stage.kind !== "done" && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col overflow-hidden rounded-2xl border border-[color:var(--term-border-faint)] bg-[var(--term-alt)] text-center">
            <div className="flex flex-col gap-1 px-5 pt-5 pb-4">
              <span className={cn("text-sm", inkMid)}>You get</span>
              {feeBps === undefined ? (
                <span className={cn("py-2 text-base", inkMid)}>
                  {configError ? "Not available, retrying" : "Loading"}
                </span>
              ) : (
                <span className="font-mono text-3xl font-semibold leading-tight sm:text-4xl">
                  {fmtAmount(net, get.asset)}{" "}
                  <span className="text-xl sm:text-2xl">{get.asset}</span>
                </span>
              )}
            </div>
            <GainBand gain={gain} asset={get.asset} loading={quoteLoading} />
          </div>

          <dl
            className={cn(
              "flex flex-col gap-3 text-[15px] transition-opacity",
              busy && "opacity-60",
            )}
          >
            <Row label="You pay (fees included)">
              <span className="font-semibold">
                {fmtAmountExact(spend)} {pay.asset}
              </span>
            </Row>
          </dl>

          {short && (
            <p role="alert" className="text-sm text-[color:var(--term-warn)]">
              Not enough {pay.asset}. You have{" "}
              {fmtAmount(have ?? 0n, pay.asset)} {pay.asset}.
            </p>
          )}

          {market.confirm && !busy && (
            <label className="flex min-h-11 items-center gap-3 rounded-xl bg-[var(--term-warn-bg)] p-3.5 text-[15px] text-[color:var(--term-warn)]">
              <input
                type="checkbox"
                className="size-5"
                checked={understood}
                onChange={(e) =>
                  setAcceptedNote(e.target.checked ? market.note : null)
                }
                data-ocid="defi.accept.understood"
              />
              I accept this price
            </label>
          )}

          {stage.kind === "failed" && (
            <p role="alert" className="text-sm text-[color:var(--term-warn)]">
              {stage.message}
            </p>
          )}

          {busy ? (
            <TradeProgress
              steps={STEP_LABELS}
              marks={STEP_MARKS}
              current={stage.step}
            />
          ) : stage.kind === "failed" && stage.unknown ? (
            <Button className="h-14 text-base" onClick={onClose}>
              Close
            </Button>
          ) : (
            <div className="flex gap-2.5">
              <Button
                variant="outline"
                className="h-14 w-28 text-base"
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                className="h-14 flex-1 text-base font-semibold"
                disabled={
                  short ||
                  feeBps === undefined ||
                  quoteLoading ||
                  (market.confirm && !understood)
                }
                onClick={() => void confirm()}
                data-ocid="defi.accept.confirm"
              >
                {quoteLoading ? "Comparing with ICPSwap…" : title}
              </Button>
            </div>
          )}
        </div>
      )}

      {stage.kind === "done" && (
        <Result
          id={seen.id}
          first={stage.status}
          net={net}
          asset={get.asset}
          gain={gain}
          onClose={onClose}
        />
      )}
    </DialogContent>
  );
}

/** How much more or less the offer gives than swapping the same payment on ICPSwap. */
const BAND =
  "border-t border-[color:var(--term-border-faint)] px-4 py-3 font-mono text-sm font-semibold sm:text-base";

/** How much more, or less, the offer gives than ICPSwap, across the bottom of the amount card. */
function GainBand({
  gain,
  asset,
  loading,
}: {
  gain: bigint | null;
  asset: Asset;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className={cn(BAND, "text-sm font-normal", inkMid)}>
        Comparing with ICPSwap…
      </div>
    );
  }
  if (gain === null) {
    return (
      <div className={cn(BAND, "text-sm font-normal", inkMid)}>
        No ICPSwap price
      </div>
    );
  }
  const good = gain >= 0n;
  return (
    <div
      className={cn(BAND, good ? PILL_TONES.good : PILL_TONES.warn)}
      data-ocid="defi.accept.market"
    >
      {good ? "+" : "−"}
      {fmtAmount(good ? gain : -gain, asset)} {asset} {good ? "more" : "less"}{" "}
      than ICPSwap
    </div>
  );
}

/** A number that counts up from zero to its value once, after it appears. */
function useCountUp(value: bigint): bigint {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const running = now - start < COUNT_MS;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 30);
    return () => clearInterval(t);
  }, [running]);
  if (!running) return value;
  const x = Math.max(now - start, 0) / COUNT_MS;
  const eased = 1 - (1 - x) ** 3;
  return (value * BigInt(Math.round(eased * 1000))) / 1000n;
}

/** The end of a trade, followed live until the escrow reaches the wallet of the person. */
function Result({
  id,
  first,
  net,
  asset,
  gain,
  onClose,
}: {
  id: bigint;
  first: StatusView;
  net: bigint;
  asset: Asset;
  gain: bigint | null;
  onClose: () => void;
}) {
  const [slow, setSlow] = useState(false);
  const [since] = useState(() => Date.now());
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), WATCH_MS);
    return () => clearTimeout(t);
  }, []);
  const kind0 = first.__kind__;
  const firstFinal = kind0 === "Completed" || kind0 === "NeedsReview";
  const { data: live, dataUpdatedAt } = useWatchedOffer(
    id,
    !firstFinal && !slow,
  );
  // An offer that is no longer among the trades of the person was opened again: nothing was paid.
  // Only an answer read with the same session says that: signed out, the list is another one.
  const { principalId } = useAuth();
  const [signer] = useState(principalId);
  const sameSession = principalId !== null && principalId === signer;
  const reopened =
    sameSession && !firstFinal && dataUpdatedAt > since && live === undefined;
  const status = live ?? first;
  const kind = status.__kind__;
  const finished = reopened || kind === "Completed" || kind === "NeedsReview";
  const waiting = !finished && !slow;

  if (!reopened && kind === "Completed") {
    return <Received net={net} asset={asset} gain={gain} onClose={onClose} />;
  }

  const view = reopened
    ? {
        chip: "Not paid",
        text: "The payment was not made.",
        note: "The offer is open again.",
      }
    : kind === "Paid"
      ? {
          chip: "Releasing",
          text: "Your payment was sent.",
          note: `The ${asset} is on its way to your wallet.`,
        }
      : kind === "NeedsReview"
        ? {
            chip: "Under review",
            text: "The payment is not confirmed yet.",
            note: statusInfo(status).help,
          }
        : {
            chip: "Pending",
            text: "The payment is not confirmed yet.",
            note: "Keep this page open, or come back later: the app retries each time you open DeFi. Nothing is paid twice.",
          };

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-[15px]" aria-live="polite">
        <Chip tone="warn">
          {waiting && (
            <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
          )}{" "}
          {view.chip}
        </Chip>
        <span>{view.text}</span>
      </p>
      <p className={cn("text-sm", inkMid)}>
        {!sameSession && !firstFinal
          ? "Sign in again to follow it in My offers. "
          : ""}
        {view.note}
        {slow && !finished
          ? " It is taking longer than usual and is retried automatically. You can follow it in My offers."
          : ""}
      </p>
      <Button className="h-14 text-base" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

/** A completed trade: what reached the wallet, with a short entrance. */
function Received({
  net,
  asset,
  gain,
  onClose,
}: {
  net: bigint;
  asset: Asset;
  gain: bigint | null;
  onClose: () => void;
}) {
  const shown = useCountUp(net);
  const rise = "animate-in fade-in slide-in-from-bottom-2 fill-mode-both";
  return (
    <div
      className="flex flex-col items-center gap-3 py-1 text-center"
      aria-live="polite"
    >
      <span className="flex size-20 items-center justify-center rounded-full bg-[var(--term-green)] text-white animate-in zoom-in-50 fade-in duration-500 fill-mode-both">
        <Check className="size-10" strokeWidth={3} aria-hidden="true" />
      </span>
      <span className={cn("text-[15px] delay-200", inkMid, rise)}>
        You received
      </span>
      <span
        className={cn(
          "font-mono text-3xl font-semibold leading-tight delay-300",
          rise,
        )}
      >
        {fmtAmount(shown, asset)} {asset}
      </span>
      {gain !== null && (
        <span
          className={cn(
            PILL,
            "self-center [animation-delay:400ms]",
            gain >= 0n ? PILL_TONES.good : PILL_TONES.warn,
            rise,
          )}
        >
          {gain >= 0n ? "+" : "−"}
          {fmtAmount(gain >= 0n ? gain : -gain, asset)} {asset} vs ICPSwap
        </span>
      )}
      <span className={cn("text-sm delay-500", inkMid, rise)}>
        It is in your wallet.
      </span>
      <Button className="mt-2 h-14 w-full text-base" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

/** Whether the price of the offer needs an explicit confirmation, compared with ICPSwap. */
export function marketCheck(
  delta: number | null,
  swapOut: bigint | null,
  loading: boolean,
): { note: string; confirm: boolean } {
  if (loading) return { note: "", confirm: false };
  if (swapOut === null || delta === null) {
    return { note: "no-price", confirm: true };
  }
  if (delta < -20) {
    return { note: `worse:${delta.toFixed(1)}`, confirm: true };
  }
  return { note: "", confirm: false };
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={inkMid}>{label}</dt>
      <dd className="font-mono">{children}</dd>
    </div>
  );
}
