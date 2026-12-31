import { describe, expect, it } from "vitest";
import type { Side } from "../backend";
import {
  halfPart,
  partAsk,
  partProblem,
  partSwapFee,
  smallestPart,
} from "../lib/defi-parts";
import { parseTyped } from "../lib/defi-wallet";

const E8S = 100_000_000n;
const base = {
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  askAmount: 3n * E8S + 7n,
  filled: 0n,
  minPart: 100n * E8S,
};

describe("amounts of a part", () => {
  it("adds up to exactly the ask and the swap fee, however the offer is cut", () => {
    let filled = 0n;
    let paid = 0n;
    let fee = 0n;
    // Large enough to pay the swap fee.
    const whole = { ...base, sellAmount: 10_000n * E8S };
    for (const take of [3_333n, 1_000n, 2_500n, 3_167n].map((n) => n * E8S)) {
      const o = { ...whole, filled };
      paid += partAsk(o, take);
      fee += partSwapFee(o, take, 50n);
      filled += take;
    }
    expect(filled).toBe(whole.sellAmount);
    expect(paid).toBe(whole.askAmount);
    expect(fee).toBe((whole.sellAmount * 50n) / 10_000n);
  });

  it("keeps each part and what is left above the minimum", () => {
    expect(partProblem(base, 100n * E8S)).toBeNull();
    expect(partProblem(base, 1000n * E8S)).toBeNull();
    expect(partProblem(base, 99n * E8S)).not.toBeNull();
    expect(partProblem(base, 901n * E8S)).not.toBeNull();
    expect(partProblem(base, 1001n * E8S)).not.toBeNull();
  });

  it("offers only all that is left when it cannot be split", () => {
    const o = { ...base, filled: 850n * E8S };
    expect(smallestPart(o)).toBe(150n * E8S);
    expect(halfPart(o)).toBe(150n * E8S);
    expect(halfPart(base)).toBe(500n * E8S);
  });

  it("reads a decimal comma and refuses what could be a thousands separator", () => {
    expect(parseTyped("12,5")).toBe(1_250_000_000n);
    expect(parseTyped("12.5")).toBe(1_250_000_000n);
    expect(parseTyped("12,500")).toBeNull();
    expect(parseTyped("1,234.5")).toBeNull();
  });
});
