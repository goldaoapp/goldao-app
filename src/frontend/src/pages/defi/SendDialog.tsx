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
import { Chip, TokenAmount, TokenLogo } from "./DefiBits";
import TradeProgress from "./TradeProgress";
import { BLOCKED_RECIPIENTS, useSendTokens } from "./useDefiWallet";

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
  const send = useSendTokens();

  const fee = SEND_FEE[asset];
  const max = maxSendable(balances[asset], asset);

  const review = () => {
    const recipient = checkRecipient(to, me, BLOCKED_RECIPIENTS);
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
        className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto overflow-x-hidden sm:max-w-md"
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
            <fieldset className="m-0 grid grid-cols-2 gap-2.5 border-0 p-0">
              <legend className="sr-only">Token</legend>
              {(["GOLDAO", "ICP"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  aria-pressed={asset === a}
                  onClick={() => {
                    setAsset(a);
                    setAmountText("");
                    setError("");
                  }}
                  data-ocid={`defi.send.asset.${a.toLowerCase()}`}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border p-3 text-left transition-colors",
                    asset === a
                      ? "border-2 border-[color:var(--term-gold)] bg-[var(--term-gold-soft)]"
                      : "border-[color:var(--term-border)] hover:bg-[var(--term-alt)]",
                  )}
                >
                  <TokenLogo asset={a} size={36} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[15px] font-semibold text-[color:var(--term-ink)]">
                      {a}
                    </span>
                    <span className={cn("truncate font-mono text-xs", inkMid)}>
                      {fmtAmount(balances[a], a)}
                    </span>
                  </span>
                </button>
              ))}
            </fieldset>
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
              <div className="flex h-16 items-center gap-3 rounded-xl border border-[color:var(--term-border)] bg-[var(--term-alt)] px-4 focus-within:ring-2 focus-within:ring-[color:var(--term-gold)]">
                <TokenLogo asset={asset} size={30} />
                <input
                  id="defi-send-amount"
                  value={amountText}
                  onChange={(e) => {
                    setAmountText(e.target.value);
                    setError("");
                  }}
                  inputMode="decimal"
                  placeholder="0.0"
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent font-mono text-2xl font-semibold text-[color:var(--term-ink)] outline-none"
                />
                <span className={cn("font-mono text-sm", inkMid)}>{asset}</span>
              </div>
            </div>
            <p className={cn("-mt-2 font-mono text-xs", inkFaint)}>
              Network fee {fmtAmount(fee, asset)} {asset}
            </p>
            {error && (
              <p role="alert" className="text-xs text-[color:var(--term-warn)]">
                {error}
              </p>
            )}
            <Button className="h-14 text-base" onClick={review}>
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
            {busy ? (
              <TradeProgress
                steps={[
                  `Sending ${fmtAmount(stage.data.amount, stage.data.asset)} ${stage.data.asset}`,
                ]}
                current={0}
              />
            ) : (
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
                    Confirm and send
                  </Button>
                )}
              </div>
            )}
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
