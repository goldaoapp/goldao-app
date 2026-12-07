import { EmptyState } from "@/components/common";
import { CopyField } from "@/components/common/CopyField";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { type Asset, fmtAmount } from "@/lib/defi-format";
import { lockedInOffers } from "@/lib/defi-wallet";
import { inkFaint, inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { Lock, LogIn, Send, Wallet } from "lucide-react";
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
      {balances.isError && (
        <p className="font-mono text-[11px] text-[color:var(--term-warn)]">
          Could not read the balances. Retrying…
        </p>
      )}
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
              onClick={() => setSendAsset(asset)}
              data-ocid={`defi.wallet.send.${asset.toLowerCase()}`}
            >
              <Send className="mr-2 size-4" aria-hidden="true" />
              Send
            </Button>
          </div>
        ))}
      </div>

      <div className={cn(panel, "p-4 sm:p-5")}>
        <CopyField
          label="Your address for GOLDAO and ICP"
          value={principalId}
        />
        <p className={cn("mt-2 text-xs", inkMid)}>
          Only for tokens on the Internet Computer.
        </p>
      </div>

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
