import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  type CreateInput,
  type CreateStep,
  termsProblem,
} from "@/lib/defi-actions";
import {
  type Asset,
  afterReleaseFee,
  fmtAmount,
  fmtPrice,
  priceOf,
} from "@/lib/defi-format";
import {
  SEND_FEE,
  fmtExact,
  maxSendable,
  parseAmount,
} from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { useState } from "react";
import type { Side } from "../../backend";
import { Chip, TokenAmount } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { useDefiConfig, useSwapPrice } from "./useDefi";
import { useCreateOffer } from "./useDefiTrade";
import { useWalletBalances } from "./useDefiWallet";

// The side as the backend sends it, compared as text so this file loads without the generated actor.
const SELL_GOLDAO = "sellGoldao" as Side;
const SELL_ICP = "sellIcp" as Side;

const DAY = 86_400;
const EXPIRIES = [
  { label: "1 day", seconds: DAY },
  { label: "7 days", seconds: 7 * DAY },
  { label: "30 days", seconds: 30 * DAY },
] as const;

const STEPS: Record<CreateStep, number> = {
  check: 0,
  approve: 1,
  recheck: 2,
  create: 3,
};
const STEP_LABELS = [
  "Checking the desk",
  "Authorizing the deposit",
  "Checking again",
  "Publishing the offer",
] as const;

type Stage =
  | { kind: "form" }
  | { kind: "working"; step: number }
  | { kind: "done"; id: bigint }
  | { kind: "failed"; message: string; unknown: boolean };

/** Publish an offer: one panel with the terms and exactly what gets locked, one button. */
export default function CreateOfferDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && <Body onClose={onClose} />}
    </Dialog>
  );
}

function Body({ onClose }: { onClose: () => void }) {
  const [side, setSide] = useState<Side>(SELL_GOLDAO);
  const [sellText, setSellText] = useState("");
  const [askText, setAskText] = useState("");
  const [seconds, setSeconds] = useState<number>(7 * DAY);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const create = useCreateOffer();
  const { data: config } = useDefiConfig();
  const { data: balances } = useWalletBalances();
  const { data: swapPrice } = useSwapPrice();

  const sellAsset: Asset = side === SELL_GOLDAO ? "GOLDAO" : "ICP";
  const askAsset: Asset = side === SELL_GOLDAO ? "ICP" : "GOLDAO";
  const fee = SEND_FEE[sellAsset];
  const sell = parseAmount(sellText);
  const ask = parseAmount(askText);
  const have = balances?.[sellAsset];
  const maxSell =
    have === undefined
      ? 0n
      : maxSendable(maxSendable(have, sellAsset), sellAsset);
  const busy = stage.kind === "working";
  const lock = sell === null ? 0n : sell + fee;
  const short = have !== undefined && sell !== null && have < lock + fee;
  const price =
    sell !== null && ask !== null
      ? priceOf({ side, sellAmount: sell, askAmount: ask })
      : null;

  const pickSide = (s: Side) => {
    setSide(s);
    setSellText("");
    setAskText("");
    setError("");
  };

  const input = (): CreateInput | null => {
    if (sell === null || ask === null || !config) return null;
    return {
      side,
      sellAmount: sell,
      askAmount: ask,
      expiresInSeconds: BigInt(seconds),
    };
  };

  const confirm = async () => {
    const terms = input();
    if (!terms || !config) {
      setError("Enter both amounts, for example 12.5.");
      return;
    }
    const problem = termsProblem(config, terms);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setStage({ kind: "working", step: 0 });
    const result = await create(terms, (s) =>
      setStage({ kind: "working", step: STEPS[s] }),
    );
    setStage(
      result.ok
        ? { kind: "done", id: result.id }
        : {
            kind: "failed",
            message: result.message,
            unknown: result.code === "unknown",
          },
    );
  };

  const expiries = EXPIRIES.filter(
    (e) =>
      !config ||
      (BigInt(e.seconds) * 1_000_000_000n >= config.minExpiryNs &&
        BigInt(e.seconds) * 1_000_000_000n <= config.maxExpiryNs),
  );

  return (
    <DialogContent
      className="max-h-[92dvh] max-w-md overflow-y-auto"
      showCloseButton={!busy}
      onInteractOutside={(e) => busy && e.preventDefault()}
      onEscapeKeyDown={(e) => busy && e.preventDefault()}
    >
      <DialogHeader>
        <DialogTitle>
          {stage.kind === "done" ? "Offer submitted" : "Create offer"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Publish an offer to sell GOLDAO or ICP at a fixed price.
        </DialogDescription>
      </DialogHeader>

      {stage.kind === "done" ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-sm">
            <Chip tone="good">
              <Check className="size-3" aria-hidden="true" /> Open
            </Chip>
            <span>Offer #{stage.id.toString()} is live.</span>
          </p>
          <p className={cn("text-xs", inkMid)}>
            You can cancel it any time from My offers. When it sells, the
            payment goes straight to your wallet.
          </p>
          <Button onClick={onClose}>Close</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="inline-flex w-fit rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
            {[
              { v: SELL_GOLDAO, label: "Sell GOLDAO" },
              { v: SELL_ICP, label: "Sell ICP" },
            ].map(({ v, label }) => (
              <button
                key={v}
                type="button"
                disabled={busy}
                aria-pressed={side === v}
                onClick={() => pickSide(v)}
                className={cn(
                  "rounded px-3 py-1 transition-colors",
                  side === v
                    ? "bg-primary text-primary-foreground"
                    : "text-[color:var(--term-ink-faint)] hover:text-[color:var(--term-ink)]",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="defi-create-sell"
                className={cn("font-mono text-[11px]", inkFaint)}
              >
                You sell ({sellAsset})
              </label>
              <button
                type="button"
                disabled={busy || maxSell <= 0n}
                className="font-mono text-[11px] text-[color:var(--term-gold)] hover:underline disabled:opacity-40"
                onClick={() => {
                  const cap =
                    config === undefined
                      ? maxSell
                      : sellAsset === "GOLDAO"
                        ? config.goldaoMax
                        : config.icpMax;
                  setSellText(fmtExact(maxSell < cap ? maxSell : cap));
                  setError("");
                }}
              >
                Max
              </button>
            </div>
            <Input
              id="defi-create-sell"
              value={sellText}
              disabled={busy}
              onChange={(e) => {
                setSellText(e.target.value);
                setError("");
              }}
              inputMode="decimal"
              placeholder="0.0"
              autoComplete="off"
              className="font-mono"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="defi-create-ask"
              className={cn("font-mono text-[11px]", inkFaint)}
            >
              You ask ({askAsset})
            </label>
            <Input
              id="defi-create-ask"
              value={askText}
              disabled={busy}
              onChange={(e) => {
                setAskText(e.target.value);
                setError("");
              }}
              inputMode="decimal"
              placeholder="0.0"
              autoComplete="off"
              className="font-mono"
            />
          </div>

          <div
            className={cn(
              "flex flex-col gap-1 font-mono text-[11px]",
              inkFaint,
            )}
          >
            <span>
              Your price: {price ? fmtPrice(price) : "-"} ICP per GOLDAO
            </span>
            {swapPrice ? (
              <span>
                ICPSwap price now: {fmtPrice(swapPrice)} ICP per GOLDAO
              </span>
            ) : null}
            {config && (
              <span>
                Limits:{" "}
                {fmtAmount(
                  sellAsset === "GOLDAO" ? config.goldaoMin : config.icpMin,
                  sellAsset,
                )}
                {" - "}
                {fmtAmount(
                  sellAsset === "GOLDAO" ? config.goldaoMax : config.icpMax,
                  sellAsset,
                )}{" "}
                {sellAsset} sold,{" "}
                {fmtAmount(
                  askAsset === "GOLDAO" ? config.goldaoMin : config.icpMin,
                  askAsset,
                )}
                {" - "}
                {fmtAmount(
                  askAsset === "GOLDAO" ? config.goldaoMax : config.icpMax,
                  askAsset,
                )}{" "}
                {askAsset} asked
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className={cn("font-mono text-[11px]", inkFaint)}>
              Expires in
            </span>
            <div className="inline-flex w-fit rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
              {expiries.map((e) => (
                <button
                  key={e.seconds}
                  type="button"
                  disabled={busy}
                  aria-pressed={seconds === e.seconds}
                  onClick={() => setSeconds(e.seconds)}
                  className={cn(
                    "rounded px-3 py-1 transition-colors",
                    seconds === e.seconds
                      ? "bg-primary text-primary-foreground"
                      : "text-[color:var(--term-ink-faint)] hover:text-[color:var(--term-ink)]",
                  )}
                >
                  {e.label}
                </button>
              ))}
            </div>
          </div>

          {sell !== null && (
            <dl className="flex flex-col gap-2 border-t border-[color:var(--term-border-faint)] pt-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  Locked in escrow
                </dt>
                <dd className="font-mono">
                  <TokenAmount asset={sellAsset} amount={sell} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  Network fees now, at most
                </dt>
                <dd className={cn("font-mono text-xs", inkMid)}>
                  {fmtAmount(fee * 2n, sellAsset)} {sellAsset}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  If cancelled or expired you get back
                </dt>
                <dd className={cn("font-mono text-xs", inkMid)}>
                  {fmtAmount(afterReleaseFee(sell, fee), sellAsset)} {sellAsset}
                </dd>
              </div>
              {ask !== null && (
                <div className="flex items-center justify-between gap-3">
                  <dt className={cn("font-mono text-[11px]", inkFaint)}>
                    If it sells you receive
                  </dt>
                  <dd className="font-mono">
                    <TokenAmount asset={askAsset} amount={ask} />
                  </dd>
                </div>
              )}
            </dl>
          )}

          {price !== null &&
            swapPrice &&
            Math.abs(price / swapPrice - 1) > 0.2 && (
              <p className="text-xs text-[color:var(--term-warn)]">
                Your price is{" "}
                {Math.round(Math.abs(price / swapPrice - 1) * 100)}%{" "}
                {price > swapPrice ? "above" : "below"} the ICPSwap price. Check
                the amounts before you publish.
              </p>
            )}

          {short && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              Not enough {sellAsset}. You need the amount plus the network fees
              ({fmtAmount(lock + fee, sellAsset)} {sellAsset}) and you have{" "}
              {fmtAmount(have ?? 0n, sellAsset)}.
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              {error}
            </p>
          )}
          {busy && <TradeProgress steps={STEP_LABELS} current={stage.step} />}
          {stage.kind === "failed" && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              {stage.message}
            </p>
          )}

          <div className="flex justify-end gap-2">
            {stage.kind === "failed" && stage.unknown ? (
              <Button onClick={onClose}>Close</Button>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  disabled={busy || short || !config}
                  onClick={() => void confirm()}
                  data-ocid="defi.create.confirm"
                >
                  {busy ? "Working…" : "Lock and publish"}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </DialogContent>
  );
}
