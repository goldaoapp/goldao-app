import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type Asset, fmtAmount, fmtAmountExact } from "@/lib/defi-format";
import {
  SEND_FEE,
  checkRecipient,
  fmtExact,
  looksLikeCanister,
  maxSendable,
  parseAmount,
} from "@/lib/defi-wallet";
import { inkFaint, inkMid } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Check, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Chip, TokenAmount } from "./DefiBits";
import { useBlockedRecipients, useSendTokens } from "./useDefiWallet";

type Reviewed = { asset: Asset; to: string; amount: bigint };
type Stage =
  | { kind: "form" }
  | { kind: "review"; data: Reviewed }
  | { kind: "sending"; data: Reviewed }
  | { kind: "done"; data: Reviewed }
  | { kind: "failed"; data: Reviewed; message: string; unknown: boolean };

type Props = {
  open: boolean;
  onClose: () => void;
  me: string;
  balances: Record<Asset, bigint>;
  initialAsset: Asset;
};

/** Send tokens: type, review exactly what will be sent, confirm. */
export default function SendDialog({
  open,
  onClose,
  me,
  balances,
  initialAsset,
}: Props) {
  const [asset, setAsset] = useState<Asset>(initialAsset);
  const [to, setTo] = useState("");
  const [amountText, setAmountText] = useState("");
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage>({ kind: "form" });
  const [understood, setUnderstood] = useState(false);
  const blocked = useBlockedRecipients();
  const send = useSendTokens();

  const fee = SEND_FEE[asset];
  const max = maxSendable(balances[asset], asset);

  const review = () => {
    const recipient = checkRecipient(to, me, blocked.list);
    if (!blocked.ready) {
      setError("Still loading. Try again in a moment.");
      return;
    }
    if (!recipient.ok) {
      setError(recipient.reason);
      return;
    }
    const amount = parseAmount(amountText);
    if (amount === null) {
      setError("Enter an amount with up to 8 decimals, for example 12.5.");
      return;
    }
    if (amount > max) {
      setError(`You can send up to ${fmtAmount(max, asset)} ${asset}.`);
      return;
    }
    setError("");
    setUnderstood(false);
    setStage({
      kind: "review",
      data: { asset, to: recipient.principal, amount },
    });
  };

  const confirm = async (data: Reviewed) => {
    setStage({ kind: "sending", data });
    const result = await send(data);
    setStage(
      result.ok
        ? { kind: "done", data }
        : {
            kind: "failed",
            data,
            message: result.message,
            unknown: result.code === "unknown",
          },
    );
  };

  const busy = stage.kind === "sending";
  const close = () => {
    if (busy) return;
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        className="max-w-md"
        onInteractOutside={(e) => busy && e.preventDefault()}
        onEscapeKeyDown={(e) => busy && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {stage.kind === "done" ? "Sent" : `Send ${asset}`}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Send tokens from your wallet to another address.
          </DialogDescription>
        </DialogHeader>

        {stage.kind === "form" && (
          <div className="flex flex-col gap-4">
            <div className="inline-flex w-fit rounded-md border border-[color:var(--term-border)] p-0.5 font-mono text-[11px]">
              {(["GOLDAO", "ICP"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => {
                    setAsset(a);
                    setAmountText("");
                    setError("");
                  }}
                  className={cn(
                    "rounded px-3 py-1 transition-colors",
                    asset === a
                      ? "bg-primary text-primary-foreground"
                      : "text-[color:var(--term-ink-faint)] hover:text-[color:var(--term-ink)]",
                  )}
                >
                  {a}
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="defi-send-to"
                className={cn("font-mono text-[11px]", inkFaint)}
              >
                Recipient address
              </label>
              <Input
                id="defi-send-to"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setError("");
                }}
                placeholder="Principal of the recipient"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="defi-send-amount"
                  className={cn("font-mono text-[11px]", inkFaint)}
                >
                  Amount
                </label>
                <button
                  type="button"
                  disabled={max <= 0n}
                  className="font-mono text-[11px] text-[color:var(--term-gold)] hover:underline disabled:opacity-40"
                  onClick={() => {
                    setAmountText(fmtExact(max));
                    setError("");
                  }}
                >
                  Max
                </button>
              </div>
              <Input
                id="defi-send-amount"
                value={amountText}
                onChange={(e) => {
                  setAmountText(e.target.value);
                  setError("");
                }}
                inputMode="decimal"
                placeholder="0.0"
                autoComplete="off"
                className="font-mono"
              />
            </div>
            <p className={cn("font-mono text-[11px]", inkFaint)}>
              Available {fmtAmount(balances[asset], asset)} {asset} · Network
              fee {fmtAmount(fee, asset)} {asset}
            </p>
            {error && (
              <p role="alert" className="text-xs text-[color:var(--term-warn)]">
                {error}
              </p>
            )}
            <Button onClick={review} disabled={!blocked.ready}>
              Review
            </Button>
          </div>
        )}

        {(stage.kind === "review" ||
          stage.kind === "sending" ||
          stage.kind === "failed") && (
          <div className="flex flex-col gap-4">
            <dl className="flex flex-col gap-3 text-sm">
              <div>
                <dt className={cn("font-mono text-[11px]", inkFaint)}>To</dt>
                <dd className="break-all font-mono text-xs">{stage.data.to}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  Amount
                </dt>
                <dd className="font-mono">
                  <TokenAmount
                    asset={stage.data.asset}
                    amount={stage.data.amount}
                    exact
                  />
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  Network fee
                </dt>
                <dd className={cn("font-mono text-xs", inkMid)}>
                  {fmtAmount(SEND_FEE[stage.data.asset], stage.data.asset)}{" "}
                  {stage.data.asset}
                </dd>
              </div>
              <div className="flex items-center justify-between border-t border-[color:var(--term-border-faint)] pt-3">
                <dt className={cn("font-mono text-[11px]", inkFaint)}>
                  Total taken from your wallet
                </dt>
                <dd className="font-mono text-xs">
                  {fmtAmountExact(
                    stage.data.amount + SEND_FEE[stage.data.asset],
                  )}{" "}
                  {stage.data.asset}
                </dd>
              </div>
            </dl>
            {looksLikeCanister(stage.data.to) && (
              <label className="flex gap-2 text-xs text-[color:var(--term-warn)]">
                <input
                  type="checkbox"
                  checked={understood}
                  disabled={busy}
                  onChange={(e) => setUnderstood(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <TriangleAlert
                    className="mr-1 inline size-3.5"
                    aria-hidden="true"
                  />
                  This is a canister address. I know it can receive and move
                  tokens. If it cannot, they are lost.
                </span>
              </label>
            )}
            <p className={cn("text-xs", inkMid)}>
              Transfers cannot be undone. Check the address before you confirm.
            </p>
            {stage.kind === "failed" && (
              <p role="alert" className="text-xs text-[color:var(--term-warn)]">
                {stage.message}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {stage.kind === "failed" && stage.unknown ? (
                <Button onClick={onClose}>Close</Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => setStage({ kind: "form" })}
                >
                  Back
                </Button>
              )}
              {!(stage.kind === "failed" && stage.unknown) && (
                <Button
                  disabled={
                    busy || (looksLikeCanister(stage.data.to) && !understood)
                  }
                  onClick={() => void confirm(stage.data)}
                >
                  {busy ? "Sending…" : "Confirm and send"}
                </Button>
              )}
            </div>
          </div>
        )}

        {stage.kind === "done" && (
          <div className="flex flex-col gap-4">
            <p className="flex items-center gap-2 text-sm">
              <Chip tone="good">
                <Check className="size-3" aria-hidden="true" /> Done
              </Chip>
              <span>
                {fmtAmount(stage.data.amount, stage.data.asset)}{" "}
                {stage.data.asset} sent.
              </span>
            </p>
            <Button onClick={onClose}>Close</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
