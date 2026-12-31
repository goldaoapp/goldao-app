import { Principal } from "@icp-sdk/core/principal";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OfferView, StatusView } from "../../backend";

const E8S = 100_000_000n;
const NS = 1_000_000n;
const ME = Principal.fromText("aaaaa-aa");
const OTHER = Principal.anonymous();

vi.mock("../../backend", () => ({
  Side: { sellIcp: "sellIcp", sellGoldao: "sellGoldao" },
}));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    isAuthenticated: true,
    login: vi.fn(),
    principalId: ME.toText(),
  }),
}));

function offer(
  id: number,
  side: string,
  sell: bigint,
  ask: bigint,
  kind: string,
  maker = ME,
): OfferView {
  return {
    id: BigInt(id),
    maker,
    status: { __kind__: kind, [kind]: null } as unknown as StatusView,
    side: side as never,
    sellAmount: sell,
    askAmount: ask,
    expiresAt: BigInt(Date.now() + 6 * 86_400_000) * NS,
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
    createdAt: BigInt(Date.now()) * NS,
  };
}

const mine = [
  offer(1, "sellGoldao", 1_089n * E8S, (28n * E8S) / 10n, "Open"),
  offer(3, "sellIcp", 2n * E8S, 772n * E8S, "Completed"),
  offer(4, "sellGoldao", 500n * E8S, 1n * E8S, "Cancelled"),
  offer(5, "sellIcp", 1n * E8S, 380n * E8S, "Locked", OTHER),
];
const bought = {
  offerId: 2n,
  n: 1n,
  at: BigInt(Date.now()) * NS,
  side: "sellGoldao",
  goldao: 7_600n * E8S,
  icp: 20n * E8S,
  askBlock: 1n,
  payoutBlock: 2n,
};
let fills: unknown[] | undefined = [bought];
vi.mock("./useDefi", () => ({
  useMyFills: () => ({ data: fills }),
  useMyOffers: () => ({ data: mine, isLoading: false, isError: false }),
  useNow: () => Date.now(),
}));

import MyOffers from "./MyOffers";

afterEach(cleanup);
const rows = () => screen.queryAllByRole("listitem");

describe("MyOffers", () => {
  it("shows a buyer the amounts of their part while it is being paid", () => {
    mine.push({
      ...offer(6, "sellGoldao", 10_000n * E8S, 50n * E8S, "Locked", OTHER),
      part: { sell: 1_000n * E8S, ask: 5n * E8S } as never,
    });
    render(<MyOffers />);
    expect(
      rows().some((r) => r.textContent?.includes("Buy 1,000 GOLDAO for 5 ICP")),
    ).toBe(true);
    mine.pop();
  });

  it("lists own sales while the purchases are being read", () => {
    fills = undefined;
    render(<MyOffers />);
    fireEvent.click(screen.getByRole("button", { name: /Completed/ }));
    expect(screen.getByText("Loading your purchases…")).toBeTruthy();
    // The line of the notice and the own offer that is completed.
    expect(rows().length).toBe(2);
    fills = [bought];
  });

  it("shows open offers and trades still moving first, with the count of each filter", () => {
    render(
      <MyOffers
        action={(o) => <button type="button">cancel {o.id.toString()}</button>}
      />,
    );
    expect(rows().length).toBe(2);
    expect(screen.getByRole("button", { name: /Open\s*2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Completed\s*2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancelled\s*1/ })).toBeTruthy();
    expect(screen.getByText("cancel 1")).toBeTruthy();
    expect(screen.queryByText(/Maker|Taker/)).toBeNull();
  });

  it("tells each offer from the side of the person", () => {
    render(<MyOffers />);
    // Own offer that sells GOLDAO.
    expect(rows()[0].textContent).toContain("Sell 1,089 GOLDAO for 2.8 ICP");
    // Took an offer that sells ICP: the person sells GOLDAO.
    expect(rows()[1].textContent).toContain("Sell 380 GOLDAO for 1 ICP");
    fireEvent.click(screen.getByRole("button", { name: /Completed/ }));
    const done = rows().map((r) => r.textContent ?? "");
    // Took an offer that sells GOLDAO: bought. Own offer that sells ICP: bought.
    expect(done.some((t) => t.includes("Bought 7,600 GOLDAO for 20 ICP"))).toBe(
      true,
    );
    expect(done.some((t) => t.includes("Bought 772 GOLDAO for 2 ICP"))).toBe(
      true,
    );
  });

  it("shows the cancelled offers alone", () => {
    render(<MyOffers />);
    fireEvent.click(screen.getByRole("button", { name: /Cancelled/ }));
    expect(rows().length).toBe(1);
    expect(rows()[0].textContent).toContain("Sell 500 GOLDAO for 1 ICP");
  });
});
