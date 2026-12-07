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
  useSwapPrice: () => ({ data: 370.4 }),
  useRecentTrades: () => ({
    data: [
      { goldao: 1000n * E8S, icp: 2n * E8S },
      { goldao: 1000n * E8S, icp: 3n * E8S },
    ],
  }),
}));

afterEach(cleanup);

describe("DefiKpis", () => {
  it("shows the volume of the last seven days", () => {
    render(<DefiKpis />);
    expect(screen.getByText("Volume 7d")).toBeTruthy();
    expect(screen.getByText("4 ICP")).toBeTruthy();
    expect(screen.getByText("1,500 GOLDAO")).toBeTruthy();
  });
});
