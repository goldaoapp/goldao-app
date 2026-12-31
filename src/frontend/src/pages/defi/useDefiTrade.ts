// Actions of the DeFi page that move funds or push offers forward. The rules live in
// lib/defi-actions.ts; this file only connects them to the wallet, the ledgers and the canister.
import { useAuth } from "@/context/AuthContext";
import {
  ALLOWANCE_MIN_LIFE_MS,
  type AcceptStep,
  type Accepted,
  type CreateInput,
  type CreateStep,
  DEFI_CANISTER,
  DEFI_SPENDER_SUB,
  type Failure,
  type Pass,
  REFRESH_WAIT_MS,
  type SeenOffer,
  runAccept,
  runCreate,
  withTimeout,
} from "@/lib/defi-actions";
import { type Asset, needsAdvance } from "@/lib/defi-format";
import {
  approveDesk,
  fetchAllowanceInfo,
  fetchWalletBalance,
} from "@/lib/goldao-ledger";
import { useInternetIdentity } from "@/lib/internet-identity";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Backend, OfferView, Side } from "../../backend";
import { isProductionCanister } from "./useDefi";
import { LEDGER_OF } from "./useDefiWallet";

/** Pages of the order book searched for one offer. The desk holds at most 500 offers of 20 per page. */
const MAX_PAGES = 25;

/** Most offers pushed in one round. */
const MAX_ADVANCE_PER_ROUND = 5;

/** Waiting time before the same offer is pushed again. */
const ADVANCE_GAP_MS = 60_000;

const SESSION_FAILURE: Failure = {
  ok: false,
  code: "session",
  message: "Sign in again to continue.",
};

/** One open offer read fresh from the book, or null when it is not there anymore. */
async function findOpenOffer(
  actor: Backend,
  id: bigint,
  side: Side,
): Promise<OfferView | null> {
  let seen = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await actor.defiBook(side, BigInt(page));
    const hit = res.offers.find((o) => o.id === id);
    if (hit) return hit;
    seen += res.offers.length;
    if (res.offers.length === 0 || seen >= Number(res.total)) return null;
  }
  return null;
}

/** Everything the signed-in person needs to act: the actor, the wallet, and a matching signer. */
function useSigner() {
  const { actor, principalId } = useAuth();
  const { identity } = useInternetIdentity();
  return useMemo(() => {
    const signer = identity?.getPrincipal().toText();
    if (!actor || !principalId || !identity || signer !== principalId) {
      return null;
    }
    return { actor, me: principalId, identity };
  }, [actor, principalId, identity]);
}

/** Refreshes what the page shows after something moved. The ICPSwap quotes are left alone. */
function useRefresh() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await withTimeout(
      Promise.all(
        ["wallet", "open", "mine", "summary", "trades", "fill", "fills"].map(
          (k) => queryClient.invalidateQueries({ queryKey: ["defi", k] }),
        ),
      ).then(() => undefined),
      REFRESH_WAIT_MS,
      undefined,
    );
  }, [queryClient]);
}

/** An authorization that is about to end counts as missing, so a new one replaces it. */
async function usableAllowance(
  me: string,
  asset: Asset,
  nowMs: number,
): Promise<bigint> {
  const info = await fetchAllowanceInfo(
    me,
    DEFI_CANISTER,
    LEDGER_OF[asset],
    DEFI_SPENDER_SUB,
  );
  if (
    info.expiresAtMs !== undefined &&
    info.expiresAtMs < nowMs + ALLOWANCE_MIN_LIFE_MS
  ) {
    return 0n;
  }
  return info.allowance;
}

/** The ledger calls shared by accept and create. */
function ledgerDeps(s: NonNullable<ReturnType<typeof useSigner>>) {
  return {
    me: s.me,
    isProduction: isProductionCanister,
    readConfig: () => s.actor.defiConfig(),
    readBalance: (a: Asset) => fetchWalletBalance(s.me, LEDGER_OF[a]),
    readAllowance: (a: Asset, nowMs: number) => usableAllowance(s.me, a, nowMs),
    approve: (a: Asset, amount: bigint, expiresAtNs: bigint) =>
      approveDesk(
        s.identity,
        DEFI_CANISTER,
        DEFI_SPENDER_SUB,
        amount,
        expiresAtNs,
        LEDGER_OF[a],
      ),
  };
}

export function useAcceptOffer() {
  const signer = useSigner();
  const refresh = useRefresh();
  return useCallback(
    async (
      seen: SeenOffer,
      onStep?: (s: AcceptStep) => void,
    ): Promise<Accepted | Failure> => {
      if (!signer) return SESSION_FAILURE;
      const result = await runAccept(
        {
          ...ledgerDeps(signer),
          readOffer: (id, side) => findOpenOffer(signer.actor, id, side),
          readMine: () => signer.actor.defiMyOffers(),
          accept: async (s) => {
            const r = await signer.actor.defiAcceptPart(
              s.id,
              s.side,
              s.sellAmount,
              s.askAmount,
              s.feeBps,
              s.filled,
              s.take,
            );
            return r.__kind__ === "ok"
              ? { ok: true, n: r.ok.n, status: r.ok.status }
              : { ok: false, err: r.err };
          },
          onStep,
        },
        seen,
      );
      await refresh();
      return result;
    },
    [signer, refresh],
  );
}

export function useCreateOffer() {
  const signer = useSigner();
  const refresh = useRefresh();
  return useCallback(
    async (
      input: CreateInput,
      onStep?: (s: CreateStep) => void,
    ): Promise<
      ({ ok: true; id: bigint; open: boolean } | Failure) & object
    > => {
      if (!signer) return SESSION_FAILURE;
      const result = await runCreate(
        {
          ...ledgerDeps(signer),
          readMine: () => signer.actor.defiMyOffers(),
          create: async (i) => {
            const r = await signer.actor.defiCreateOffer(
              i.side,
              i.sellAmount,
              i.askAmount,
              i.expiresInSeconds,
            );
            return r.__kind__ === "ok"
              ? { ok: true, id: r.ok }
              : { ok: false, err: r.err };
          },
          onStep,
        },
        input,
      );
      await refresh();
      if (!result.ok) return result;
      // The desk answers once the deposit call returns; without a confirmed deposit the offer is
      // still being created. Unknown counts as not open yet.
      const mine = await withTimeout(
        signer.actor.defiMyOffers(),
        REFRESH_WAIT_MS,
        [],
      );
      const open =
        mine.find((o) => o.id === result.id)?.status.__kind__ === "Open";
      return { ...result, open };
    },
    [signer, refresh],
  );
}

/** Cancels an open offer of the signed-in person. The escrow goes back to the maker. */
export function useCancelOffer() {
  const { actor } = useAuth();
  const refresh = useRefresh();
  return useCallback(
    async (id: bigint): Promise<Pass | Failure> => {
      if (!actor) return SESSION_FAILURE;
      try {
        const r = await actor.defiCancelOffer(id);
        await refresh();
        return r.__kind__ === "ok"
          ? { ok: true }
          : { ok: false, code: "rejected", message: r.err };
      } catch (e) {
        await refresh();
        return {
          ok: false,
          code: "unknown",
          message: `The result could not be confirmed (${e instanceof Error ? e.message.slice(0, 120) : "error"}). Check My offers before trying again.`,
        };
      }
    },
    [actor, refresh],
  );
}

/**
 * Pushes forward the offers of the signed-in person that are waiting on a transfer or past their
 * expiry. The desk repeats a step with the data it stored, so asking again can never move funds
 * twice. One offer at a time, and the same offer at most once a minute.
 */
export function useAutoAdvance(offers: OfferView[] | undefined) {
  const { actor, isAuthenticated, principalId } = useAuth();
  const refresh = useRefresh();
  const lastTry = useRef(new Map<string, number>());
  const running = useRef(false);

  useEffect(() => {
    if (
      !actor ||
      !isAuthenticated ||
      !principalId ||
      !offers ||
      running.current
    )
      return;
    const now = Date.now();
    const due = offers
      .filter((o) => {
        if (!needsAdvance(o, now, principalId ?? undefined)) return false;
        const last = lastTry.current.get(o.id.toString()) ?? 0;
        return now - last >= ADVANCE_GAP_MS;
      })
      .slice(0, MAX_ADVANCE_PER_ROUND);
    if (due.length === 0) return;
    running.current = true;
    void (async () => {
      try {
        for (const o of due) {
          lastTry.current.set(o.id.toString(), Date.now());
          try {
            await actor.defiAdvance(o.id);
          } catch {
            // The next refresh tries again after the waiting time.
          }
        }
        await refresh();
      } finally {
        running.current = false;
      }
    })();
  }, [actor, isAuthenticated, principalId, offers, refresh]);
}
