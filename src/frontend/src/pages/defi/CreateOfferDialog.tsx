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
  fmtRate,
  isUnbounded,
  rateOf,
} from "@/lib/defi-format";
import {
  SEND_FEE,
  fmtExact,
  maxSendable,
  parseAmount,
} from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { DefiConfig, Side } from "../../backend";
import { Chip, TokenAmount } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { useDefiConfig, useSwapPrice, useWatchedOffer } from "./useDefi";
import { useCreateOffer } from "./useDefiTrade";
import { useWalletBalances } from "./useDefiWallet";

// The side as the backend sends it, compared as text so this file loads without the generated actor.
const SELL_GOLDAO = "sellGoldao" as Side;
const SELL_ICP = "sellIcp" as Side;

const DAY = 86_400;
// Every offer expires. If it does not sell, the escrow goes back to the maker at expiry.
const EXPIRIES = [
  { label: "7 days", seconds: 7 * DAY },
  { label: "30 days", seconds: 30 * DAY },
  { label: "90 days", seconds: 90 * DAY },
  { label: "1 year", seconds: 365 * DAY },
] as const;
const DEFAULT_EXPIRY = 365 * DAY;

/** The limits of one asset as text. Without a maximum only the minimum is shown. */
function rangeText(config: DefiConfig, asset: Asset): string {
  const min = asset === "GOLDAO" ? config.goldaoMin : config.icpMin;
  const max = asset === "GOLDAO" ? config.goldaoMax : config.icpMax;
  return isUnbounded(max)
    ? `min ${fmtAmount(min, asset)} ${asset}`
    : `${fmtAmount(min, asset)} - ${fmtAmount(max, asset)} ${asset}`;
}

// The second check is shown as part of the authorization: to the person it is one step.
const STEPS: Record<CreateStep, number> = {
  check: 0,
  approve: 1,
  recheck: 1,
  create: 2,
};
const STEP_LABELS = [
  "Checking the desk",
  "Authorizing the deposit",
  "Publishing the offer",
] as const;

/** How long the result panel follows a pending offer before pointing to My offers. */
const WATCH_MS = 60_000;

type Stage =
  | { kind: "form" }
  | { kind: "working"; step: number }
  | { kind: "done"; id: bigint; open: boolean }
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
  const [side, setSide] = useState<Side>(SELL_ICP);
  const [sellText, setSellText] = useState("");
  const [askText, setAskText] = useState("");
  const [seconds, setSeconds] = useState<number>(DEFAULT_EXPIRY);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const create = useCreateOffer();
  const { data: config } = useDefiConfig();
  const { data: balances } = useWalletBalances();
  const { data: swapRate } = useSwapPrice();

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
  // Only while the person fills the form: during and after the deposit the balance already moved.
  const editing =
    stage.kind === "form" || (stage.kind === "failed" && !stage.unknown);
  const short =
    editing && have !== undefined && sell !== null && have < lock + fee;
  const rate =
    sell !== null && ask !== null
      ? rateOf({ side, sellAmount: sell, askAmount: ask })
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
        ? { kind: "done", id: result.id, open: result.open }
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
        <Published id={stage.id} openAtStart={stage.open} onClose={onClose} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="inline-flex w-fit rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
            {[
              { v: SELL_ICP, label: "Buy GOLDAO" },
              { v: SELL_GOLDAO, label: "Sell GOLDAO" },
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
                  setSellText(fmtExact(maxSell));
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
            <span>Your rate: {rate ? fmtRate(rate) : "-"} GOLDAO per ICP</span>
            {swapRate ? (
              <span>ICPSwap rate now: {fmtRate(swapRate)} GOLDAO per ICP</span>
            ) : null}
            {config && (
              <span>
                {rangeText(config, sellAsset)} sold,{" "}
                {rangeText(config, askAsset)} asked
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
                  <TokenAmount asset={sellAsset} amount={sell} exact />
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

          {rate !== null && swapRate && Math.abs(rate / swapRate - 1) > 0.2 && (
            <p className="text-xs text-[color:var(--term-warn)]">
              Your rate differs{" "}
              {Math.round(Math.abs(rate / swapRate - 1) * 100)}% from the
              ICPSwap rate. Check the amounts before you publish.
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
          {!config && (
            <p className={cn("text-xs", inkMid)}>
              Reading the desk settings. The button turns on when they arrive.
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

/** The end of a new offer, followed live until the deposit is confirmed and the offer is open. */
function Published({
  id,
  openAtStart,
  onClose,
}: {
  id: bigint;
  openAtStart: boolean;
  onClose: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), WATCH_MS);
    return () => clearTimeout(t);
  }, []);
  const { data: live } = useWatchedOffer(id, !openAtStart && !slow);
  const open = openAtStart || live?.__kind__ === "Open";
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-2 text-sm" aria-live="polite">
        {open ? (
          <Chip tone="good">
            <Check className="size-3" aria-hidden="true" /> Open
          </Chip>
        ) : (
          <Chip tone="warn">
            {!slow && (
              <LoaderCircle
                className="size-3 animate-spin"
                aria-hidden="true"
              />
            )}{" "}
            Pending
          </Chip>
        )}
        <span>
          {open
            ? `Offer #${id.toString()} is live.`
            : `Offer #${id.toString()} is waiting for the deposit to be confirmed. It goes live by itself; you can follow it in My offers.`}
        </span>
      </p>
      <p className={cn("text-xs", inkMid)}>
        You can cancel it any time from My offers. When it sells, the payment
        goes straight to your wallet.
      </p>
      <Button onClick={onClose}>Close</Button>
    </div>
  );
}
