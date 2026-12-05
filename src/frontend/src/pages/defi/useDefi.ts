// Data of the DeFi page. Everything here is read only.
import { useAuth } from "@/context/AuthContext";
import { loadEnv } from "@/hooks/useBackendActor";
import { POLL, POOLS } from "@/lib/api";
import { DEFI_CANISTER } from "@/lib/defi-actions";
import {
  type Asset,
  mergeOfferPages,
  swapDirection,
  takerLegs,
} from "@/lib/defi-format";
import { getPoolQuote, getPoolRatio } from "@/lib/icpswap-quote";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { OfferView, Side } from "../../backend";

const KEY = "defi";
const REFRESH = 20_000;

/** Current time in ms, refreshed on a timer so countdowns stay right without new requests. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Limits, fees and the state of the desk. Changes only on deploy or when an admin pauses it. */
export function useDefiConfig() {
  const { actor } = useAuth();
  return useQuery({
    queryKey: [KEY, "config"],
    queryFn: () => actor!.defiConfig(),
    enabled: !!actor,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useDefiSummary() {
  const { actor } = useAuth();
  return useQuery({
    queryKey: [KEY, "summary"],
    queryFn: () => actor!.defiSummary(),
    enabled: !!actor,
    refetchInterval: REFRESH,
  });
}

/** Offers per page of the backend. */
const PAGE_SIZE = 20;

/** The best `count` open offers of one side, best price first. More pages are read as the count grows. */
export function useOpenOffers(side: Side, count: number) {
  const { actor } = useAuth();
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const results = useQueries({
    queries: Array.from({ length: pages }, (_, page) => ({
      queryKey: [KEY, "open", side, page],
      queryFn: () => actor!.defiOpenOffers(side, BigInt(page)),
      enabled: !!actor,
      refetchInterval: REFRESH,
      placeholderData: keepPreviousData,
    })),
  });
  return {
    offers: mergeOfferPages(
      results.map((r) => r.data?.offers ?? []),
      count,
    ),
    total: Number(results[0]?.data?.total ?? 0n),
    isLoading: results[0].isLoading,
    // A failed refresh keeps the offers already shown; the error counts only when nothing was read yet.
    isError: results[0].isError && results[0].data === undefined,
  };
}

/** Offers of the signed-in person, as maker or as taker. Empty when signed out. */
export function useMyOffers(enabled: boolean) {
  const { actor, principalId } = useAuth();
  return useQuery({
    queryKey: [KEY, "mine", principalId],
    queryFn: () => actor!.defiMyOffers(),
    enabled: !!actor && enabled,
    refetchInterval: REFRESH,
  });
}

/**
 * Status of one offer of the signed-in person, read every two seconds while `active`. Used right after
 * a trade so the dialog can show the result as it happens. Shares the cache of My offers.
 */
export function useWatchedOffer(id: bigint, active: boolean) {
  const { actor, principalId } = useAuth();
  return useQuery({
    queryKey: [KEY, "mine", principalId],
    queryFn: () => actor!.defiMyOffers(),
    enabled: !!actor && active,
    select: (all: OfferView[]) => all.find((o) => o.id === id)?.status,
    refetchInterval: active ? 2_000 : false,
  });
}

export function useRecentTrades(enabled: boolean) {
  const { actor } = useAuth();
  return useQuery({
    queryKey: [KEY, "trades"],
    queryFn: () => actor!.defiRecentTrades(),
    enabled: !!actor && enabled,
    refetchInterval: 30_000,
  });
}

export function useActivity(enabled: boolean) {
  const { actor } = useAuth();
  return useQuery({
    queryKey: [KEY, "activity"],
    queryFn: () => actor!.defiActivity(),
    enabled: !!actor && enabled,
    refetchInterval: 30_000,
  });
}

/** GOLDAO per ICP on ICPSwap for a tiny trade. A reference only. */
export function useSwapPrice() {
  return useQuery({
    queryKey: [KEY, "swap-price"],
    queryFn: async () => {
      const goldaoPerIcp = await getPoolRatio(
        POOLS.GOLDAO_ICP.id,
        POOLS.GOLDAO_ICP.zeroForOne,
      );
      return goldaoPerIcp && goldaoPerIcp > 0 ? goldaoPerIcp : null;
    },
    staleTime: POLL.SLOW,
    refetchInterval: POLL.SLOW,
  });
}

/**
 * What ICPSwap would give for the same payment, one quote per offer on screen.
 * The result is indexed like the offers. Null means no quote for that offer.
 */
export function useSwapQuotes(offers: OfferView[]): Array<bigint | null> {
  const results = useQueries({
    queries: offers.map((o) => {
      const { pay } = takerLegs(o);
      return {
        queryKey: [KEY, "quote", pay.asset, pay.amount.toString()],
        queryFn: () => quote(pay.asset, pay.amount),
        staleTime: 60_000,
        retry: false,
        refetchOnWindowFocus: false,
      };
    }),
  });
  return results.map((r) => r.data ?? null);
}

/** The ICPSwap quote of one offer, and whether it is still being fetched. Shares the cache above. */
export function useSwapQuoteState(o: OfferView): {
  quote: bigint | null;
  loading: boolean;
} {
  const { pay } = takerLegs(o);
  const r = useQuery({
    queryKey: [KEY, "quote", pay.asset, pay.amount.toString()],
    queryFn: () => quote(pay.asset, pay.amount),
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return { quote: r.data ?? null, loading: r.isLoading };
}

/** What ICPSwap gives for selling `amount` of `asset`, and whether it is still being fetched. */
export function useSwapQuoteFor(
  asset: Asset,
  amount: bigint | null,
): { quote: bigint | null; loading: boolean } {
  const r = useQuery({
    queryKey: [KEY, "quote", asset, (amount ?? 0n).toString()],
    queryFn: () => quote(asset, amount ?? 0n),
    enabled: amount !== null && amount > 0n,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return { quote: r.data ?? null, loading: r.isLoading };
}

async function quote(payAsset: Asset, amount: bigint): Promise<bigint | null> {
  return getPoolQuote(
    POOLS.GOLDAO_ICP.id,
    amount.toString(),
    swapDirection(payAsset),
  );
}

/** True when this page talks to the production canister, the only one where offers can be made. */
export function useIsProduction() {
  return useQuery({
    queryKey: [KEY, "is-production"],
    queryFn: isProductionCanister,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export async function isProductionCanister(): Promise<boolean> {
  const env = await loadEnv();
  return env.backend_canister_id === DEFI_CANISTER;
}
