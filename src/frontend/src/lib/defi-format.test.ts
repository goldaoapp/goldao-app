import { describe, expect, it } from "vitest";
import type { OfferView } from "../backend";
import {
  afterTakerFees,
  fmtDeltaShort,
  fmtRate,
  lastTradeRate,
  mergeOfferPages,
  priceAtOrBelow,
  spreadPercent,
} from "./defi-format";

const E8S = 100_000_000n;

function offer(
  id: bigint,
  side: "sellGoldao" | "sellIcp",
  sell: bigint,
  ask: bigint,
): OfferView {
  return {
    id,
    side,
    sellAmount: sell * E8S,
    askAmount: ask * E8S,
  } as OfferView;
}

describe("fmtDeltaShort", () => {
  it("adds a plus when it gives more and a minus sign when it gives less", () => {
    expect(fmtDeltaShort(1.54)).toBe("+1.5%");
    expect(fmtDeltaShort(-8.82)).toBe("−8.8%");
  });
  it("shows no sign for a difference that rounds to zero", () => {
    expect(fmtDeltaShort(0.02)).toBe("0.0%");
    expect(fmtDeltaShort(-0.04)).toBe("0.0%");
  });
});

describe("priceAtOrBelow", () => {
  const ask = offer(1n, "sellGoldao", 100_000n, 260n);
  const bidLow = offer(2n, "sellIcp", 100n, 50_000n);
  const bidHigh = offer(3n, "sellIcp", 100n, 30_000n);
  it("tells when the first price is not above the second", () => {
    // ask 0.0026, bidLow 0.002, bidHigh 0.0033
    expect(priceAtOrBelow(ask, bidLow)).toBe(false);
    expect(priceAtOrBelow(ask, bidHigh)).toBe(true);
    expect(priceAtOrBelow(ask, ask)).toBe(true);
  });
});

describe("spreadPercent", () => {
  it("is the gap over the buy price", () => {
    const ask = offer(1n, "sellGoldao", 100_000n, 260n);
    const bid = offer(2n, "sellIcp", 100n, 50_000n);
    expect(spreadPercent(ask, bid)).toBeCloseTo(30, 5);
  });
});

describe("lastTradeRate", () => {
  it("uses the newest trade, which is the last one of the list", () => {
    const trades = [
      { goldao: 1000n * E8S, icp: 2n * E8S },
      { goldao: 1000n * E8S, icp: 3n * E8S },
    ];
    expect(lastTradeRate(trades)).toBeCloseTo(333.333, 2);
  });
  it("is null with no trades", () => {
    expect(lastTradeRate([])).toBeNull();
  });
});

describe("mergeOfferPages", () => {
  const o = (id: bigint) => offer(id, "sellGoldao", 1n, 1n);
  it("joins pages in order, drops repeats and cuts to the limit", () => {
    const merged = mergeOfferPages(
      [
        [o(1n), o(2n)],
        [o(2n), o(3n), o(4n)],
      ],
      3,
    );
    expect(merged.map((x) => x.id)).toEqual([1n, 2n, 3n]);
  });
  it("accepts missing pages", () => {
    expect(mergeOfferPages([[], [o(1n)]], 10).length).toBe(1);
  });
});

describe("fmtRate", () => {
  it("shows one decimal below 1,000 and whole numbers with a separator above", () => {
    expect(fmtRate(392.24)).toBe("392.2");
    expect(fmtRate(1234.6)).toBe("1,235");
  });
});

describe("afterTakerFees", () => {
  it("lowers the amount by the taker's two fees", () => {
    expect(afterTakerFees(1000n, 10_000n, 100n)).toBe(980n);
  });
  it("keeps the amount when nothing is paid", () => {
    expect(afterTakerFees(1000n, 0n, 0n)).toBe(1000n);
  });
});
