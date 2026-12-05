import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AcceptStep } from "@/lib/defi-actions";
import {
  afterTakerFees,
  deltaVsSwap,
  fmtAmount,
  fmtAmountExact,
  fmtBps,
  fmtRate,
  rateOf,
  statusInfo,
  swapFeeOf,
  takerLegs,
  takerReceives,
} from "@/lib/defi-format";
import { SEND_FEE } from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { OfferView, StatusView } from "../../backend";
import { Chip, DeltaChip, TokenAmount } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { useDefiConfig, useSwapQuoteState, useWatchedOffer } from "./useDefi";
import { useAcceptOffer } from "./useDefiTrade";
import { useWalletBalances } from "./useDefiWallet";

// The second check is shown as part of the authorization: to the person it is one step.
const STEPS: Record<AcceptStep, number> = {
  check: 0,
  approve: 1,
  recheck: 1,
  accept: 2,
};
const STEP_LABELS = [
  "Checking the offer",
  "Authorizing the payment",
  "Paying",
] as const;

/** How long the accept button waits for the ICPSwap price before going on without it. */
const QUOTE_WAIT_MS = 5_000;

/** How long the result panel follows the trade before pointing to My offers. */
const WATCH_MS = 60_000;

type Stage =
  | { kind: "review" }
  | { kind: "working"; step: number }
  | { kind: "done"; status: StatusView }
  | { kind: "failed"; message: string; unknown: boolean };

/** Accept an offer: one panel with what you pay and get, one button, a progress bar. */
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
  const swapFee = swapFeeOf(get.amount, getFee, feeBps ?? 0n);
  const net = takerReceives(get.amount, getFee, feeBps ?? 0n);
  const delta = deltaVsSwap(afterTakerFees(net, pay.amount, payFee), swapOut);
  const have = balances?.[pay.asset];
  const busy = stage.kind === "working";
  // Only while the person reviews the offer: during and after a payment the balance already moved.
  const reviewing =
    stage.kind === "review" || (stage.kind === "failed" && !stage.unknown);
  const short = reviewing && have !== undefined && have < pay.amount + payFee;
  // Compared with swapping the same payment on ICPSwap: a note from 5% worse, and an explicit
  // confirmation from 20% worse or when there is no price to compare with.
  const market = marketCheck(delta, swapOut, quoteLoading);
  const understood = acceptedNote === market.note;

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
      className="max-w-md"
      showCloseButton={!busy}
      onInteractOutside={(e) => busy && e.preventDefault()}
      onEscapeKeyDown={(e) => busy && e.preventDefault()}
    >
      <DialogHeader>
        <DialogTitle>
          {stage.kind === "done"
            ? "Done"
            : `${get.asset === "GOLDAO" ? "Buy" : "Sell"} GOLDAO · offer #${seen.id}`}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Review and confirm this trade.
        </DialogDescription>
      </DialogHeader>

      {stage.kind !== "done" && (
        <div className="flex flex-col gap-4">
          <dl className="flex flex-col gap-3 text-sm">
            <Row label="You pay">
              <TokenAmount asset={pay.asset} amount={pay.amount} exact />
            </Row>
            <Row label="You receive">
              <TokenAmount asset={get.asset} amount={net} />
            </Row>
            <Row label="Rate">
              <span className="font-mono text-xs">
                {fmtRate(rateOf(seen))} GOLDAO per ICP
              </span>
            </Row>
            <Row label="Swap fee">
              <span className="font-mono text-xs">
                {feeBps === undefined
                  ? configError
                    ? "Not available, retrying"
                    : "Loading"
                  : feeBps === 0n
                    ? "Waived"
                    : swapFee === 0n
                      ? `${fmtBps(feeBps)} · waived on this trade`
                      : `${fmtBps(feeBps)} · ${fmtAmount(swapFee, get.asset)} ${get.asset}`}
              </span>
            </Row>
            <Row label="vs ICPSwap">
              <DeltaChip delta={delta} swapOut={swapOut} asset={get.asset} />
            </Row>
            <div className="flex flex-col gap-1.5 border-t border-[color:var(--term-border-faint)] pt-3">
              <Row label="Network fees, at most">
                <span className={cn("font-mono text-xs", inkMid)}>
                  {fmtAmount(payFee * 2n, pay.asset)} {pay.asset}
                </span>
              </Row>
              <p className={cn("text-[11px] leading-snug", inkFaint)}>
                One fee for the payment and one to authorize it, which is
                skipped if you already have an authorization. The fee of{" "}
                {get.asset} for releasing the escrow and the swap fee are
                already taken off what you receive. The swap fee is only charged
                when the trade completes.
              </p>
              <Row label="Taken from your wallet, at most">
                <span className="font-mono text-xs">
                  {fmtAmountExact(pay.amount + payFee * 2n)} {pay.asset}{" "}
                  <span className={inkFaint}>
                    ({fmtAmountExact(pay.amount)} +{" "}
                    {fmtAmount(payFee * 2n, pay.asset)} fees)
                  </span>
                </span>
              </Row>
            </div>
          </dl>

          {short && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              Not enough {pay.asset}. You have{" "}
              {fmtAmount(have ?? 0n, pay.asset)} {pay.asset}.
            </p>
          )}

          {market.note && (
            <p
              role="alert"
              className="text-xs text-[color:var(--term-warn)]"
              data-ocid="defi.accept.market"
            >
              {market.note}
            </p>
          )}
          {market.confirm && (
            <label className="flex items-start gap-2 text-xs text-[color:var(--term-warn)]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={understood}
                disabled={busy}
                onChange={(e) =>
                  setAcceptedNote(e.target.checked ? market.note : null)
                }
                data-ocid="defi.accept.understood"
              />
              I understand and still want to take this offer.
            </label>
          )}

          {busy && <TradeProgress steps={STEP_LABELS} current={stage.step} />}

          {stage.kind === "failed" && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              {stage.message}
            </p>
          )}

          <p className={cn("text-xs", inkMid)}>
            The offer is checked again just before you pay. If anything changed,
            nothing is paid.
          </p>

          <div className="flex justify-end gap-2">
            {stage.kind === "failed" && stage.unknown ? (
              <Button onClick={onClose}>Close</Button>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  disabled={
                    busy ||
                    short ||
                    feeBps === undefined ||
                    quoteLoading ||
                    (market.confirm && !understood)
                  }
                  onClick={() => void confirm()}
                  data-ocid="defi.accept.confirm"
                >
                  {busy
                    ? "Working…"
                    : quoteLoading
                      ? "Comparing with ICPSwap…"
                      : "Confirm and pay"}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {stage.kind === "done" && (
        <Result
          id={seen.id}
          first={stage.status}
          received={`${fmtAmount(net, get.asset)} ${get.asset}`}
          asset={get.asset}
          onClose={onClose}
        />
      )}
    </DialogContent>
  );
}

/** The end of a trade, followed live until the escrow reaches the wallet of the person. */
function Result({
  id,
  first,
  received,
  asset,
  onClose,
}: {
  id: bigint;
  first: StatusView;
  received: string;
  asset: string;
  onClose: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), WATCH_MS);
    return () => clearTimeout(t);
  }, []);
  const kind0 = first.__kind__;
  const firstFinal = kind0 === "Completed" || kind0 === "NeedsReview";
  const { data: live } = useWatchedOffer(id, !firstFinal && !slow);
  const status = live ?? first;
  const kind = status.__kind__;
  const finished = kind === "Completed" || kind === "NeedsReview";
  const waiting = !finished && !slow;

  const view =
    kind === "Completed"
      ? {
          tone: "good" as const,
          chip: "Received",
          text: `You received ${received}.`,
          note: "It is in your wallet.",
        }
      : kind === "Paid"
        ? {
            tone: "warn" as const,
            chip: "Releasing",
            text: "Your payment was sent.",
            note: `The ${asset} is on its way to your wallet.`,
          }
        : kind === "NeedsReview"
          ? {
              tone: "warn" as const,
              chip: "Under review",
              text: "The payment is not confirmed yet.",
              note: statusInfo(status).help,
            }
          : {
              tone: "warn" as const,
              chip: "Pending",
              text: "The payment is not confirmed yet.",
              note: "The desk keeps retrying until the ledger answers. Nothing is lost or paid twice.",
            };

  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-sm" aria-live="polite">
        <Chip tone={view.tone}>
          {waiting ? (
            <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
          ) : (
            kind === "Completed" && (
              <Check className="size-3" aria-hidden="true" />
            )
          )}{" "}
          {view.chip}
        </Chip>
        <span>{view.text}</span>
      </p>
      <p className={cn("text-xs", inkMid)}>
        {view.note}
        {slow && !finished
          ? " It is taking longer than usual and is retried automatically. You can follow it in My offers."
          : ""}
      </p>
      <Button onClick={onClose}>Close</Button>
    </div>
  );
}

/** What to say about the price of the offer compared with ICPSwap. */
export function marketCheck(
  delta: number | null,
  swapOut: bigint | null,
  loading: boolean,
): { note: string; confirm: boolean } {
  if (loading) return { note: "", confirm: false };
  if (swapOut === null || delta === null) {
    return {
      note: "There is no ICPSwap price to compare this offer with right now.",
      confirm: true,
    };
  }
  if (delta < -20) {
    return {
      note: `This offer gives ${Math.abs(delta).toFixed(1)}% less than swapping the same amount on ICPSwap.`,
      confirm: true,
    };
  }
  if (delta < -5) {
    return {
      note: `This offer gives ${Math.abs(delta).toFixed(1)}% less than swapping the same amount on ICPSwap.`,
      confirm: false,
    };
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
    <div className="flex items-center justify-between gap-3">
      <dt className={cn("font-mono text-[11px]", inkFaint)}>{label}</dt>
      <dd className="font-mono">{children}</dd>
    </div>
  );
}
