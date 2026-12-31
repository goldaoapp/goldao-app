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
import {
  keepPreviousData,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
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

/** The pages after the first one are refreshed less often: the best offers are in the first. */
const REST_REFRESH = 120_000;

/** Pages read at most per side: the desk holds a limited number of offers. */
const MAX_PAGES = 25;

/**
 * Every open offer of one side, best price first. The first page says how many there are; the
 * other pages are read after it.
 */
export function useOpenOffers(side: Side) {
  const { actor } = useAuth();
  const page = (n: number) => ({
    queryKey: [KEY, "open", side, n],
    queryFn: () => actor!.defiBook(side, BigInt(n)),
    enabled: !!actor,
    refetchInterval: n === 0 ? REFRESH : REST_REFRESH,
    placeholderData: keepPreviousData,
  });
  const first = useQuery(page(0));
  const total = Number(first.data?.total ?? 0n);
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const rest = useQueries({
    queries: Array.from({ length: pages - 1 }, (_, i) => page(i + 1)),
  });
  return {
    offers: mergeOfferPages(
      [first.data?.offers ?? [], ...rest.map((r) => r.data?.offers ?? [])],
      total,
    ),
    total,
    isLoading: first.isLoading,
    isLoadingRest: rest.some((r) => r.isLoading),
    // A failed refresh keeps the offers already shown; the error counts only when nothing was read yet.
    isError: first.isError && first.data === undefined,
    // The offers shown are old: the last refresh did not get through.
    isStale: first.isError && first.data !== undefined,
  };
}

/** Reads again the pages after the first one, which are otherwise refreshed less often. */
export function useRefreshLaterPages() {
  const queryClient = useQueryClient();
  return useCallback(
    (side: Side) => {
      void queryClient.invalidateQueries({
        queryKey: [KEY, "open", side],
        predicate: (q) => q.queryKey[3] !== 0,
      });
    },
    [queryClient],
  );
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

/**
 * What happened with one part the person bought, read every two seconds while `active`. The desk
 * answers from what it stored, so a payment is never reported as not made just because it is missing.
 */
export function useFillStatus(id: bigint, n: bigint, active: boolean) {
  const { actor } = useAuth();
  return useQuery({
    queryKey: [KEY, "fill", id.toString(), n.toString()],
    queryFn: () => actor!.defiFillStatus(id, n),
    enabled: !!actor && active,
    refetchInterval: active ? 2_000 : false,
  });
}

/** The parts the signed-in person bought. */
export function useMyFills(enabled: boolean) {
  const { actor, principalId } = useAuth();
  return useQuery({
    queryKey: [KEY, "fills", principalId],
    queryFn: () => actor!.defiMyFills(),
    enabled: !!actor && enabled,
    refetchInterval: REFRESH,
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

/** How long a quote shown in the order book counts as current. It is a reference only. */
const BOOK_QUOTE_MS = 5 * 60_000;

/** Quotes of the order book asked to ICPSwap at the same time, at most. */
const QUOTES_AT_ONCE = 4;

let quotesRunning = 0;
const quotesWaiting: Array<() => void> = [];

/** Runs `task` when fewer than QUOTES_AT_ONCE quotes of the book are running. */
async function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  if (quotesRunning < QUOTES_AT_ONCE) quotesRunning += 1;
  else await new Promise<void>((go) => quotesWaiting.push(go));
  try {
    return await task();
  } finally {
    // The place passes to the next quote waiting, or is freed.
    const next = quotesWaiting.shift();
    if (next) next();
    else quotesRunning -= 1;
  }
}

/**
 * What ICPSwap would give for the same payment, one quote per offer. Indexed like the offers; null
 * means no quote for that offer. The last known quote is shown and renewed every few minutes, a few
 * at a time.
 */
export function useSwapQuotes(offers: OfferView[]): Array<bigint | null> {
  const results = useQueries({
    queries: offers.map((o) => {
      const { pay } = takerLegs(o);
      return {
        queryKey: [KEY, "quote", pay.asset, pay.amount.toString()],
        queryFn: () => oneAtATime(() => quote(pay.asset, pay.amount)),
        staleTime: BOOK_QUOTE_MS,
        refetchInterval: BOOK_QUOTE_MS,
        retry: false,
        refetchOnWindowFocus: false,
      };
    }),
  });
  return results.map((r) => r.data ?? null);
}

/**
 * A fresh ICPSwap quote for one offer, asked when the panel opens, and whether it is still being
 * fetched. A quote kept from before the panel opened is not used.
 */
export function useSwapQuoteState(
  o: Pick<OfferView, "side" | "sellAmount" | "askAmount">,
): {
  quote: bigint | null;
  loading: boolean;
} {
  const { pay } = takerLegs(o);
  const [since] = useState(() => Date.now());
  // A key of its own, so the panel never waits behind the quotes of the order book.
  const r = useQuery({
    queryKey: [KEY, "quote-fresh", pay.asset, pay.amount.toString()],
    queryFn: () => quote(pay.asset, pay.amount),
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const fresh = r.dataUpdatedAt >= since;
  return {
    quote: fresh ? (r.data ?? null) : null,
    // Loading until an answer or an error arrives after the panel opened.
    loading: !fresh && r.errorUpdatedAt < since,
  };
}

/** What ICPSwap gives for selling `amount` of `asset`, and whether it is still being fetched. */
export function useSwapQuoteFor(
  asset: Asset,
  amount: bigint | null,
): { quote: bigint | null; loading: boolean } {
  // A key of its own, so the panel never waits behind the quotes of the order book.
  const r = useQuery({
    queryKey: [KEY, "quote-own", asset, (amount ?? 0n).toString()],
    queryFn: () => quote(asset, amount ?? 0n),
    enabled: amount !== null && amount > 0n,
    staleTime: 60_000,
    refetchInterval: BOOK_QUOTE_MS,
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
    refetchInterval: (q) => (q.state.data === undefined ? 5_000 : false),
  });
}

export async function isProductionCanister(): Promise<boolean> {
  const env = await loadEnv();
  // Without the settings the answer is not known, so it must not be kept as "no".
  if (!env.backend_canister_id) {
    throw new Error("Could not load the app settings. Try again.");
  }
  return env.backend_canister_id === DEFI_CANISTER;
}
