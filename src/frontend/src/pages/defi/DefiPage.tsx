import { PageHeader } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/context/AuthContext";
import { sessionTooLongForAdmin } from "@/lib/session";
import { inkMid, panel } from "@/lib/term-ui";
import { cn } from "@/lib/utils";
import { ArrowLeftRight, ChevronDown, Plus, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { type OfferView, PauseReason, Side } from "../../backend";
import { AdminSessionLock } from "../game/AdminSessionLock";
import AcceptDialog from "./AcceptDialog";
import AdminPanel from "./AdminPanel";
import CancelButton from "./CancelButton";
import CreateOfferDialog from "./CreateOfferDialog";
import DefiKpis from "./DefiKpis";
import MyOffers from "./MyOffers";
import OfferBook from "./OfferBook";
import TradeHistory from "./TradeHistory";
import WalletTab from "./WalletTab";
import { useDefiConfig, useIsProduction, useMyOffers } from "./useDefi";
import { useAutoAdvance } from "./useDefiTrade";

const STEPS = [
  {
    title: "The seller locks the asset",
    text: "An offer is published only after the seller's tokens are in escrow.",
  },
  {
    title: "The buyer pays the seller directly",
    text: "The payment goes straight from buyer to seller. It never sits in the escrow. While it runs, the offer is locked and cannot be cancelled.",
  },
  {
    title: "The escrow releases to the buyer",
    text: "Right after the payment confirms. If a transfer gets no answer, it is retried with the same data until it passes.",
  },
];

/** DeFi desk: trade GOLDAO and ICP directly with other holders. Route /defi. */
export default function DefiPage() {
  const {
    principalId,
    isAuthenticated,
    isAdmin,
    isLoading,
    login,
    renewShort,
    sessionEndsAt,
  } = useAuth();
  // The admin works with a short sign-in only, as in the game (see lib/session.ts).
  const sessionTooLong =
    isAdmin && sessionTooLongForAdmin(sessionEndsAt, Date.now());
  const { data: config } = useDefiConfig();
  const { data: isProduction } = useIsProduction();
  const { data: mine } = useMyOffers(isAuthenticated);
  const [accepting, setAccepting] = useState<OfferView | null>(null);
  const [creating, setCreating] = useState(false);

  // Own offers waiting on a transfer, or past their expiry, are pushed forward while the page is open.
  useAutoAdvance(mine);

  const notice = (() => {
    if (!config) return null;
    if (config.enforceCanister && isProduction === false) {
      return "Preview mode: this is not the production app, so offers cannot be created or accepted here. You can browse.";
    }
    if (config.pause === PauseReason.admin) {
      return "The desk is paused. Creating and accepting offers is off. Cancelling your own offers keeps working.";
    }
    if (config.pause === PauseReason.badFee) {
      return "The desk paused itself because a ledger changed its fee. Creating and accepting offers is off. Cancelling your own offers keeps working.";
    }
    if (!config.ledgersChecked) {
      return "The desk is not open yet. It opens after the ledgers are verified.";
    }
    return null;
  })();

  // The desk takes no new operation from a buyer whose payment is waiting for the admin.
  const blocked = mine?.some(
    (o) =>
      o.status.__kind__ === "NeedsReview" &&
      String(o.status.NeedsReview) === "ask" &&
      o.taker?.toText() === principalId,
  );

  const closed = notice !== null;
  const startCreate = () => (isAuthenticated ? setCreating(true) : login());

  const takeButton = (o: OfferView) => (
    <Button
      className="h-9 min-w-16"
      disabled={closed}
      onClick={() => (isAuthenticated ? setAccepting(o) : login())}
      data-ocid="defi.offer.take"
    >
      {isAuthenticated
        ? o.side === Side.sellGoldao
          ? "Buy"
          : "Sell"
        : "Sign in"}
    </Button>
  );

  const mineAction = (o: OfferView) =>
    o.maker.toText() === principalId && o.status.__kind__ === "Open" ? (
      <CancelButton offer={o} />
    ) : null;

  // In the order book the own offers get Cancel, every other offer gets Buy or Sell.
  const bookAction = (o: OfferView) =>
    o.maker.toText() === principalId ? mineAction(o) : takeButton(o);

  return (
    <section className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-4 pb-28 sm:gap-4 sm:px-6 sm:py-6 lg:px-10 sm:pb-28 md:pb-8">
      <div className="-mb-5">
        <PageHeader
          tag="DeFi"
          tagIcon={ArrowLeftRight}
          title="DeFi"
          description="Trade GOLDAO and ICP with other holders."
        >
          <DefiKpis />
        </PageHeader>
      </div>

      {notice && (
        <output className="flex gap-2.5 rounded-lg border border-[rgba(245,158,11,0.25)] bg-[var(--term-warn-bg)] p-3 text-[13px] text-[color:var(--term-ink-mid)]">
          <TriangleAlert
            className="mt-0.5 size-4 shrink-0 text-[color:var(--term-warn)]"
            aria-hidden="true"
          />
          <span>{notice}</span>
        </output>
      )}

      {blocked && (
        <output className="flex gap-2.5 rounded-lg border border-[rgba(245,158,11,0.25)] bg-[var(--term-warn-bg)] p-3 text-[13px] text-[color:var(--term-ink-mid)]">
          <TriangleAlert
            className="mt-0.5 size-4 shrink-0 text-[color:var(--term-warn)]"
            aria-hidden="true"
          />
          <span>
            A payment of yours is under review. Until it is resolved you cannot
            create or accept offers.
          </span>
        </output>
      )}

      <Tabs defaultValue="market" className="gap-3">
        <div className="flex items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="market" data-ocid="defi.tab.market">
              Market
            </TabsTrigger>
            <TabsTrigger value="mine" data-ocid="defi.tab.mine">
              My offers
            </TabsTrigger>
            <TabsTrigger value="history" data-ocid="defi.tab.history">
              History
            </TabsTrigger>
            <TabsTrigger value="wallet" data-ocid="defi.tab.wallet">
              Wallet
            </TabsTrigger>
            {isAdmin && (
              <TabsTrigger value="admin" data-ocid="defi.tab.admin">
                Admin
              </TabsTrigger>
            )}
          </TabsList>
          <Button
            onClick={startCreate}
            disabled={closed}
            aria-label="Create offer"
            className="shrink-0"
            data-ocid="defi.create.open"
          >
            <Plus className="size-4 min-[420px]:mr-1.5" aria-hidden="true" />
            <span className="hidden min-[420px]:inline sm:hidden">Offer</span>
            <span className="hidden sm:inline">Create offer</span>
          </Button>
        </div>

        <TabsContent value="market" className="flex flex-col gap-4">
          <OfferBook me={principalId} action={bookAction} />
          <details className={cn(panel, "group")}>
            <summary
              className={cn(
                "flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-medium",
                "text-[color:var(--term-ink)] [&::-webkit-details-marker]:hidden",
              )}
            >
              How it works
              <ChevronDown
                className="size-4 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="grid grid-cols-1 border-t border-[color:var(--term-border-faint)] md:grid-cols-3">
              {STEPS.map((s, i) => (
                <div
                  key={s.title}
                  className="flex gap-3 border-t border-[color:var(--term-border-faint)] p-4 first:border-t-0 md:border-l md:border-t-0 md:first:border-l-0"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-[color:var(--term-gold)] font-mono text-xs text-[color:var(--term-gold)]">
                    {i + 1}
                  </span>
                  <div>
                    <b className="block text-sm font-semibold text-[color:var(--term-ink)]">
                      {s.title}
                    </b>
                    <p
                      className={cn("mt-0.5 text-[13px] leading-snug", inkMid)}
                    >
                      {s.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </details>
        </TabsContent>

        <TabsContent value="mine">
          <MyOffers action={mineAction} />
        </TabsContent>

        <TabsContent value="history">
          <TradeHistory />
        </TabsContent>

        <TabsContent value="wallet">
          <WalletTab />
        </TabsContent>

        {isAdmin && (
          <TabsContent value="admin">
            {sessionTooLong ? (
              <AdminSessionLock onRenew={renewShort} busy={isLoading} />
            ) : (
              <AdminPanel />
            )}
          </TabsContent>
        )}
      </Tabs>

      <AcceptDialog offer={accepting} onClose={() => setAccepting(null)} />
      <CreateOfferDialog open={creating} onClose={() => setCreating(false)} />
    </section>
  );
}
