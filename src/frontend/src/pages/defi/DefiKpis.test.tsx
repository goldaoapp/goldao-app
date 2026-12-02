import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DefiKpis from "./DefiKpis";

const E8S = 100_000_000n;

vi.mock("./useDefi", () => ({
  useDefiSummary: () => ({
    data: {
      openOffers: 3n,
      openGoldao: 5_000n * E8S,
      openIcp: 12n * E8S,
      icp7d: 4n * E8S,
      goldao7d: 1_500n * E8S,
    },
  }),
  useSwapPrice: () => ({ data: 0.0027 }),
  useRecentTrades: () => ({
    data: [
      { goldao: 1000n * E8S, icp: 2n * E8S },
      { goldao: 1000n * E8S, icp: 3n * E8S },
    ],
  }),
}));

afterEach(cleanup);

describe("DefiKpis", () => {
  it("shows ICPSwap and the last trade price in the price card", () => {
    render(<DefiKpis />);
    expect(screen.getAllByText("0.00270").length).toBeGreaterThan(0);
    expect(screen.getAllByText("0.00300").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Last trade").length).toBeGreaterThan(0);
  });
});
