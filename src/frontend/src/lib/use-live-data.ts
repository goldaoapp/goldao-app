/**
 * Shared hook: fetches live market data and GOLDAO parameters.
 * Returns the latest values + a flash set for visual feedback.
 *
 * Used by HomePage, TreasuryPage, FairValuePage and the rewards simulator.
 * All fetch logic lives here — consumers never call APIs directly.
 * The values live in one store shared by every page, so moving between pages
 * shows them at once and only refetches what is older than the page's period.
 * Nothing is fetched while the tab is hidden.
 */

import {
  API,
  type DissolveGroup,
  POLL,
  POOLS,
  type SNSProposalsResponse,
  type SnsNeuronResponse,
} from "@/lib/api";
import type { FairValueParams } from "@/lib/fairvalue-calc";
import { fetchIcpNeuronTotals } from "@/lib/icp-neuron";
import { getPoolRatio } from "@/lib/icpswap-quote";
import { pollWhileVisible } from "@/lib/poll-while-visible";
import {
  type RewardsCanisterData,
  fetchRewardsMaturity,
} from "@/lib/rewards-canister";
import {
  DEFAULTS as PROTO_DEFAULTS,
  calcOrigynPartnership,
  calcWtnRewards,
  fetchProtocolRewardsData,
} from "@/lib/waterneuron-data";
import { useEffect, useState } from "react";

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function validNum(v: number | undefined | null): number | null {
  if (v !== null && v !== undefined && Number.isFinite(v) && v > 0) return v;
  return null;
}

function avg(a: number | null, b: number | null): number | null {
  if (a !== null && b !== null) return (a + b) / 2;
  return a ?? b;
}

/** Round live values for display */
const DECIMALS: Partial<Record<keyof FairValueParams, number>> = {
  price_icp_usd: 3,
  price_ogy_usd: 6,
  market_ratio: 1,
};

function round(key: keyof FairValueParams, val: number): number {
  const d = DECIMALS[key];
  return d !== undefined ? Number(val.toFixed(d)) : val;
}

/* ── Public interface ────────────────────────────────────────────────────── */

export interface LiveExtra {
  members: number | null;
  proposalsActive: number | null;
  proposalsTotal: number | null;
  /** Total WTN across 3 neurons (stake + maturity) */
  wtnTotal: number | null;
  /** Sum of VP across Gold DAO's WTN neurons */
  wtnVp: number | null;
  /** WTN value in ICP (wtnTotal / wtnPerIcp) */
  wtnIcp: number | null;
  /** Current GOLDAO supply */
  supply: number | null;
  /** Total GOLDAO burned (1B - supply) */
  totalBurned: number | null;
  /** GOLDAO in neurons that still have a dissolve delay (cannot be moved) */
  goldaoLocked: number | null;
  /** GOLDAO in fully dissolved neurons (can be claimed at any time) */
  goldaoDissolved: number | null;
  /** Live staked ICP in the DAO's NNS neurons (whole ICP) */
  icpStaked: number | null;
  /** Live maturity in the DAO's NNS neurons (whole ICP) */
  icpMaturity: number | null;
  /** Latest payment round data from sns_rewards canister (Fase 2) */
  rewardRounds: RewardsCanisterData | null;
}

export interface LiveData {
  /** Latest values fetched from APIs (subset of FairValueParams) */
  params: Partial<FairValueParams>;
  /** Keys that were updated in the last 1.5 s (for flash animation) */
  flash: Set<string>;
  /** Non-calculation stats (members, proposals, supply) */
  extra: LiveExtra;
}

/* ── Shared store ────────────────────────────────────────────────────────── */

/** Two pages asking within this window share one fetch. */
const DEDUPE_MS = 5_000;

const store = {
  params: {} as Partial<FairValueParams>,
  extra: {
    members: null,
    proposalsActive: null,
    proposalsTotal: null,
    wtnTotal: null,
    wtnVp: null,
    wtnIcp: null,
    supply: null,
    totalBurned: null,
    goldaoLocked: null,
    goldaoDissolved: null,
    icpStaked: null,
    icpMaturity: null,
    rewardRounds: null,
  } as LiveExtra,
  icpswap: {
    ogyPerIcp: null as number | null,
    wtnPerIcp: null as number | null,
    wtnTotal: null as number | null,
    icpUsd: null as number | null,
  },
  live: {
    icpStaked: 555_880,
    goldaoEligible: 0,
    pctStakers: 33,
    pctGldt: 33,
    nnsApy: 8.36,
  },
  /** When the light APIs and the pool quotes were last fetched (0 = never). */
  lightAt: 0,
  poolsAt: 0,
  /** The one-time data (WTN, supply, NNS neurons, reward rounds) was asked for. */
  onceStarted: false,
};

/** Mounted hooks, told about every change. `key` is set when a parameter changed. */
const listeners = new Set<(key?: string) => void>();

function emit(key?: string) {
  for (const listener of listeners) listener(key);
}

function patchExtra(patch: Partial<LiveExtra>) {
  store.extra = { ...store.extra, ...patch };
  emit();
}

function apply(key: keyof FairValueParams, val: number | null) {
  if (val !== null && Number.isFinite(val) && val > 0) {
    store.params = { ...store.params, [key]: round(key, val) };
    emit(key);
  }
}

// ── SLOW: ICPSwap pool quotes via Candid (~0.5 KB each) ──
async function fetchPoolQuotes() {
  if (Date.now() - store.poolsAt < DEDUPE_MS) return;
  store.poolsAt = Date.now();
  // GOLDAO/ICP ratio
  const goldaoRatio = await getPoolRatio(
    POOLS.GOLDAO_ICP.id,
    POOLS.GOLDAO_ICP.zeroForOne,
  );
  apply("market_ratio", goldaoRatio);

  // OGY/ICP ratio (for OGY price derivation)
  const ogyRatio = await getPoolRatio(
    POOLS.OGY_ICP.id,
    POOLS.OGY_ICP.zeroForOne,
  );
  if (ogyRatio) {
    store.icpswap.ogyPerIcp = ogyRatio;
    // Derive OGY USD immediately if ICP price already available
    const icp = store.icpswap.icpUsd;
    if (icp !== null) {
      apply("price_ogy_usd", icp / ogyRatio);
    }
  }

  // WTN/ICP ratio
  const wtnRatio = await getPoolRatio(
    POOLS.WTN_ICP.id,
    POOLS.WTN_ICP.zeroForOne,
  );
  if (wtnRatio) {
    store.icpswap.wtnPerIcp = wtnRatio;
  }

  // Recalc WTN ICP value if we have both
  const wtn = store.icpswap.wtnTotal;
  const wtnRate = store.icpswap.wtnPerIcp;
  if (wtn !== null && wtnRate !== null && wtnRate > 0) {
    patchExtra({ wtnIcp: wtn / wtnRate });
  }
}

// ── ONE-TIME: WTN neurons (4 neurons, no polling) ──
async function fetchWTN(): Promise<number> {
  let wtnTotal = 0;
  try {
    const results = await Promise.all(
      API.WTN_NEURONS.map(async (url) => {
        const res = await fetch(url);
        if (!res.ok) return { wtn: 0, vp: 0 };
        const data: SnsNeuronResponse = await res.json();
        const wtn = (data.stake_e8s + data.total_maturity_e8s_equivalent) / 1e8;
        // VP: use voting_power if available, otherwise estimate from
        // stake + dissolve delay + age (WTN config: max DD 3y +100%,
        // max age 3y +100%)
        let vp = 0;
        if (data.voting_power) {
          vp = data.voting_power / 1e8;
        } else if (data.dissolve_delay_seconds != null) {
          const WTN_MAX_DD = 3 * 365.25 * 24 * 3600;
          const WTN_MAX_AGE = 3 * 365.25 * 24 * 3600;
          const ddB =
            1 + Math.min((data.dissolve_delay_seconds ?? 0) / WTN_MAX_DD, 1);
          const ageB = 1 + Math.min((data.age_seconds ?? 0) / WTN_MAX_AGE, 1);
          vp = wtn * ddB * ageB;
        }
        return { wtn, vp };
      }),
    );
    const total = Math.round(results.reduce((a, b) => a + b.wtn, 0));
    const totalVp = results.reduce((a, b) => a + b.vp, 0);
    wtnTotal = total;
    store.icpswap.wtnTotal = total;
    patchExtra({ wtnTotal: total, wtnVp: totalVp });
    // Calc ICP value if price already available
    const wtnRate = store.icpswap.wtnPerIcp;
    if (wtnRate !== null && wtnRate > 0) {
      patchExtra({ wtnIcp: total / wtnRate });
    }
  } catch (_) {
    /* default */
  }
  return wtnTotal;
}

// ── ONE-TIME: GOLDAO supply (no polling) ──
const ORIGINAL_SUPPLY = 1_000_000_000;
async function fetchSupply() {
  try {
    const res = await fetch(API.GOLDAO_SNS_INFO);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: { total_supply_e8s: number } = await res.json();
    const supply = Math.round(data.total_supply_e8s / 1e8);
    const burned = ORIGINAL_SUPPLY - supply;
    patchExtra({ supply, totalBurned: burned });
  } catch (_) {
    /* default */
  }
}

// ── ONE-TIME: NNS neuron stake + maturity via icp_neuron canister ──
async function fetchIcpNeurons() {
  const totals = await fetchIcpNeuronTotals();
  if (totals === null) return;
  apply("icp_staked", Math.round(totals.staked));
  store.live.icpStaked = totals.staked;
  patchExtra({
    icpStaked: totals.staked,
    icpMaturity: totals.maturity,
  });
}

// ── ONE-TIME: Protocol rewards (WTN + ORIGYN partnership) ──
async function fetchProtocolRewards(wtnTotal: number) {
  try {
    if (wtnTotal <= 0) return;
    const protoData = await fetchProtocolRewardsData();
    const wtnPerIcp = store.icpswap.wtnPerIcp ?? 0;
    const ogyPerIcp = store.icpswap.ogyPerIcp ?? 0;

    // WTN rewards
    const wtn = calcWtnRewards(
      protoData.wtnAnnualMaturity,
      wtnTotal,
      protoData.totalWtnVp,
      wtnPerIcp,
    );
    apply("wtn_icp_annual", Math.round(wtn.totalIcpAnnual));

    // ORIGYN partnership: use live data from refs (fall back to defaults)
    const lr = store.live;
    const icpGross = lr.icpStaked * (lr.nnsApy / 100);
    const icpPool = icpGross * (lr.pctStakers / 100);
    const gldtPool = icpGross * (lr.pctGldt / 100);
    const ogyPool = 0; // OGY staking pool fed separately
    const goldaoEligible =
      lr.goldaoEligible > 0 ? lr.goldaoEligible : 248_854_757;

    const origyn = calcOrigynPartnership(
      icpPool,
      gldtPool,
      wtn.totalIcpAnnual,
      ogyPool,
      goldaoEligible,
      ogyPerIcp,
      PROTO_DEFAULTS.gdOgyVp,
      protoData.totalOgyVp,
    );
    apply("origyn_ogy_icp_annual", Math.round(origyn.gdOgyAsIcp));
  } catch {
    /* defaults stay at 0 */
  }
}

// ── ONE-TIME: Maturity data from sns_rewards canister ──
async function fetchCanisterRounds() {
  const data = await fetchRewardsMaturity();
  if (!data) return;
  patchExtra({ rewardRounds: data });
}

// ── FAST: lightweight APIs ──
async function fetchLight() {
  if (Date.now() - store.lightAt < DEDUPE_MS) return;
  store.lightAt = Date.now();
  // 1 — Eligible GOLDAO + Members
  try {
    const res = await fetch(API.DISSOLVE);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const groups: DissolveGroup[] = await res.json();
    const max = groups.find((g) =>
      g.dissolve_delay_group.includes("max delay"),
    );
    if (max) {
      apply("goldao_eligible", Math.round(max.total_stake));
      store.live.goldaoEligible = Math.round(max.total_stake);
      patchExtra({ members: max.unique_owners });
    }
    // Without the dissolved group the split would be wrong, so nothing is shown.
    const dissolved = groups.find((g) =>
      g.dissolve_delay_group.includes("(dissolved)"),
    )?.total_stake;
    const staked = groups.reduce((sum, g) => sum + g.total_stake, 0);
    if (dissolved !== undefined && Number.isFinite(staked)) {
      patchExtra({
        goldaoLocked: staked - dissolved,
        goldaoDissolved: dissolved,
      });
    }
  } catch (_) {
    /* default */
  }

  // 2 — ICP price USD (Binance + Coinbase)
  let binanceIcp: number | null = null;
  let coinbaseIcp: number | null = null;

  try {
    const res = await fetch(API.BINANCE);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: { price: string } = await res.json();
    binanceIcp = validNum(Number.parseFloat(data.price));
  } catch (_) {
    /* fallback */
  }

  try {
    const res = await fetch(API.COINBASE_ICP);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: { data: { amount: string } } = await res.json();
    coinbaseIcp = validNum(Number.parseFloat(data.data.amount));
  } catch (_) {
    /* fallback */
  }

  const icpUsd = avg(binanceIcp, coinbaseIcp);
  store.icpswap.icpUsd = icpUsd;
  apply("price_icp_usd", icpUsd);

  // 3 — OGY price (ICPSwap-derived: OGY/ICP × ICP/USD)
  let icpswapOgyUsd: number | null = null;
  const ogyPerIcp = store.icpswap.ogyPerIcp;
  if (ogyPerIcp !== null && icpUsd !== null) {
    icpswapOgyUsd = icpUsd / ogyPerIcp;
  }
  apply("price_ogy_usd", icpswapOgyUsd);

  // 4 — OGY neuron (stake + maturity)
  try {
    const res = await fetch(API.OGY_NEURON);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: SnsNeuronResponse = await res.json();
    const total = (data.stake_e8s + data.total_maturity_e8s_equivalent) / 1e8;
    apply("ogy_staked", Math.round(total));
  } catch (_) {
    /* default */
  }

  // 5 — GOLDAO proposals (active + total)
  try {
    const res = await fetch(API.GOLDAO_PROPOSALS);
    if (res.ok) {
      const body = await res.json();
      const proposals: SNSProposalsResponse["data"] = Array.isArray(body)
        ? body
        : (body.data ?? []);
      if (proposals.length > 0) {
        const total = Math.max(...proposals.map((p) => Number(p.id)));
        const active = proposals.filter(
          (p) => p.decided_timestamp_seconds === 0,
        ).length;
        patchExtra({
          proposalsActive: active,
          proposalsTotal: total,
        });
      }
    }
  } catch (_) {
    /* default */
  }
}

/** Data read once per visit, the first time any page needs it. */
function loadOnce() {
  if (store.onceStarted) return;
  store.onceStarted = true;
  // WTN ICP calc needs both wtnTotal (fetchWTN) and wtnPerIcp (fetchPoolQuotes)
  void Promise.all([fetchWTN(), fetchPoolQuotes()]).then(([wtn]) =>
    fetchProtocolRewards(wtn),
  );
  void fetchSupply();
  void fetchIcpNeurons();
  void fetchCanisterRounds();
}

/**
 * Live data for a page. `everyMs` is how often the light APIs are read while the page is open;
 * the pool quotes are read at least every POLL.SLOW.
 */
export function useLiveData(everyMs: number = POLL.FAST): LiveData {
  const [params, setParams] = useState(store.params);
  const [extra, setExtra] = useState(store.extra);
  const [flash, setFlash] = useState<Set<string>>(new Set());

  useEffect(() => {
    const flashTimers = new Set<ReturnType<typeof setTimeout>>();
    const listener = (key?: string) => {
      setParams(store.params);
      setExtra(store.extra);
      if (!key) return;
      setFlash((prev) => new Set(prev).add(key));
      const t = setTimeout(() => {
        flashTimers.delete(t);
        setFlash((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }, 1500);
      flashTimers.add(t);
    };
    listeners.add(listener);
    // Values that arrived between the first render and this effect.
    listener();

    loadOnce();
    const stopLight = pollWhileVisible(fetchLight, everyMs, store.lightAt);
    const stopPools = pollWhileVisible(
      fetchPoolQuotes,
      Math.max(everyMs, POLL.SLOW),
      store.poolsAt,
    );
    return () => {
      listeners.delete(listener);
      stopLight();
      stopPools();
      for (const t of flashTimers) clearTimeout(t);
    };
  }, [everyMs]);

  return { params, flash, extra };
}
