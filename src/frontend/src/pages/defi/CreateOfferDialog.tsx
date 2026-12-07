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
  askFromRate,
  createPriceCheck,
  fmtAmount,
  fmtAmountExact,
  rateE8Of,
  rateInFavor,
  rateText,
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
import type { Side } from "../../backend";
import { Chip } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import {
  useDefiConfig,
  useSwapPrice,
  useSwapQuoteFor,
  useWatchedOffer,
} from "./useDefi";
import { useCreateOffer } from "./useDefiTrade";
import { useWalletBalances } from "./useDefiWallet";

// The side as the backend sends it, compared as text so this file loads without the generated actor.
const SELL_GOLDAO = "sellGoldao" as Side;
const SELL_ICP = "sellIcp" as Side;

const DAY = 86_400;
// Every offer expires. If it does not sell, the escrow goes back to the maker at expiry.
const EXPIRIES = [
  { label: "1 year", seconds: 365 * DAY },
  { label: "90 days", seconds: 90 * DAY },
  { label: "30 days", seconds: 30 * DAY },
  { label: "7 days", seconds: 7 * DAY },
] as const;
const DEFAULT_EXPIRY = 365 * DAY;

/** Shortcuts of the rate, in percent from the market, in the direction that is better for the maker. */
const RATE_STEPS = [0, 2, 5, 10, 20] as const;

/** Pause after typing before ICPSwap is asked for a quote of the amount. */
const QUOTE_DEBOUNCE_MS = 400;
/** How long the publish button waits for that quote before going on without it. */
const QUOTE_WAIT_MS = 5_000;

const STEPS: Record<CreateStep, number> = {
  check: 0,
  approve: 1,
  create: 2,
};
const STEP_LABELS = [
  "Checking the desk",
  "Authorizing the deposit",
  "Publishing the offer",
] as const;
const STEP_MARKS = ["Check", "Authorize", "Publish"] as const;

/** How long the result panel follows a pending offer before pointing to My offers. */
const WATCH_MS = 60_000;

type Stage =
  | { kind: "form" }
  | { kind: "working"; step: number }
  | { kind: "done"; id: bigint; open: boolean }
  | { kind: "failed"; message: string; unknown: boolean };

type Mode = "rate" | "amount";

/** The value a moment after it stops changing. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** Publish an offer: what you sell, your price, the expiry, and exactly what gets locked. */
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

const segment = (on: boolean) =>
  cn(
    "h-10 rounded-md text-sm font-semibold transition-colors disabled:opacity-50",
    on
      ? "bg-primary text-primary-foreground"
      : "text-[color:var(--term-ink-mid)] hover:text-[color:var(--term-ink)]",
  );

const tab = (on: boolean) =>
  cn(
    "rounded px-2.5 py-1 text-xs transition-colors disabled:opacity-50",
    on
      ? "bg-background font-semibold text-[color:var(--term-ink)] shadow-sm"
      : "text-[color:var(--term-ink-mid)] hover:text-[color:var(--term-ink)]",
  );

function Body({ onClose }: { onClose: () => void }) {
  const [side, setSide] = useState<Side>(SELL_ICP);
  const [mode, setMode] = useState<Mode>("rate");
  const [sellText, setSellText] = useState("");
  const [askText, setAskText] = useState("");
  const [rateInput, setRateInput] = useState("");
  const [seconds, setSeconds] = useState<number>(DEFAULT_EXPIRY);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  // The warning the person accepted. A new warning needs a new tick.
  const [acceptedNote, setAcceptedNote] = useState<string | null>(null);
  const create = useCreateOffer();
  const { data: config } = useDefiConfig();
  const { data: balances } = useWalletBalances();
  const { data: spot } = useSwapPrice();

  const sellAsset: Asset = side === SELL_GOLDAO ? "GOLDAO" : "ICP";
  const askAsset: Asset = side === SELL_GOLDAO ? "ICP" : "GOLDAO";
  const fee = SEND_FEE[sellAsset];
  const sell = parseAmount(sellText);
  const rateE8 = parseAmount(rateInput);
  const ask =
    mode === "rate"
      ? sell !== null && rateE8 !== null
        ? askFromRate(side, sell, rateE8) || null
        : null
      : parseAmount(askText);
  const rate = sell !== null && ask !== null ? rateE8Of(side, sell, ask) : 0n;

  // ICPSwap's quote for exactly this amount, asked once typing pauses and waited for at most a while.
  const settledSell = useSettled(sell, QUOTE_DEBOUNCE_MS);
  const { quote: swapOut, loading: quoteFetching } = useSwapQuoteFor(
    sellAsset,
    settledSell,
  );
  const [waitOverFor, setWaitOverFor] = useState<bigint | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setWaitOverFor(settledSell), QUOTE_WAIT_MS);
    return () => clearTimeout(t);
  }, [settledSell]);
  const quoteLoading =
    sell !== settledSell || (quoteFetching && waitOverFor !== settledSell);

  const have = balances?.[sellAsset];
  const maxSell =
    have === undefined
      ? 0n
      : maxSendable(maxSendable(have, sellAsset), sellAsset);
  const busy = stage.kind === "working";
  // Only while the person fills the form: during and after the deposit the balance already moved.
  const editing =
    stage.kind === "form" || (stage.kind === "failed" && !stage.unknown);
  const short =
    editing && have !== undefined && sell !== null && have < sell + 2n * fee;
  const price =
    sell !== null && ask !== null
      ? createPriceCheck({
          side,
          sell,
          ask,
          swapOut,
          loading: quoteLoading,
          spot: spot ?? null,
        })
      : null;
  const understood = price !== null && acceptedNote === price.note;

  const reset = () => {
    setError("");
    setAcceptedNote(null);
  };
  const pickSide = (s: Side) => {
    setSide(s);
    setSellText("");
    setAskText("");
    setRateInput("");
    reset();
  };
  const pickMode = (m: Mode) => {
    if (m === mode) return;
    // The other field takes the value the person sees now, so switching never changes the price.
    if (m === "amount" && ask !== null) setAskText(fmtExact(ask));
    if (m === "rate" && rate > 0n) setRateInput(fmtExact(rate));
    setMode(m);
    reset();
  };
  const pickStep = (percent: number) => {
    if (!spot) return;
    setRateInput(rateText(rateInFavor(side, spot, percent)));
    setMode("rate");
    reset();
  };

  const confirm = async () => {
    if (sell === null || ask === null || !config) {
      setError("Enter the amount and the price, for example 12.5.");
      return;
    }
    const terms: CreateInput = {
      side,
      sellAmount: sell,
      askAmount: ask,
      expiresInSeconds: BigInt(seconds),
    };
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

  const disabled =
    busy ||
    short ||
    !config ||
    quoteLoading ||
    price === null ||
    price.blocked ||
    (price.confirm && !understood);

  const vs = price?.vsSwap ?? null;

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
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[color:var(--term-border-faint)] p-1">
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
                className={segment(side === v)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <label
                htmlFor="defi-create-sell"
                className="text-sm font-semibold"
              >
                You sell
              </label>
              <span className={cn("font-mono text-[11px]", inkMid)}>
                Balance {have === undefined ? "-" : fmtAmount(have, sellAsset)}{" "}
                ·{" "}
                <button
                  type="button"
                  disabled={busy || maxSell <= 0n}
                  className="font-semibold text-[color:var(--term-gold)] hover:underline disabled:opacity-40"
                  onClick={() => {
                    setSellText(fmtExact(maxSell));
                    reset();
                  }}
                >
                  Max
                </button>
              </span>
            </div>
            <div className="relative">
              <Input
                id="defi-create-sell"
                value={sellText}
                disabled={busy}
                onChange={(e) => {
                  setSellText(e.target.value);
                  reset();
                }}
                inputMode="decimal"
                placeholder="0.0"
                autoComplete="off"
                className="h-12 pr-20 font-mono text-lg"
              />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-sm font-semibold">
                {sellAsset}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Price</span>
              <div className="flex gap-0.5 rounded-md bg-[color:var(--term-border-faint)] p-0.5">
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={mode === "rate"}
                  onClick={() => pickMode("rate")}
                  className={tab(mode === "rate")}
                >
                  Set rate
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={mode === "amount"}
                  onClick={() => pickMode("amount")}
                  className={tab(mode === "amount")}
                >
                  Set amount
                </button>
              </div>
            </div>
            {mode === "rate" ? (
              <>
                <div className="relative">
                  <Input
                    aria-label="Rate in GOLDAO per ICP"
                    value={rateInput}
                    disabled={busy}
                    onChange={(e) => {
                      setRateInput(e.target.value);
                      reset();
                    }}
                    inputMode="decimal"
                    placeholder={spot ? rateText(spot) : "0.0"}
                    autoComplete="off"
                    className="h-12 pr-32 font-mono text-lg"
                  />
                  <span
                    className={cn(
                      "pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-xs",
                      inkMid,
                    )}
                  >
                    GOLDAO per ICP
                  </span>
                </div>
                {spot ? (
                  <div className="flex flex-wrap gap-1.5">
                    {RATE_STEPS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        disabled={busy}
                        onClick={() => pickStep(p)}
                        className="rounded-full border border-[color:var(--term-border)] px-3 py-1 font-mono text-xs hover:border-[color:var(--term-gold)] disabled:opacity-50"
                      >
                        {p === 0
                          ? "Market"
                          : `${side === SELL_ICP ? "+" : "−"}${p}%`}
                      </button>
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="relative">
                <Input
                  aria-label={`You ask (${askAsset})`}
                  value={askText}
                  disabled={busy}
                  onChange={(e) => {
                    setAskText(e.target.value);
                    reset();
                  }}
                  inputMode="decimal"
                  placeholder="0.0"
                  autoComplete="off"
                  className="h-12 pr-20 font-mono text-lg"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-sm font-semibold">
                  {askAsset}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
              <span className={inkMid}>
                {mode === "rate"
                  ? `You ask ${ask === null ? "-" : fmtAmount(ask, askAsset)} ${askAsset}`
                  : `Rate ${rate > 0n ? fmtAmount(rate, "GOLDAO") : "-"} GOLDAO per ICP`}
              </span>
              {quoteLoading && sell !== null ? (
                <span className={inkFaint}>Comparing with ICPSwap…</span>
              ) : vs !== null ? (
                <span
                  className={cn(
                    "font-semibold",
                    vs >= 0
                      ? "text-[color:var(--term-green)]"
                      : vs < -5
                        ? "text-[color:var(--term-warn)]"
                        : inkMid,
                  )}
                >
                  {vs >= 0 ? "+" : "−"}
                  {Math.abs(vs).toFixed(1)}% vs swapping it
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">Expires in</span>
            <div className="grid grid-cols-4 gap-1 rounded-lg bg-[color:var(--term-border-faint)] p-1">
              {expiries.map((e) => (
                <button
                  key={e.seconds}
                  type="button"
                  disabled={busy}
                  aria-pressed={seconds === e.seconds}
                  onClick={() => setSeconds(e.seconds)}
                  className={segment(seconds === e.seconds)}
                >
                  {e.label}
                </button>
              ))}
            </div>
          </div>

          {sell !== null && (
            <dl className="flex flex-col gap-2 rounded-xl border border-[color:var(--term-gold)]/40 bg-[var(--term-gold-soft)] p-4">
              <div className="flex items-baseline justify-between gap-3">
                <dt className={cn("text-sm", inkMid)}>You lock</dt>
                <dd className="font-mono text-lg font-semibold">
                  {fmtAmountExact(sell)} {sellAsset}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className={cn("text-sm", inkMid)}>If it sells you get</dt>
                <dd className="font-mono text-lg font-semibold text-[color:var(--term-gold)]">
                  {ask === null
                    ? "-"
                    : `${fmtAmount(ask, askAsset)} ${askAsset}`}
                </dd>
              </div>
              <p className={cn("font-mono text-[11px]", inkMid)}>
                Fees now up to {fmtAmount(fee * 2n, sellAsset)} {sellAsset} ·
                Cancel any time, you get back{" "}
                {fmtAmount(afterReleaseFee(sell, fee), sellAsset)} {sellAsset}
              </p>
            </dl>
          )}

          {short && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              Not enough {sellAsset}. You need the amount plus the network fees.
            </p>
          )}
          {price?.blocked && (
            <p
              role="alert"
              className="rounded-lg bg-[var(--term-warn-bg)] p-3 text-xs font-medium text-[color:var(--term-warn)]"
              data-ocid="defi.create.blocked"
            >
              {price.note}
            </p>
          )}
          {price?.confirm && (
            <label className="flex items-start gap-2 rounded-lg bg-[var(--term-warn-bg)] p-3 text-xs text-[color:var(--term-warn)]">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={understood}
                disabled={busy}
                onChange={(e) =>
                  setAcceptedNote(e.target.checked ? price.note : null)
                }
                data-ocid="defi.create.understood"
              />
              <span>
                {price.note} I checked the price and want to publish it.
              </span>
            </label>
          )}
          {!config && (
            <p className={cn("text-xs", inkMid)}>
              Reading the desk settings. The button turns on when they arrive.
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              {error}
            </p>
          )}
          {busy && (
            <TradeProgress
              steps={STEP_LABELS}
              marks={STEP_MARKS}
              current={stage.step}
            />
          )}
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
                  disabled={disabled}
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
      <Button onClick={onClose}>Close</Button>
    </div>
  );
}
