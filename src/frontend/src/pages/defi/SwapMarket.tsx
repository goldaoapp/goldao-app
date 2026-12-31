import { Button } from "@/components/ui/button";
import {
  type Asset,
  afterTakerFees,
  fmtAmount,
  fmtAmountExact,
  fmtRate,
  gainVsSwap,
  goldaoIcp,
  isTradable,
  lastTradeRate,
  rateOf,
  takerLegs,
} from "@/lib/defi-format";
import {
  halfPart,
  partProblem,
  partReceives,
  partView,
  remainingOf,
  restView,
  smallestPart,
} from "@/lib/defi-parts";
import { SEND_FEE, fmtExact, parseTyped } from "@/lib/defi-wallet";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ArrowUpDown } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type OfferView, Side } from "../../backend";
import { DeltaChip, TOKEN_TEXT, TokenLogo } from "./DefiBits";
import OfferBook from "./OfferBook";
import { deltaOf, fmtBookIcp } from "./OfferList";
import {
  useDefiConfig,
  useNow,
  useOpenOffers,
  useRecentTrades,
  useRefreshLaterPages,
  useSwapPrice,
  useSwapQuoteFor,
  useSwapQuotes,
} from "./useDefi";
import { useWalletBalances } from "./useDefiWallet";

/** Offers listed beside the swap, and how many more each "Show more" adds. */
const LIST_PACK = 6;

/** Pause after typing before ICPSwap is asked for a quote of the new amount. */
const TYPING_MS = 2_000;

/** The value a moment after it stops changing. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** The offer chosen and the amount typed for it. No amount means all that is left. */
type Choice = { id: bigint; text: string | null };

const CARD =
  "flex flex-col gap-2 rounded-2xl border border-[color:var(--term-border-faint)] bg-[var(--term-alt)] px-4 py-3.5 sm:px-5";
const CHIP =
  "h-9 rounded-full border border-[color:var(--term-border)] bg-[var(--term-card)] px-4 text-sm font-medium transition-colors hover:border-[color:var(--term-gold)]";

/**
 * The market: buy or sell GOLDAO against one offer, all of it or a part, with the other offers
 * beside. The full order book opens below.
 */
export default function SwapMarket({
  me,
  closed,
  isAuthenticated,
  login,
  mineAction,
  onTake,
}: {
  me: string | null;
  /** The desk takes no purchase now. */
  closed: boolean;
  isAuthenticated: boolean;
  login: () => void;
  mineAction: (offer: OfferView) => ReactNode;
  onTake: (offer: OfferView, amount: bigint) => void;
}) {
  const [side, setSide] = useState<Side>(Side.sellGoldao);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [more, setMore] = useState(0);
  const [book, setBook] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const buys = side === Side.sellGoldao;

  const read = useOpenOffers(side);
  const { isError, isStale } = read;
  // Right after a change of side the offers read for the other side can still be there.
  const offers = read.offers.filter((o) => o.side === side);
  const isLoading =
    read.isLoading || (offers.length === 0 && read.offers.length > 0);
  const refreshLaterPages = useRefreshLaterPages();
  const quotes = useSwapQuotes(offers.map(restView));
  const nowMs = useNow();
  const { data: config } = useDefiConfig();
  const { data: balances } = useWalletBalances();
  const { data: swapRate } = useSwapPrice();
  const { data: trades } = useRecentTrades(true);
  const feeBps = config?.swapFeeBps;

  const rows = offers
    .map((o, i) => ({
      o,
      left: restView(o),
      swapOut: quotes[i] ?? null,
      mine: me !== null && o.maker.toText() === me,
    }))
    .sort((a, b) =>
      buys ? rateOf(b.o) - rateOf(a.o) : rateOf(a.o) - rateOf(b.o),
    );
  const open = rows.filter((r) => !r.mine && isTradable(r.o, nowMs));
  // The offer shown stays until the person picks another one. It is never replaced on its own.
  const chosen = open.find((r) => r.o.id === choice?.id);
  const own = rows.some((r) => r.mine && r.o.id === choice?.id);
  const offer = (choice && !own ? chosen : open[0])?.o;
  const text = chosen ? (choice?.text ?? null) : null;
  const gone =
    choice !== null && !own && !chosen && !isLoading && !read.isLoadingRest;
  const pin = choice === null || own ? open[0]?.o.id : undefined;
  useEffect(() => {
    if (pin !== undefined) setChoice({ id: pin, text: null });
  }, [pin]);
  // An offer that left its place may have moved to a later page, which is read less often.
  useEffect(() => {
    if (gone) refreshLaterPages(side);
  }, [gone, side, refreshLaterPages]);

  const amount = !offer
    ? null
    : text === null
      ? remainingOf(offer)
      : parseTyped(text);
  const problem = !offer
    ? null
    : amount === null
      ? "Enter an amount such as 1500 or 2.5, without thousands separators."
      : partProblem(offer, amount);
  const valid = offer && amount !== null && problem === null;
  const part = valid ? partView(offer, amount) : null;
  const payAsset: Asset = buys ? "ICP" : "GOLDAO";
  const getAsset: Asset = buys ? "GOLDAO" : "ICP";
  const pay = part ? takerLegs(part).pay.amount : 0n;
  const net = valid ? partReceives(offer, amount, feeBps ?? 0n) : 0n;
  const spend = part ? pay + 2n * SEND_FEE[payAsset] : 0n;

  // The first quote is asked at once; only a change of amount waits.
  const settledPay =
    useSettled(part ? pay : null, TYPING_MS) ?? (part ? pay : null);
  const quote = useSwapQuoteFor(payAsset, settledPay);
  const comparing = part !== null && (settledPay !== pay || quote.loading);
  const gain =
    !part || comparing
      ? null
      : gainVsSwap(afterTakerFees(net, pay, SEND_FEE[payAsset]), quote.quote);

  const have = balances?.[payAsset];
  const short =
    part !== null && have !== undefined && have < pay + SEND_FEE[payAsset];

  const pick = (o: OfferView) => {
    setSide(o.side);
    setChoice({ id: o.id, text: null });
  };
  const type = (value: string) => {
    if (offer) setChoice({ id: offer.id, text: value });
  };
  const flip = () => {
    setSide(buys ? Side.sellIcp : Side.sellGoldao);
    setChoice(null);
    setMore(0);
  };

  const limit = LIST_PACK + more;
  const shown = rows.slice(0, limit);
  const lastRate = lastTradeRate(trades ?? []);
  const share =
    offer && amount !== null && problem === null
      ? Number((amount * 100n) / remainingOf(offer))
      : 0;

  return (
    <div className="flex flex-col gap-4" ref={top}>
      {isStale && (
        <output className="rounded-lg bg-[var(--term-warn-bg)] p-3 text-[13px] text-[color:var(--term-warn)]">
          Connection lost. These are the last offers read; they refresh
          automatically.
        </output>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_370px]">
        <div className={cn(panel, "flex flex-col gap-3 p-4 sm:p-6")}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-2xl font-bold text-[color:var(--term-ink)]">
              {buys ? "Buy GOLDAO" : "Sell GOLDAO"}
            </h2>
            {offer && (
              <span className={cn("font-mono text-xs", inkMid)}>
                Offer #{offer.id.toString()} · rate {fmtRate(rateOf(offer))}
              </span>
            )}
          </div>

          <div className={CARD}>
            <div className={cn("flex justify-between gap-2 text-sm", inkMid)}>
              <span>You pay (fees included)</span>
              {have !== undefined && (
                <span className="font-mono">
                  Balance {fmtAmount(have, payAsset)} {payAsset}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 break-all font-mono text-2xl font-semibold sm:text-4xl">
                {part ? fmtAmountExact(spend) : "0"}
              </span>
              <AssetPill asset={payAsset} />
            </div>
          </div>

          <div className="relative -my-5 flex justify-center">
            <button
              type="button"
              aria-label="Swap direction"
              onClick={flip}
              data-ocid="defi.swap.flip"
              className="flex size-11 items-center justify-center rounded-xl border border-[color:var(--term-border)] bg-[var(--term-card)]"
            >
              <ArrowUpDown className="size-5" aria-hidden="true" />
            </button>
          </div>

          <div className={CARD}>
            <span className={cn("text-sm", inkMid)}>You receive</span>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span
                className={cn(
                  "min-w-0 break-all font-mono text-2xl font-semibold sm:text-4xl",
                  TOKEN_TEXT[getAsset],
                )}
                data-ocid="defi.swap.receive"
              >
                {valid ? fmtAmount(net, getAsset) : "0"}
              </span>
              <AssetPill asset={getAsset} />
            </div>
            {offer && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-2">
                    {(
                      [
                        ["Min", smallestPart(offer)],
                        ["Half", halfPart(offer)],
                        ["Max", remainingOf(offer)],
                      ] as const
                    ).map(([label, value]) => (
                      <button
                        key={label}
                        type="button"
                        className={CHIP}
                        onClick={() => type(fmtExact(value))}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label
                    className={cn(
                      "flex flex-wrap items-center gap-1.5 font-mono text-xs",
                      inkMid,
                    )}
                  >
                    Taking
                    <input
                      aria-label={`Amount of ${getAsset} taken from the offer`}
                      value={text ?? fmtExact(remainingOf(offer))}
                      onChange={(e) => type(e.target.value)}
                      inputMode="decimal"
                      autoComplete="off"
                      className="h-10 w-32 rounded-lg border border-[color:var(--term-border)] bg-[var(--term-card)] px-2 text-right text-base font-semibold text-[color:var(--term-ink)] outline-none focus:ring-2 focus:ring-[color:var(--term-gold)]"
                    />
                    of {fmtExact(remainingOf(offer))} {getAsset} · min{" "}
                    {fmtExact(smallestPart(offer))}
                  </label>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--term-border-faint)]">
                  <div
                    className="h-2 bg-[var(--term-gold)]"
                    style={{ width: `${share}%` }}
                  />
                </div>
              </>
            )}
          </div>

          {gone && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--term-warn-bg)] p-3 text-sm text-[color:var(--term-warn)]"
            >
              <span>
                Offer #{choice.id.toString()} is not available right now.
              </span>
              {open.length > 0 && (
                <button
                  type="button"
                  className={CHIP}
                  onClick={() => setChoice(null)}
                >
                  Show the best offer
                </button>
              )}
            </div>
          )}
          {problem && (
            <p role="alert" className="text-sm text-[color:var(--term-warn)]">
              {problem}
            </p>
          )}
          {short && (
            <p role="alert" className="text-sm text-[color:var(--term-warn)]">
              Not enough {payAsset}. You have {fmtAmount(have ?? 0n, payAsset)}{" "}
              {payAsset}.
            </p>
          )}

          {part && (
            <div
              className={cn(
                "rounded-xl px-4 py-2.5 text-center font-mono text-sm font-semibold",
                gain === null
                  ? "bg-[var(--term-alt)] text-[color:var(--term-ink-mid)]"
                  : gain >= 0n
                    ? "bg-[var(--term-green-bg)] text-[color:var(--term-green)]"
                    : "bg-[var(--term-warn-bg)] text-[color:var(--term-warn)]",
              )}
              data-ocid="defi.swap.vs"
            >
              {comparing
                ? "Comparing with ICPSwap…"
                : gain === null
                  ? "No ICPSwap price"
                  : `${gain >= 0n ? "+" : "−"}${fmtAmount(gain >= 0n ? gain : -gain, getAsset)} ${getAsset} ${gain >= 0n ? "more" : "less"} than ICPSwap`}
            </div>
          )}

          {valid && (
            <dl className="flex flex-col gap-1.5 px-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className={inkMid}>Left in this offer after you</dt>
                <dd className="font-mono">
                  {fmtAmount(remainingOf(offer) - amount, getAsset)} {getAsset}
                </dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-[color:var(--term-border-faint)] pt-2">
                <dt className={inkMid}>Price</dt>
                <dd className="font-mono">
                  1 ICP = {fmtRate(rateOf(offer))} GOLDAO
                </dd>
              </div>
            </dl>
          )}
          <p className={cn("px-1 text-[13px]", inkFaint)}>
            One offer per swap. If you want more, take the next one after this.
          </p>

          <Button
            className="mt-auto h-14 text-base font-semibold text-[#2a1d05]"
            disabled={
              isAuthenticated &&
              (closed || !valid || short || feeBps === undefined)
            }
            onClick={() => {
              if (!isAuthenticated) login();
              else if (valid) onTake(offer, amount);
            }}
            data-ocid="defi.swap.confirm"
          >
            {!isAuthenticated
              ? "Sign in"
              : !valid
                ? buys
                  ? "Buy GOLDAO"
                  : "Sell GOLDAO"
                : buys
                  ? `Buy ${fmtAmount(net, "GOLDAO")} GOLDAO`
                  : `Sell ${fmtAmount(pay, "GOLDAO")} GOLDAO`}
          </Button>
        </div>

        <div className={cn(panel, "flex min-w-0 flex-col gap-2 p-3 sm:p-4")}>
          <div className="flex items-baseline justify-between">
            <h3 className="font-display text-base font-semibold text-[color:var(--term-ink)]">
              Available offers
            </h3>
            <span className={cn("text-xs", inkFaint)}>Best rate first</span>
          </div>
          <div
            className={cn(
              "grid grid-cols-[3rem_minmax(0,1fr)_5rem_3.75rem] gap-1 sm:gap-2 px-2.5 font-mono text-[11px]",
              inkFaint,
            )}
            aria-hidden="true"
          >
            <span>Rate</span>
            <span className="text-right">GOLDAO left</span>
            <span className="text-right">ICP</span>
            <span className="text-right">ICPSwap</span>
          </div>
          {isLoading ? (
            <p className={cn("py-6 text-center text-xs", inkFaint)}>
              Loading offers…
            </p>
          ) : isError ? (
            <p className="py-6 text-center text-xs text-[color:var(--term-warn)]">
              Could not load the offers. They refresh automatically.
            </p>
          ) : rows.length === 0 ? (
            <p className={cn("py-6 text-center text-xs", inkFaint)}>
              {buys
                ? "No GOLDAO for sale right now"
                : "Nobody is buying GOLDAO right now"}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {shown.map((r) => {
                const { goldao, icp } = goldaoIcp(r.left);
                const on = r.o.id === offer?.id;
                return (
                  <li key={r.o.id.toString()}>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={`Offer ${r.o.id.toString()}: rate ${fmtRate(rateOf(r.o))}, ${fmtAmount(goldao, "GOLDAO")} GOLDAO for ${fmtBookIcp(icp)} ICP${r.mine ? ", yours" : ""}`}
                      disabled={r.mine || !isTradable(r.o, nowMs)}
                      onClick={() => pick(r.o)}
                      className={cn(
                        "grid min-h-11 w-full grid-cols-[3rem_minmax(0,1fr)_5rem_3.75rem] items-center gap-1 sm:gap-2 rounded-lg border px-2.5 py-2 text-left font-mono text-xs sm:text-sm",
                        on
                          ? "border-[color:var(--term-gold)] bg-[var(--term-gold-soft)]"
                          : "border-transparent hover:bg-[var(--term-alt)]",
                      )}
                    >
                      <span
                        className={cn(
                          "font-semibold",
                          buys
                            ? "text-destructive"
                            : "text-[color:var(--term-green)]",
                        )}
                      >
                        {fmtRate(rateOf(r.o))}
                      </span>
                      <span className={cn("text-right", TOKEN_TEXT.GOLDAO)}>
                        {fmtAmount(goldao, "GOLDAO")}
                      </span>
                      <span className={cn("text-right", TOKEN_TEXT.ICP)}>
                        {fmtBookIcp(icp)}
                      </span>
                      <span className="text-right">
                        {r.mine ? (
                          <span className="text-[11px] text-[color:var(--term-gold)]">
                            you
                          </span>
                        ) : (
                          <DeltaChip
                            compact
                            delta={deltaOf(r.left, r.swapOut, feeBps ?? 0n)}
                            swapOut={r.swapOut}
                            asset={getAsset}
                          />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {rows.length > limit && (
            <button
              type="button"
              onClick={() => setMore((m) => m + LIST_PACK)}
              className="h-10 text-sm text-[color:var(--term-gold)] hover:underline"
            >
              Show more ({shown.length} of {rows.length})
            </button>
          )}
          <div className="mt-auto flex flex-col gap-1.5 rounded-lg bg-[var(--term-alt)] p-3 text-[13px]">
            <div className="flex justify-between">
              <span className={inkMid}>Last trade</span>
              <b className="font-mono font-semibold">
                {lastRate === null ? "-" : fmtRate(lastRate)}
              </b>
            </div>
            <div className="flex justify-between">
              <span className={inkMid}>ICPSwap</span>
              <b className="font-mono font-semibold">
                {swapRate ? fmtRate(swapRate) : "-"}
              </b>
            </div>
            <button
              type="button"
              aria-expanded={book}
              onClick={() => setBook((b) => !b)}
              data-ocid="defi.swap.book"
              className="self-start py-1 text-[color:var(--term-gold)] hover:underline"
            >
              {book ? "Hide the order book" : "Full order book"}
            </button>
          </div>
        </div>
      </div>

      {book && (
        <OfferBook
          me={me}
          action={(o) =>
            o.maker.toText() === me ? (
              mineAction(o)
            ) : (
              <Button
                className="h-9 min-w-16"
                disabled={closed}
                onClick={() => {
                  pick(o);
                  top.current?.scrollIntoView?.({ behavior: "smooth" });
                }}
                data-ocid="defi.offer.take"
              >
                {o.side === Side.sellGoldao ? "Buy" : "Sell"}
              </Button>
            )
          }
        />
      )}
    </div>
  );
}

function AssetPill({ asset }: { asset: Asset }) {
  return (
    <span className="flex shrink-0 items-center gap-2 rounded-full bg-[var(--term-card)] px-3.5 py-1.5 text-base font-semibold">
      <TokenLogo asset={asset} size={24} />
      {asset}
    </span>
  );
}
