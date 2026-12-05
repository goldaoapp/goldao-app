import { Principal } from "@icp-sdk/core/principal";
import { describe, expect, it } from "vitest";
import type { OfferView, Side } from "../backend";

const SELL_GOLDAO = "sellGoldao" as Side;
const SELL_ICP = "sellIcp" as Side;
import {
  activityLabel,
  afterReleaseFee,
  cooldownMinutes,
  deltaVsSwap,
  fmtAmount,
  fmtAmountExact,
  fmtBps,
  fmtMore,
  fmtRate,
  icpBlockUrl,
  isPending,
  isTradable,
  isUnbounded,
  needsAdvance,
  netRateOf,
  rateOf,
  statusInfo,
  swapDirection,
  swapFeeOf,
  takerLegs,
  takerReceives,
  timeLeft,
} from "../lib/defi-format";

const E8S = 100_000_000n;
const NS = 1_000_000n;
const NOW = 1_700_000_000_000;

function offer(over: Partial<OfferView> = {}): OfferView {
  return {
    id: 1n,
    maker: Principal.fromText("aaaaa-aa"),
    status: { __kind__: "Open", Open: null },
    askAmount: 260n * E8S,
    expiresAt: BigInt(NOW + 3_600_000) * NS,
    createdAt: BigInt(NOW) * NS,
    side: SELL_GOLDAO,
    sellAmount: 100_000n * E8S,
    acceptAfter: 0n,
    ...over,
  };
}

describe("fmtAmount", () => {
  it("rounds down, groups thousands and trims zeros", () => {
    expect(fmtAmount(100_000n * E8S, "GOLDAO")).toBe("100,000");
    expect(fmtAmount(12_345_678_999n, "GOLDAO")).toBe("123.45");
    expect(fmtAmount(5n * E8S + 99_999n, "GOLDAO")).toBe("5");
    expect(fmtAmount(10_000_000n, "ICP")).toBe("0.1");
    expect(fmtAmount(123_456_789n, "ICP")).toBe("1.2345");
    expect(fmtAmount(0n, "ICP")).toBe("0");
  });
});

describe("offer maths", () => {
  it("rates in GOLDAO per ICP whatever the side", () => {
    expect(fmtRate(rateOf(offer()))).toBe("384.6");
    const sellIcp = offer({
      side: SELL_ICP,
      sellAmount: 260n * E8S,
      askAmount: 100_000n * E8S,
    });
    expect(fmtRate(rateOf(sellIcp))).toBe("384.6");
  });

  it("shows what the taker pays and gets", () => {
    const buy = takerLegs(offer());
    expect(buy.get).toEqual({ asset: "GOLDAO", amount: 100_000n * E8S });
    expect(buy.pay).toEqual({ asset: "ICP", amount: 260n * E8S });
    const sell = takerLegs(
      offer({
        side: SELL_ICP,
        sellAmount: 260n * E8S,
        askAmount: 100_000n * E8S,
      }),
    );
    expect(sell.get.asset).toBe("ICP");
    expect(sell.pay.asset).toBe("GOLDAO");
  });

  it("compares with the swap output", () => {
    expect(deltaVsSwap(110n, 100n)).toBeCloseTo(10);
    expect(deltaVsSwap(90n, 100n)).toBeCloseTo(-10);
    expect(deltaVsSwap(100n, null)).toBeNull();
    expect(deltaVsSwap(100n, 0n)).toBeNull();
    expect(fmtMore(6.94)).toBe("+6.9% more");
    expect(fmtMore(-3)).toBe("3.0% less");
    expect(fmtMore(0.02)).toBe("same");
    expect(fmtMore(-0.04)).toBe("same");
  });

  it("asks the pool in the right direction", () => {
    expect(swapDirection("ICP")).toBe(true);
    expect(swapDirection("GOLDAO")).toBe(false);
  });
});

describe("time", () => {
  it("formats the time left", () => {
    const at = (ms: number) => BigInt(NOW + ms) * NS;
    expect(timeLeft(at(-1000), NOW)).toBe("Expired");
    expect(timeLeft(at(30_000), NOW)).toBe("1m");
    expect(timeLeft(at(35 * 60_000), NOW)).toBe("35m");
    expect(timeLeft(at(20 * 3_600_000), NOW)).toBe("20h");
    expect(timeLeft(at((6 * 24 + 4) * 3_600_000), NOW)).toBe("6d 4h");
  });

  it("counts the waiting minutes after a failed accept", () => {
    expect(cooldownMinutes(0n, NOW)).toBe(0);
    expect(cooldownMinutes(BigInt(NOW - 1) * NS, NOW)).toBe(0);
    expect(cooldownMinutes(BigInt(NOW + 61_000) * NS, NOW)).toBe(2);
  });

  it("only open, live, non waiting offers can be taken", () => {
    expect(isTradable(offer(), NOW)).toBe(true);
    expect(isTradable(offer({ expiresAt: BigInt(NOW - 1) * NS }), NOW)).toBe(
      false,
    );
    expect(
      isTradable(offer({ acceptAfter: BigInt(NOW + 5000) * NS }), NOW),
    ).toBe(false);
    expect(
      isTradable(offer({ status: { __kind__: "Paid", Paid: null } }), NOW),
    ).toBe(false);
  });
});

describe("activity", () => {
  it("labels known codes and tidies unknown ones", () => {
    expect(activityLabel("accept_failed")).toBe("Accept failed");
    expect(activityLabel("some_new_code")).toBe("Some new code");
  });
});

describe("status", () => {
  it("has a plain label for every status", () => {
    const kinds = [
      { __kind__: "Creating", Creating: null },
      { __kind__: "Open", Open: null },
      { __kind__: "Locked", Locked: null },
      { __kind__: "Paid", Paid: null },
      { __kind__: "Refunding", Refunding: null },
    ] as const;
    for (const s of kinds)
      expect(statusInfo(s).label.length).toBeGreaterThan(0);
    expect(statusInfo({ __kind__: "Paid", Paid: null }).label).toBe("Settling");
    expect(isPending({ __kind__: "Paid", Paid: null })).toBe(true);
    expect(isPending({ __kind__: "Open", Open: null })).toBe(false);
  });

  it("does not promise that funds are never at risk", () => {
    const texts = ["Creating", "Locked", "Paid", "Refunding"].map(
      (k) => statusInfo({ __kind__: k, [k]: null } as never).help,
    );
    for (const t of texts) expect(t.toLowerCase()).not.toContain("never");
  });
});

describe("needsAdvance", () => {
  it("is true for pending transfers and for an open offer past its expiry", () => {
    const st = (k: string) => ({ __kind__: k, [k]: null }) as never;
    for (const k of ["Creating", "Locked", "Paid", "Refunding"]) {
      expect(needsAdvance(offer({ status: st(k) }), NOW)).toBe(true);
    }
    expect(
      needsAdvance(
        offer({ status: st("Open"), expiresAt: BigInt(NOW - 1) * NS }),
        NOW,
      ),
    ).toBe(true);
  });
  it("is false for an open offer still in time and for closed offers", () => {
    const st = (k: string) => ({ __kind__: k, [k]: null }) as never;
    expect(
      needsAdvance(
        offer({ status: st("Open"), expiresAt: BigInt(NOW + 60_000) * NS }),
        NOW,
      ),
    ).toBe(false);
    expect(needsAdvance(offer({ status: st("Completed") }), NOW)).toBe(false);
    expect(needsAdvance(offer({ status: st("NeedsReview") }), NOW)).toBe(false);
  });
  it("leaves a deposit to its maker and a payment to its taker", () => {
    const st = (k: string) => ({ __kind__: k, [k]: null }) as never;
    const maker = "aaaaa-aa";
    const taker = Principal.fromText("2vxsx-fae");
    const other = "rrkah-fqaaa-aaaaa-aaaaq-cai";
    expect(needsAdvance(offer({ status: st("Creating") }), NOW, maker)).toBe(
      true,
    );
    expect(needsAdvance(offer({ status: st("Creating") }), NOW, other)).toBe(
      false,
    );
    const locked = offer({ status: st("Locked"), taker });
    expect(needsAdvance(locked, NOW, taker.toText())).toBe(true);
    expect(needsAdvance(locked, NOW, maker)).toBe(false);
    expect(needsAdvance(offer({ status: st("Paid"), taker }), NOW, other)).toBe(
      true,
    );
  });
});

describe("afterReleaseFee", () => {
  it("takes the fee off the amount and never goes below zero", () => {
    expect(afterReleaseFee(1000n * E8S, 1_000_000_000n)).toBe(990n * E8S);
    expect(afterReleaseFee(5n, 10n)).toBe(0n);
  });
});

describe("no expiry, no maximum and explorer link", () => {
  it("shows an offer that expires in a century as having no expiry", () => {
    const far = BigInt(NOW + 100 * 365 * 86_400_000) * NS;
    expect(timeLeft(far, NOW)).toBe("No expiry");
    expect(timeLeft(BigInt(NOW + 3_600_000) * NS, NOW)).toBe("1h");
  });
  it("tells a huge maximum from a real one", () => {
    expect(isUnbounded(10n ** 20n)).toBe(true);
    expect(isUnbounded(5_000n * E8S)).toBe(false);
  });
  it("builds the official explorer link from the block index", () => {
    expect(icpBlockUrl(40829189n)).toBe(
      "https://dashboard.internetcomputer.org/tokens/tx/40829189",
    );
  });
});

describe("swap fee", () => {
  it("takes basis points of the amount and waives it when it does not cover the ledger fee", () => {
    const GOLDAO_FEE = 1_000_000_000n;
    expect(swapFeeOf(1000n * E8S, GOLDAO_FEE, 30n)).toBe(0n);
    expect(swapFeeOf(5000n * E8S, GOLDAO_FEE, 30n)).toBe(15n * E8S);
    expect(takerReceives(5000n * E8S, GOLDAO_FEE, 30n)).toBe(4975n * E8S);
    expect(takerReceives(1000n * E8S, GOLDAO_FEE, 30n)).toBe(990n * E8S);
    expect(takerReceives(10n * E8S, 10_000n, 30n)).toBe(996_990_000n);
    expect(takerReceives(5000n * E8S, GOLDAO_FEE, 0n)).toBe(4990n * E8S);
  });
  it("formats basis points as a percentage", () => {
    expect(fmtBps(30n)).toBe("0.3%");
    expect(fmtBps(25n)).toBe("0.25%");
    expect(fmtBps(100n)).toBe("1%");
    expect(fmtBps(0n)).toBe("0%");
  });
});

describe("exact amounts and net rates", () => {
  it("keeps every decimal of an amount that leaves the wallet", () => {
    expect(fmtAmountExact(100_000_999_999n)).toBe("1,000.00999999");
    expect(fmtAmountExact(1000n * E8S)).toBe("1,000");
    expect(fmtAmountExact(1n)).toBe("0.00000001");
  });
  it("counts every fee in the rate the taker really gets or pays", () => {
    const fees = { GOLDAO: 1_000_000_000n, ICP: 10_000n };
    // Buying 1,000 GOLDAO for 2.5 ICP: 990 GOLDAO arrive for 2.5002 ICP spent.
    const buy = {
      side: "sellGoldao",
      sellAmount: 1000n * E8S,
      askAmount: 250_000_000n,
    } as never;
    expect(netRateOf(buy, fees, 30n)).toBeCloseTo(990 / 2.5002, 6);
    // Selling 1,000 GOLDAO for 2.5 ICP: 1,020 GOLDAO spent for 2.4924 ICP received.
    const sell = {
      side: "sellIcp",
      sellAmount: 250_000_000n,
      askAmount: 1000n * E8S,
    } as never;
    expect(netRateOf(sell, fees, 30n)).toBeCloseTo(1020 / 2.4924, 6);
  });
});
