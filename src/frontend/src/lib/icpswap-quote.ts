/**
 * Lightweight ICPSwap pool quote via Candid.
 * Replaces the ~700 KB /tickers HTTP endpoint with direct
 * query calls (~0.5 KB each) to individual pool canisters.
 */

import { POOLS } from "@/lib/api";
import { Actor, HttpAgent } from "@dfinity/agent";
import type { IDL as IDLType } from "@dfinity/candid";

/* ── IDL factory (only the `quote` method) ──────────────────────────────── */

const swapPoolIdlFactory = (({ IDL }: { IDL: typeof IDLType }) => {
  const SwapError = IDL.Variant({
    CommonError: IDL.Null,
    InternalError: IDL.Text,
    UnsupportedToken: IDL.Text,
    InsufficientFunds: IDL.Null,
  });
  return IDL.Service({
    quote: IDL.Func(
      [
        IDL.Record({
          amountIn: IDL.Text,
          zeroForOne: IDL.Bool,
          amountOutMinimum: IDL.Text,
        }),
      ],
      [IDL.Variant({ ok: IDL.Nat, err: SwapError })],
      ["query"],
    ),
  });
}) as unknown as Parameters<typeof Actor.createActor>[0];

/* ── Shared anonymous agent (created once, reused) ──────────────────────── */

let agentPromise: Promise<HttpAgent> | null = null;

function getAgent(): Promise<HttpAgent> {
  if (!agentPromise) {
    agentPromise = HttpAgent.create({ host: "https://icp-api.io" });
  }
  return agentPromise!;
}

/* ── Fallback ratios (used only when a pool quote fails) ────────────────── */

/** Last known GOLDAO received for 1 ICP on ICPSwap. */
const GOLDAO_PER_ICP_FALLBACK = 396.32367;

/** Last known WTN received for 1 ICP on ICPSwap. */
const WTN_PER_ICP_FALLBACK = 249.19;

/** OGY and ICP spot prices in USD, aggregated across several exchanges. */
const COINGECKO_OGY_ICP =
  "https://api.coingecko.com/api/v3/simple/price?ids=origyn-foundation,internet-computer&vs_currencies=usd";

/** CoinGecko answers are reused for this long to stay within its free rate limit. */
const COINGECKO_CACHE_MS = 60_000;

let ogyCache: { at: number; ogyPerIcp: number } | null = null;

/** OGY received for 1 ICP from CoinGecko USD prices, or null on error. */
async function fetchOgyPerIcpFromCoinGecko(): Promise<number | null> {
  if (ogyCache && Date.now() - ogyCache.at < COINGECKO_CACHE_MS) {
    return ogyCache.ogyPerIcp;
  }
  try {
    const res = await fetch(COINGECKO_OGY_ICP);
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, { usd?: number }>;
    const ogyUsd = Number(data["origyn-foundation"]?.usd);
    const icpUsd = Number(data["internet-computer"]?.usd);
    if (!(ogyUsd > 0) || !(icpUsd > 0)) return null;
    const ogyPerIcp = icpUsd / ogyUsd;
    ogyCache = { at: Date.now(), ogyPerIcp };
    return ogyPerIcp;
  } catch (_) {
    return null;
  }
}

/** ICP→token ratio for a pool when ICPSwap does not answer, or null when there is none. */
async function fallbackIcpToTokenRatio(
  poolCanisterId: string,
): Promise<number | null> {
  if (poolCanisterId === POOLS.GOLDAO_ICP.id) return GOLDAO_PER_ICP_FALLBACK;
  if (poolCanisterId === POOLS.OGY_ICP.id) return fetchOgyPerIcpFromCoinGecko();
  if (poolCanisterId === POOLS.WTN_ICP.id) return WTN_PER_ICP_FALLBACK;
  return null;
}

/** True when `zeroForOne` is the ICP→token direction of a known pool. */
function isIcpToToken(poolCanisterId: string, zeroForOne: boolean): boolean {
  if (poolCanisterId === POOLS.GOLDAO_ICP.id) {
    return zeroForOne === POOLS.GOLDAO_ICP.zeroForOne;
  }
  if (poolCanisterId === POOLS.OGY_ICP.id) {
    return zeroForOne === POOLS.OGY_ICP.zeroForOne;
  }
  if (poolCanisterId === POOLS.WTN_ICP.id) {
    return zeroForOne === POOLS.WTN_ICP.zeroForOne;
  }
  return true;
}

/* ── Public API ─────────────────────────────────────────────────────────── */

interface QuoteResult {
  ok: bigint;
}

/**
 * Get a swap quote from an ICPSwap V3 pool canister.
 *
 * @param poolCanisterId - The pool canister ID
 * @param amountIn - Amount in (as string in e8s / smallest unit)
 * @param zeroForOne - Swap direction: true = token0→token1, false = token1→token0
 * @returns Output amount as bigint, or null on error
 */
export async function getPoolQuote(
  poolCanisterId: string,
  amountIn: string,
  zeroForOne: boolean,
): Promise<bigint | null> {
  try {
    const agent = await getAgent();
    const actor = Actor.createActor(swapPoolIdlFactory, {
      agent,
      canisterId: poolCanisterId,
    });
    const result = (await actor.quote({
      amountIn,
      zeroForOne,
      amountOutMinimum: "0",
    })) as QuoteResult | { err: unknown };

    if ("err" in result) return null;
    return result.ok;
  } catch (_) {
    return null;
  }
}

/**
 * Get the ratio of tokenOut per 1 tokenIn from an ICPSwap pool.
 * Both tokens assumed to have 8 decimals (ICP/SNS standard).
 * When the pool does not answer, GOLDAO and WTN use a fixed last known ratio
 * and OGY uses CoinGecko prices. Trade-size quotes (getPoolQuote) have no fallback.
 *
 * @param poolCanisterId - The pool canister ID
 * @param zeroForOne - Swap direction
 * @returns Ratio (e.g. 405.7 GOLDAO per ICP), or null on error
 */
export async function getPoolRatio(
  poolCanisterId: string,
  zeroForOne: boolean,
): Promise<number | null> {
  const ONE_TOKEN_E8S = "100000000"; // 1e8
  const out = await getPoolQuote(poolCanisterId, ONE_TOKEN_E8S, zeroForOne);
  if (out !== null && out > 0n) return Number(out) / 1e8;

  const icpToToken = await fallbackIcpToTokenRatio(poolCanisterId);
  if (icpToToken === null || !(icpToToken > 0)) return null;
  return isIcpToToken(poolCanisterId, zeroForOne) ? icpToToken : 1 / icpToToken;
}
