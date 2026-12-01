import { EmptyState } from "@/components/common";
import { CopyField } from "@/components/common/CopyField";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { type Asset, fmtAmount, statusInfo } from "@/lib/defi-format";
import { lockedInOffers } from "@/lib/defi-wallet";
import {
  eyebrow,
  gold,
  inkFaint,
  inkMid,
  panel,
  panelHeader,
} from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Lock, LogIn, Send, Wallet } from "lucide-react";
import { useState } from "react";
import { TokenAmount } from "./DefiBits";
import SendDialog from "./SendDialog";
import { useMyOffers } from "./useDefi";
import { useWalletBalances } from "./useDefiWallet";

const ASSETS: Asset[] = ["GOLDAO", "ICP"];

/** The person's balances, address and what is locked in their offers. */
export default function WalletTab() {
  const { isAuthenticated, login, principalId } = useAuth();
  const balances = useWalletBalances();
  const offers = useMyOffers(isAuthenticated);
  const [sendAsset, setSendAsset] = useState<Asset | null>(null);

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
      </div>
    );
  }

  const locked = lockedInOffers(offers.data ?? [], principalId);
  const data = balances.data;

  return (
    <div className="flex flex-col gap-4">
      <div className={panel}>
        <div className={panelHeader}>
          <span className={cn(eyebrow, gold)}>Wallet</span>
          {balances.isError && (
            <span className="font-mono text-[11px] text-[color:var(--term-warn)]">
              Could not read the balances. Retrying…
            </span>
          )}
        </div>
        <ul>
          {ASSETS.map((asset) => (
            <li
              key={asset}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--term-border-faint)] px-4 py-4 first:border-t-0 sm:px-5"
            >
              <div className="flex flex-col gap-1">
                <TokenAmount
                  asset={asset}
                  amount={data ? data[asset] : 0n}
                  className="text-lg text-[color:var(--term-ink)]"
                />
                {!data && (
                  <span className={cn("font-mono text-[11px]", inkFaint)}>
                    Loading…
                  </span>
                )}
                {locked.total[asset] > 0n && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 font-mono text-[11px]",
                      inkFaint,
                    )}
                  >
                    <Lock className="size-3" aria-hidden="true" />
                    {fmtAmount(locked.total[asset], asset)} in your offers,
                    locked
                  </span>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!data}
                onClick={() => setSendAsset(asset)}
                data-ocid={`defi.wallet.send.${asset.toLowerCase()}`}
              >
                <Send className="mr-1.5 size-3.5" aria-hidden="true" />
                Send
              </Button>
            </li>
          ))}
        </ul>
        <div className="border-t border-[color:var(--term-border-faint)] p-4 sm:p-5">
          <CopyField
            label="Your address (GOLDAO and ICP)"
            value={principalId}
          />
          <p className={cn("mt-2 text-xs", inkMid)}>
            Send GOLDAO or ICP to this address to add funds. Use it only on the
            Internet Computer.
          </p>
        </div>
      </div>

      {locked.items.length > 0 && (
        <div className={panel}>
          <div className={panelHeader}>
            <span className={cn(eyebrow, gold)}>Locked in offers</span>
          </div>
          <ul>
            {locked.items.map((i) => (
              <li
                key={i.id.toString()}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--term-border-faint)] px-4 py-3 first:border-t-0 sm:px-5"
              >
                <span className="font-mono text-xs text-[color:var(--term-ink)]">
                  #{i.id.toString()} ·{" "}
                  <TokenAmount asset={i.asset} amount={i.amount} />
                </span>
                <span className={cn("font-mono text-[11px]", inkFaint)}>
                  {statusInfo(i.status).label}
                </span>
              </li>
            ))}
          </ul>
          <p
            className={cn(
              "border-t border-[color:var(--term-border-faint)] px-4 py-3 text-xs sm:px-5",
              inkMid,
            )}
          >
            These tokens are held in escrow. They come back to your wallet when
            the offer is cancelled or expires, or go to the buyer when it
            completes.
          </p>
        </div>
      )}

      {sendAsset && data && (
        <SendDialog
          open
          onClose={() => setSendAsset(null)}
          me={principalId}
          balances={data}
          initialAsset={sendAsset}
        />
      )}
    </div>
  );
}
