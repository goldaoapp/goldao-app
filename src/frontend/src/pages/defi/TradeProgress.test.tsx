import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TradeProgress from "./TradeProgress";

const STEPS = ["Checking", "Authorizing", "Paying"] as const;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Width of the bar in percent, read from the indicator. */
const width = () => {
  const bar = screen.getByRole("progressbar").firstElementChild as HTMLElement;
  return 100 - Number(bar.style.transform.match(/-?([\d.]+)%/)?.[1] ?? 100);
};

describe("TradeProgress", () => {
  it("keeps moving inside a step and never goes back", () => {
    vi.useFakeTimers();
    const view = render(<TradeProgress steps={STEPS} current={0} />);
    const start = width();
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    const later = width();
    expect(later).toBeGreaterThan(start);
    view.rerender(<TradeProgress steps={STEPS} current={1} />);
    expect(width()).toBeGreaterThanOrEqual(later);
    expect(screen.getByText("Step 2 of 3 · Authorizing")).toBeTruthy();
  });

  it("does not reach the end before the last step is done", () => {
    vi.useFakeTimers();
    render(<TradeProgress steps={STEPS} current={2} />);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(width()).toBeLessThan(100);
    expect(width()).toBeGreaterThan(90);
  });
});
