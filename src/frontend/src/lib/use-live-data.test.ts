import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/icp-neuron", () => ({
  fetchIcpNeuronTotals: vi.fn(async () => ({ staked: 1000, maturity: 10 })),
}));
vi.mock("@/lib/rewards-canister", () => ({
  fetchRewardsMaturity: vi.fn(async () => null),
}));
vi.mock("@/lib/icpswap-quote", () => ({
  getPoolRatio: vi.fn(async () => 400),
}));
vi.mock("@/lib/waterneuron-data", () => ({
  calcWtnRewards: () => ({ totalIcpAnnual: 1 }),
  calcOrigynPartnership: () => ({ gdOgyAsIcp: 1 }),
  fetchProtocolRewardsData: vi.fn(async () => ({
    wtnAnnualMaturity: 1,
    totalWtnVp: 1,
    totalOgyVp: 1,
  })),
  DEFAULTS: { gdOgyVp: 1 },
}));

const fetchMock = vi.fn(async (url: string) => {
  const body = url.includes("binance")
    ? { price: "5" }
    : url.includes("coinbase")
      ? { data: { amount: "5" } }
      : url.includes("dissolve")
        ? [
            {
              dissolve_delay_group: "max delay",
              total_stake: 1,
              unique_owners: 7,
            },
          ]
        : {
            stake_e8s: 0,
            total_maturity_e8s_equivalent: 0,
            total_supply_e8s: 0,
            data: [],
          };
  return { ok: true, json: async () => body } as Response;
});

const binanceCalls = () =>
  fetchMock.mock.calls.filter(([u]) => String(u).includes("binance")).length;

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useLiveData", () => {
  it("shares the data between pages and refetches only when it is older than the period", async () => {
    const { useLiveData } = await import("./use-live-data");
    const home = renderHook(() => useLiveData(5 * 60_000));
    await flush();
    expect(binanceCalls()).toBe(1);
    expect(home.result.current.params.price_icp_usd).toBe(5);
    expect(home.result.current.extra.members).toBe(7);
    home.unmount();

    // Another page opened a minute later sees the values at once and does not ask again yet.
    await flush(60_000);
    const page = renderHook(() => useLiveData(5 * 60_000));
    expect(page.result.current.params.price_icp_usd).toBe(5);
    await flush();
    expect(binanceCalls()).toBe(1);

    // Hidden tab: nothing is fetched, however long it stays hidden.
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush(30 * 60_000);
    expect(binanceCalls()).toBe(1);

    // Back in view with stale data: one fetch at once.
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(binanceCalls()).toBe(2);
    page.unmount();
  });
});
