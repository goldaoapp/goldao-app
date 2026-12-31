import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  type CreateInput,
  type CreateStep,
  termsProblem,
} from "@/lib/defi-actions";
import {
  type Asset,
  askFromRate,
  createPriceCheck,
  fmtAmount,
  lastTradeRate,
  rateE8Of,
  rateInFavor,
} from "@/lib/defi-format";
import { SEND_FEE, fmtExact, maxSendable, parseTyped } from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Side } from "../../backend";
import { Chip, TokenLogo } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import {
  useDefiConfig,
  useRecentTrades,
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
const RATE_STEPS = [0, 5, 10, 20] as const;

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

/** Amounts worked out on this screen are rounded to these steps: whole GOLDAO and ICP to 2 decimals. */
const STEP: Record<Asset, bigint> = {
  GOLDAO: 100_000_000n,
  ICP: 1_000_000n,
};
const roundTo = (e8s: bigint, asset: Asset): bigint =>
  ((e8s + STEP[asset] / 2n) / STEP[asset]) * STEP[asset];
const floorTo = (e8s: bigint, asset: Asset): bigint =>
  (e8s / STEP[asset]) * STEP[asset];

/** A rate with two decimals, as shown and typed on this screen. */
const rate2 = (n: number): string => n.toFixed(2);

const CARD =
  "flex flex-col gap-2 rounded-2xl border border-[color:var(--term-border)] bg-[var(--term-alt)] px-4 py-3.5";
const FIELD =
  "min-w-0 flex-1 bg-transparent font-mono text-2xl font-semibold text-[color:var(--term-ink)] outline-none disabled:opacity-60";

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
  const { data: trades } = useRecentTrades(true);

  const sellAsset: Asset = side === SELL_GOLDAO ? "GOLDAO" : "ICP";
  const askAsset: Asset = side === SELL_GOLDAO ? "ICP" : "GOLDAO";
  const fee = SEND_FEE[sellAsset];
  const sell = parseTyped(sellText);
  const rateE8 = parseTyped(rateInput);
  const ask =
    mode === "rate"
      ? sell !== null && rateE8 !== null
        ? roundTo(askFromRate(side, sell, rateE8), askAsset) || null
        : null
      : parseTyped(askText);
  // Something is typed that cannot be read as an amount.
  const unreadable = [sellText, mode === "rate" ? rateInput : askText].some(
    (t) => t.trim() !== "" && !/^0*([.,]0*)?$/.test(t.trim()) && !parseTyped(t),
  );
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
      : floorTo(
          maxSendable(maxSendable(have, sellAsset), sellAsset),
          sellAsset,
        );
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
          lastRate: lastTradeRate(trades ?? []),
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
  const pickStep = (percent: number) => {
    if (!spot) return;
    setRateInput(rate2(rateInFavor(side, spot, percent)));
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

  // What the person sees in the two linked fields: the one typed last, and the other worked out.
  const rateShown =
    mode === "rate" ? rateInput : rate > 0n ? rate2(Number(rate) / 1e8) : "";
  const getShown =
    mode === "amount" ? askText : ask !== null ? fmtExact(ask) : "";
  const gain =
    price?.vsSwap !== null &&
    price?.vsSwap !== undefined &&
    ask !== null &&
    swapOut !== null
      ? ask - swapOut
      : null;
  const sellsGoldao = side === SELL_GOLDAO;

  return (
    <DialogContent
      className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto overflow-x-hidden sm:max-w-md"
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
          <fieldset className="m-0 grid grid-cols-2 gap-1 rounded-xl border-0 bg-[var(--term-alt)] p-1">
            <legend className="sr-only">Side</legend>
            {[
              { v: SELL_ICP, label: "Buy GOLDAO", logo: "ICP" as Asset },
              { v: SELL_GOLDAO, label: "Sell GOLDAO", logo: "GOLDAO" as Asset },
            ].map(({ v, label, logo }) => (
              <button
                key={v}
                type="button"
                disabled={busy}
                aria-pressed={side === v}
                onClick={() => pickSide(v)}
                className={cn(
                  "flex h-12 items-center justify-center gap-2 rounded-lg text-[15px] transition-colors disabled:opacity-50",
                  side === v
                    ? "bg-[var(--term-card)] font-semibold text-[color:var(--term-ink)] shadow-sm"
                    : "text-[color:var(--term-ink-mid)] hover:text-[color:var(--term-ink)]",
                )}
              >
                <TokenLogo asset={logo} size={22} />
                {label}
              </button>
            ))}
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <div className={CARD}>
              <div className="flex items-baseline justify-between text-[13px]">
                <label htmlFor="defi-create-sell" className={inkMid}>
                  You sell
                </label>
                <span className={cn("font-mono text-xs", inkMid)}>
                  Balance{" "}
                  {have === undefined ? "-" : fmtAmount(have, sellAsset)} ·{" "}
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
              <div className="flex items-center gap-3">
                <TokenLogo asset={sellAsset} size={32} />
                <input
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
                  className={FIELD}
                />
                <span className={cn("font-mono text-sm", inkMid)}>
                  {sellAsset}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 px-1 py-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className={cn("text-[13px]", inkMid)}>Rate</span>
                <div className="flex h-10 items-center gap-1.5 rounded-lg border border-[color:var(--term-border)] bg-[var(--term-card)] px-3 focus-within:ring-2 focus-within:ring-[color:var(--term-gold)]">
                  <input
                    aria-label="Rate in GOLDAO per ICP"
                    value={rateShown}
                    disabled={busy}
                    onChange={(e) => {
                      setRateInput(e.target.value);
                      setMode("rate");
                      reset();
                    }}
                    inputMode="decimal"
                    placeholder="0"
                    autoComplete="off"
                    className="w-20 bg-transparent font-mono text-base font-semibold text-[color:var(--term-ink)] outline-none"
                  />
                  <span className={cn("font-mono text-xs", inkFaint)}>
                    GOLDAO / ICP
                  </span>
                </div>
                {spot ? (
                  <span className={cn("ml-auto font-mono text-xs", inkFaint)}>
                    ICPSwap {rate2(spot)}
                  </span>
                ) : null}
              </div>
              {spot ? (
                <div className="grid grid-cols-4 gap-1.5">
                  {RATE_STEPS.map((p) => {
                    const on =
                      mode === "rate" &&
                      rateInput === rate2(rateInFavor(side, spot, p));
                    return (
                      <button
                        key={p}
                        type="button"
                        disabled={busy}
                        aria-pressed={on}
                        onClick={() => pickStep(p)}
                        className={cn(
                          "h-10 rounded-lg font-mono text-sm transition-colors disabled:opacity-50",
                          on
                            ? "border-2 border-[color:var(--term-gold)] bg-[var(--term-gold-soft)] font-semibold"
                            : "border border-[color:var(--term-border)] hover:border-[color:var(--term-gold)]",
                        )}
                      >
                        {p === 0 ? "Market" : `+${p}%`}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className={CARD}>
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <label htmlFor="defi-create-get" className={inkMid}>
                  {sellsGoldao ? "You get if it sells" : "You get if it buys"}
                </label>
                {quoteLoading && sell !== null ? (
                  <span className={cn("font-mono text-xs", inkFaint)}>
                    Comparing with ICPSwap…
                  </span>
                ) : gain !== null ? (
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold",
                      gain >= 0n
                        ? "bg-[var(--term-green-bg)] text-[color:var(--term-green)]"
                        : "bg-[var(--term-warn-bg)] text-[color:var(--term-warn)]",
                    )}
                    data-ocid="defi.create.vs"
                  >
                    {gain >= 0n ? "+" : "−"}
                    {fmtAmount(gain >= 0n ? gain : -gain, askAsset)} {askAsset}{" "}
                    vs ICPSwap
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-3">
                <TokenLogo asset={askAsset} size={32} />
                <input
                  id="defi-create-get"
                  value={getShown}
                  disabled={busy}
                  onChange={(e) => {
                    setAskText(e.target.value);
                    setMode("amount");
                    reset();
                  }}
                  inputMode="decimal"
                  placeholder="0.0"
                  autoComplete="off"
                  className={FIELD}
                />
                <span className={cn("font-mono text-sm", inkMid)}>
                  {askAsset}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className={cn("text-[13px]", inkMid)}>Expires</span>
            <div className="flex flex-wrap gap-1.5">
              {expiries.map((e) => (
                <button
                  key={e.seconds}
                  type="button"
                  disabled={busy}
                  aria-pressed={seconds === e.seconds}
                  onClick={() => setSeconds(e.seconds)}
                  className={cn(
                    "h-9 rounded-full px-3 font-mono text-xs transition-colors disabled:opacity-50",
                    seconds === e.seconds
                      ? "border border-[color:var(--term-gold)] bg-[var(--term-gold-soft)] font-semibold"
                      : "border border-[color:var(--term-border)] hover:border-[color:var(--term-gold)]",
                  )}
                >
                  {e.label}
                </button>
              ))}
            </div>
          </div>

          {unreadable && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
              Enter amounts such as 1500 or 2.5, without thousands separators.
            </p>
          )}
          {rate > 0n && (
            <p className={cn("font-mono text-xs", inkMid)}>
              Published rate: 1 ICP = {rate2(Number(rate) / 1e8)} GOLDAO. If it
              is large enough, buyers may take it in parts, at this same rate.
            </p>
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
          {stage.kind === "failed" && (
            <p role="alert" className="text-xs text-[color:var(--term-warn)]">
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
            <Button
              className="h-14 text-base font-semibold text-[#2a1d05]"
              disabled={disabled}
              onClick={() => void confirm()}
              data-ocid="defi.create.confirm"
            >
              Publish offer
            </Button>
          )}
          <p className={cn("-mt-1 text-center font-mono text-xs", inkFaint)}>
            Network fees up to {fmtAmount(fee * 2n, sellAsset)} {sellAsset} ·
            Cancel any time
          </p>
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
