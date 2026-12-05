import { afterEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "./defi-actions";

afterEach(() => vi.useRealTimers());

describe("withTimeout", () => {
  it("returns the result when it comes in time", async () => {
    await expect(withTimeout(Promise.resolve(7), 1_000, 0)).resolves.toBe(7);
  });

  it("returns the fallback when the call fails", async () => {
    await expect(
      withTimeout(Promise.reject(new Error("net")), 1_000, 0),
    ).resolves.toBe(0);
  });

  it("returns the fallback when the call never answers", async () => {
    vi.useFakeTimers();
    const r = withTimeout(new Promise<number>(() => {}), 5_000, 0);
    vi.advanceTimersByTime(5_000);
    await expect(r).resolves.toBe(0);
  });
});
