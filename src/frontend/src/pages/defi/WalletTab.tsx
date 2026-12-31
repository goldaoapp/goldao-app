import { EmptyState } from "@/components/common";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { type Asset, fmtAmount } from "@/lib/defi-format";
import { lockedInOffers } from "@/lib/defi-wallet";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import {
  Check,
  Copy,
  Download,
  Info,
  Lock,
  LogIn,
  Send,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { TokenLogo } from "./DefiBits";
import SendDialog from "./SendDialog";
import { useMyOffers } from "./useDefi";
import { useWalletBalances } from "./useDefiWallet";

const ASSETS: Asset[] = ["GOLDAO", "ICP"];

/** The person's balances, address and what is locked in their offers. */
export default function WalletTab() {
  const { isAuthenticated, login, principalId } = useAuth();
  const balances = useWalletBalances();
  const offers = useMyOffers(isAuthenticated);
  // What the dialog was opened with is kept, so it stays on screen if the session ends or a
  // balance read fails while it is open.
  const [sending, setSending] = useState<{
    asset: Asset;
    me: string;
    balances: Record<Asset, bigint>;
  } | null>(null);
  // Never shown to another account. The key keeps its state when the screen around it changes.
  const dialog = sending && (!principalId || sending.me === principalId) && (
    <SendDialog
      key="send"
      open
      onClose={() => setSending(null)}
      me={sending.me}
      balances={
        sending.me === principalId
          ? (balances.data ?? sending.balances)
          : sending.balances
      }
      initialAsset={sending.asset}
    />
  );

  if (!isAuthenticated || !principalId) {
    return (
      <div className={cn(panel, "p-4")}>
        <EmptyState
          icon={Wallet}
          title="Sign in to see your wallet"
          description="Your GOLDAO and ICP balances, your address and what is locked in your offers."
        />
        <div className="mt-4 flex justify-center">
          <Button onClick={() => login()} data-ocid="defi.wallet.signin">
            <LogIn className="mr-2 size-4" aria-hidden="true" />
            Sign in
          </Button>
        </div>
        {dialog}
      </div>
    );
  }

  const locked = lockedInOffers(offers.data ?? [], principalId);
  const data = balances.data;

  return (
    <div className="flex flex-col gap-4">
      {balances.isError && (
        <p className="font-mono text-[11px] text-[color:var(--term-warn)]">
          Could not read the balances. Retrying…
        </p>
      )}
      <ReceiveCard address={principalId} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {ASSETS.map((asset) => (
          <div
            key={asset}
            className={cn(panel, "flex flex-col gap-5 p-5 sm:p-6")}
            data-ocid={`defi.wallet.card.${asset.toLowerCase()}`}
          >
            <div className="flex items-center gap-3">
              <TokenLogo asset={asset} size={48} />
              <span className="font-display text-xl font-semibold text-[color:var(--term-ink)]">
                {asset}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-3xl font-semibold leading-tight tabular-nums text-[color:var(--term-ink)]">
                {data ? fmtAmount(data[asset], asset) : "-"}
              </span>
              {!data ? (
                <span className={cn("font-mono text-xs", inkFaint)}>
                  Loading…
                </span>
              ) : locked.total[asset] > 0n ? (
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 font-mono text-xs",
                    inkFaint,
                  )}
                >
                  <Lock className="size-3" aria-hidden="true" />
                  {fmtAmount(locked.total[asset], asset)} {asset} in your offers
                </span>
              ) : (
                <span className={cn("text-xs", inkFaint)}>Nothing locked</span>
              )}
            </div>
            <Button
              className="h-12 w-full text-base"
              disabled={!data}
              onClick={() =>
                data && setSending({ asset, me: principalId, balances: data })
              }
              data-ocid={`defi.wallet.send.${asset.toLowerCase()}`}
            >
              <Send className="mr-2 size-4" aria-hidden="true" />
              Send
            </Button>
          </div>
        ))}
      </div>

      {dialog}
    </div>
  );
}

/** The address to receive GOLDAO and ICP, shown in full with one large copy button. */
function ReceiveCard({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div
      className={cn(panel, "flex flex-wrap items-center gap-4 p-4 sm:p-5")}
      data-ocid="defi.wallet.receive"
    >
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-[color:var(--term-gold)]">
          <Download className="size-4" aria-hidden="true" />
          Receive GOLDAO and ICP
        </span>
        <code className="break-all font-mono text-sm font-semibold text-[color:var(--term-ink)] sm:text-base">
          {address}
        </code>
      </div>
      <Button
        variant="outline"
        onClick={() => void copy()}
        className={cn(
          "h-11 w-full gap-2 border-[color:var(--term-gold)] bg-[var(--term-gold-soft)] px-5 text-[15px] sm:w-auto",
          copied && "text-[color:var(--term-green)]",
        )}
        data-ocid="defi.wallet.copy"
      >
        {copied ? (
          <Check className="size-4" aria-hidden="true" />
        ) : (
          <Copy className="size-4" aria-hidden="true" />
        )}
        {copied ? "Copied" : "Copy address"}
      </Button>
      <p className={cn("flex basis-full items-center gap-1.5 text-xs", inkMid)}>
        <Info className="size-3.5 shrink-0" aria-hidden="true" />
        Only for tokens on the Internet Computer.
      </p>
    </div>
  );
}
