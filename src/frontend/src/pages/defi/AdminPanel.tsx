import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { shortPrincipal } from "@/lib/common-format";
import { type BlockCheck, checkAskBlock } from "@/lib/defi-blocks";
import {
  fmtAmount,
  fmtAmountExact,
  fmtDateNs,
  statusInfo,
  takerLegs,
} from "@/lib/defi-format";
import { remainingOf } from "@/lib/defi-parts";
import {
  eyebrow,
  gold,
  inkFaint,
  inkMid,
  panel,
  panelHeader,
} from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { useState } from "react";
import type { AdminView__1, OfferView } from "../../backend";
import { StatusChip, TokenAmount } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { useAdminActions, useAdminView } from "./useDefiAdmin";

/** Everything an admin needs for the desk. The backend refuses every call from anyone else. */
export default function AdminPanel() {
  const { isAdmin } = useAuth();
  const view = useAdminView(isAdmin);
  if (!isAdmin) return null;
  if (view.isLoading) return <Note>Loading the admin view…</Note>;
  // A failed refresh keeps the panel, with what was typed in it, on the last view read.
  if (!view.data) {
    return (
      <Note warn>
        {view.error instanceof Error
          ? view.error.message
          : "Could not load the admin view."}
      </Note>
    );
  }
  return <Body view={view.data} />;
}

function Body({ view }: { view: AdminView__1 }) {
  const actions = useAdminActions();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<null | "pause" | "resume">(null);

  const run = async (job: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setMessage("");
    try {
      await job();
      setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The call failed.");
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };

  const paused = String(view.pause) !== "none";
  const events = [...view.events].reverse();

  return (
    <div className="flex flex-col gap-4">
      <div className={panel}>
        <div className={panelHeader}>
          <span className={cn(eyebrow, gold)}>Desk</span>
        </div>
        <div className="flex flex-col gap-3 p-4 text-sm">
          <p className="font-mono text-xs">
            State: {paused ? `Paused (${String(view.pause)})` : "Running"} ·
            Ledgers: {view.ledgersChecked ? "verified" : "not verified"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setAsking(paused ? "resume" : "pause")}
              data-ocid="defi.admin.pause"
            >
              {paused ? "Resume the desk" : "Pause the desk"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(actions.verifyLedgers, "Both ledgers match.")
              }
              data-ocid="defi.admin.verify"
            >
              Verify ledgers
            </Button>
          </div>
          {message && (
            <output className={cn("block text-xs", inkMid)}>{message}</output>
          )}
        </div>
      </div>

      <ReturnOffer busy={busy} run={run} actions={actions} />
      <SendSwapFee busy={busy} run={run} actions={actions} />

      <OfferGroup
        title="Needs review"
        empty="Nothing to review."
        offers={view.needsReview}
        review
        busy={busy}
        run={run}
        actions={actions}
      />
      <OfferGroup
        title="Pending transfers"
        empty="Nothing is waiting."
        offers={view.pending}
        busy={busy}
        run={run}
        actions={actions}
      />

      <div className={panel}>
        <div className={panelHeader}>
          <span className={cn(eyebrow, gold)}>Events</span>
        </div>
        {events.length === 0 ? (
          <p className={cn("p-4 text-xs", inkFaint)}>No events yet.</p>
        ) : (
          <ul className="divide-y divide-[color:var(--term-border-faint)] font-mono text-xs">
            {events.map((e) => (
              <li
                key={`${e.at}-${e.offerId}-${e.code}`}
                className="flex flex-wrap gap-x-3 gap-y-0.5 px-4 py-2"
              >
                <span className={inkFaint}>{fmtDateNs(e.at)}</span>
                <span
                  className={
                    String(e.level) === "critical"
                      ? "text-[color:var(--term-warn)]"
                      : String(e.level) === "warning"
                        ? "text-[color:var(--term-gold)]"
                        : inkMid
                  }
                >
                  {String(e.level)}
                </span>
                <span>{e.code}</span>
                {e.offerId > 0n && <span>#{e.offerId.toString()}</span>}
                <span className={inkMid}>{e.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {asking && (
        <ConfirmDialog
          title={asking === "pause" ? "Pause the desk?" : "Resume the desk?"}
          detail={
            asking === "pause"
              ? "No new offers or accepts until it is resumed. Cancelling and settling keep working."
              : "New offers and accepts work again."
          }
          busy={busy}
          progress={
            <TradeProgress
              steps={[
                asking === "pause" ? "Pausing the desk" : "Resuming the desk",
              ]}
              current={0}
            />
          }
          onCancel={() => !busy && setAsking(null)}
          onConfirm={() =>
            void run(
              () => actions.setPaused(asking === "pause"),
              asking === "pause"
                ? "The desk is paused."
                : "The desk is running.",
            )
          }
        />
      )}
    </div>
  );
}

type Run = (job: () => Promise<unknown>, done: string) => Promise<void>;

/** Sends a swap fee still held in the escrow of a completed trade to the fixed treasury. */
function SendSwapFee({
  busy,
  run,
  actions,
}: {
  busy: boolean;
  run: Run;
  actions: ReturnType<typeof useAdminActions>;
}) {
  const [id, setId] = useState("");
  const valid = /^\d{1,12}$/.test(id);
  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold)}>Send a pending swap fee</span>
      </div>
      <div className="flex flex-col gap-2 p-4 text-xs">
        <p className={inkFaint}>
          For a completed or cancelled offer whose swap fee is still in the
          escrow (event swap_fee_pending or bad_fee). It can only go to the
          treasury.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={id}
            onChange={(e) => setId(e.target.value.trim())}
            placeholder="Offer number"
            inputMode="numeric"
            aria-label="Number of the trade with a pending swap fee"
            className="h-8 w-40 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !valid}
            onClick={() =>
              void run(async () => {
                await actions.sendSwapFee(BigInt(id));
                setId("");
              }, "The swap fee was sent to the treasury.")
            }
            data-ocid="defi.admin.swapfee"
          >
            Send to treasury
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Returns an open offer to its maker. The desk always sends the escrow to the stored maker. */
function ReturnOffer({
  busy,
  run,
  actions,
}: {
  busy: boolean;
  run: Run;
  actions: ReturnType<typeof useAdminActions>;
}) {
  const [id, setId] = useState("");
  const [confirming, setConfirming] = useState(false);
  const valid = /^\d{1,12}$/.test(id);
  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold)}>Return an open offer</span>
      </div>
      <div className="flex flex-col gap-2 p-4 text-xs">
        <p className={inkFaint}>
          What is left of the offer goes back to its maker, minus the ledger
          fee. Only open offers can be returned.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={id}
            onChange={(e) => setId(e.target.value.trim())}
            placeholder="Offer number"
            inputMode="numeric"
            aria-label="Number of the offer to return"
            className="h-8 w-40 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !valid}
            onClick={() => setConfirming(true)}
            data-ocid="defi.admin.refund"
          >
            Return to maker
          </Button>
        </div>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Return offer #${id}?`}
          detail="The offer closes and its escrow goes back to the maker. This cannot be undone."
          busy={busy}
          progress={
            <TradeProgress
              steps={["Returning the escrow to the maker"]}
              current={0}
            />
          }
          onCancel={() => !busy && setConfirming(false)}
          onConfirm={() => {
            void run(async () => {
              await actions.refund(BigInt(id));
              setId("");
            }, "The offer was returned to its maker.").finally(() =>
              setConfirming(false),
            );
          }}
        />
      )}
    </div>
  );
}

function OfferGroup({
  title,
  empty,
  offers,
  review,
  busy,
  run,
  actions,
}: {
  title: string;
  empty: string;
  offers: OfferView[];
  review?: boolean;
  busy: boolean;
  run: Run;
  actions: ReturnType<typeof useAdminActions>;
}) {
  return (
    <div className={panel}>
      <div className={panelHeader}>
        <span className={cn(eyebrow, gold)}>{title}</span>
      </div>
      {offers.length === 0 ? (
        <p className={cn("p-4 text-xs", inkFaint)}>{empty}</p>
      ) : (
        <ul className="divide-y divide-[color:var(--term-border-faint)]">
          {offers.map((o) => (
            <AdminOffer
              key={o.id.toString()}
              offer={o}
              review={review}
              busy={busy}
              run={run}
              actions={actions}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AdminOffer({
  offer,
  review,
  busy,
  run,
  actions,
}: {
  offer: OfferView;
  review?: boolean;
  busy: boolean;
  run: Run;
  actions: ReturnType<typeof useAdminActions>;
}) {
  const [block, setBlock] = useState("");
  const [confirming, setConfirming] = useState(false);
  // The ledger check of the typed block. Resolving with a block needs a passed check of that block.
  const [check, setCheck] = useState<{
    block: string;
    ok: boolean;
    checks: BlockCheck[];
  } | null>(null);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");
  const { get: sold, pay: asked } = takerLegs(offer);
  const info = statusInfo(offer.status);
  // Only an unanswered payment from the taker needs the block of that payment from the ledger.
  const needsBlock =
    offer.status.__kind__ === "NeedsReview" &&
    String(offer.status.NeedsReview) === "ask";
  const blockValid = block === "" || /^\d{1,15}$/.test(block);
  // The desk checks the block on the ledger itself. A check here is a preview: a block it found
  // wrong keeps Resolve off.
  const blockRefused = check !== null && check.block === block && !check.ok;
  const runCheck = async () => {
    setChecking(true);
    try {
      const r = await checkAskBlock(offer, BigInt(block));
      setCheck({ block, ...r });
    } catch (e) {
      setCheck({
        block,
        ok: false,
        checks: [
          {
            label: "Ledger",
            expected: "an answer",
            found: e instanceof Error ? e.message.slice(0, 120) : "no answer",
            ok: false,
          },
        ],
      });
    } finally {
      setChecking(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
        <span>#{offer.id.toString()}</span>
        <StatusChip status={offer.status} />
        {offer.status.__kind__ === "NeedsReview" && (
          <span className={inkMid}>
            step: {String(offer.status.NeedsReview)}
          </span>
        )}
        <TokenAmount asset={sold.asset} amount={sold.amount} />
        <span className={inkFaint}>for</span>
        <TokenAmount asset={asked.asset} amount={asked.amount} />
        {offer.filled > 0n && (
          <span className={inkFaint}>
            sold {fmtAmount(offer.filled, sold.asset)}
          </span>
        )}
        {offer.part && (
          <span className={inkMid}>
            part {offer.part.n.toString()}: {fmtAmountExact(offer.part.sell)}{" "}
            {sold.asset} for {fmtAmountExact(offer.part.ask)} {asked.asset}
          </span>
        )}
        <span className={inkFaint}>
          maker {shortPrincipal(offer.maker.toText())}
          {offer.taker
            ? ` · taker ${shortPrincipal(offer.taker.toText())}`
            : ""}
        </span>
      </div>
      <p className={inkFaint}>{info.help}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const b = await actions.escrowBalance(offer.id);
              const expected = remainingOf(offer) + offer.swapHeld;
              setNote(
                `Escrow holds ${fmtAmountExact(b)} ${sold.asset}. Expected with no transfer out: ${fmtAmountExact(expected)} ${sold.asset}.`,
              );
            }, "")
          }
        >
          Check escrow
        </Button>
        {!review && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(() => actions.advance(offer.id), "Pushed forward.")
            }
          >
            Push forward
          </Button>
        )}
        {review && (
          <>
            {needsBlock && (
              <Input
                value={block}
                onChange={(e) => setBlock(e.target.value.trim())}
                placeholder="Taker payment block, empty if none"
                inputMode="numeric"
                aria-label="Block of the taker payment"
                className="h-8 w-64 font-mono text-xs"
              />
            )}
            {needsBlock && block !== "" && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || checking || !blockValid}
                onClick={() => void runCheck()}
                data-ocid="defi.admin.checkblock"
              >
                {checking ? "Checking" : "Check block"}
              </Button>
            )}
            <Button
              size="sm"
              disabled={busy || !blockValid || (needsBlock && blockRefused)}
              onClick={() => setConfirming(true)}
              data-ocid="defi.admin.resolve"
            >
              Resolve
            </Button>
          </>
        )}
      </div>
      {note && <p className={inkMid}>{note}</p>}
      {review && needsBlock && check && check.block === block && (
        <ul
          className="flex flex-col gap-1 font-mono text-[11px]"
          aria-label="Ledger check of the block"
        >
          {check.checks.map((c) => (
            <li key={c.label} className="flex flex-wrap gap-x-2">
              <span
                className={
                  c.ok
                    ? "text-[color:var(--term-green)]"
                    : "text-[color:var(--term-warn)]"
                }
              >
                {c.ok ? "OK" : "NO"}
              </span>
              <span>{c.label}</span>
              {!c.ok && (
                <span className={inkFaint}>
                  expected {c.expected}, found {c.found}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirming && (
        <ConfirmDialog
          title={`Resolve offer #${offer.id}?`}
          detail={
            needsBlock
              ? block === ""
                ? "You are saying the taker did not pay. Check the ledger of the taker first. The offer opens again."
                : `You are saying the taker paid in block ${block}. The escrow is released to the taker.`
              : "The escrow balance decides the outcome. Funds only go to the accounts stored in the offer."
          }
          busy={busy}
          progress={
            <TradeProgress steps={["Resolving the offer"]} current={0} />
          }
          onCancel={() => !busy && setConfirming(false)}
          onConfirm={() => {
            void run(
              () =>
                actions.resolve(offer.id, block === "" ? null : BigInt(block)),
              "Resolved.",
            ).finally(() => setConfirming(false));
          }}
        />
      )}
    </li>
  );
}

function Note({
  children,
  warn,
}: {
  children: React.ReactNode;
  warn?: boolean;
}) {
  return (
    <p
      role={warn ? "alert" : undefined}
      className={cn(
        "rounded-md border border-[color:var(--term-border)] p-4 text-xs",
        warn ? "text-[color:var(--term-warn)]" : inkMid,
      )}
    >
      {children}
    </p>
  );
}
