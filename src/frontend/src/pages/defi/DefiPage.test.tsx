import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfferView, Side } from "../../backend";

const E8S = 100_000_000n;
const NOW = Date.now();
const NS = 1_000_000n;
const ME = Principal.fromText("aaaaa-aa");
const OTHER = Principal.anonymous();

function offer(
  id: number,
  side: "sellGoldao" | "sellIcp",
  sell: bigint,
  ask: bigint,
  maker = OTHER,
): OfferView {
  return {
    id: BigInt(id),
    maker,
    status: { __kind__: "Open", Open: null },
    side: side as Side,
    sellAmount: sell,
    askAmount: ask,
    expiresAt: BigInt(NOW + 7 * 86_400_000) * NS,
    createdAt: BigInt(NOW) * NS,
  };
}

// Twelve offers that sell GOLDAO. Offer 3 has a worse rate than offer 1, but it is large and gives
// the most compared with ICPSwap.
const asks: OfferView[] = [
  offer(1, "sellGoldao", 3_840n * E8S, 10n * E8S),
  offer(3, "sellGoldao", 18_925n * E8S, 50n * E8S),
  ...Array.from({ length: 10 }, (_, i) =>
    offer(10 + i, "sellGoldao", BigInt(3_600 - i * 10) * E8S, 10n * E8S),
  ),
];
const bids: OfferView[] = [
  offer(20, "sellIcp", 1_000n * E8S, 375_000n * E8S),
  offer(21, "sellIcp", 20n * E8S, 7_644n * E8S),
  offer(22, "sellIcp", (28n * E8S) / 10n, 1_112n * E8S, ME),
];
// What ICPSwap gives for the payment of each offer.
const quotes: Record<string, bigint | null> = {
  "1": 3_900n * E8S,
  "3": 18_000n * E8S,
  "20": 900n * E8S,
  "21": 19n * E8S,
  "22": (27n * E8S) / 10n,
};

const accept = vi.fn();
const login = vi.fn();
let mine: OfferView[] = [];

vi.mock("../../backend", () => ({
  PauseReason: { admin: "admin", none: "none", badFee: "badFee" },
  Side: { sellIcp: "sellIcp", sellGoldao: "sellGoldao" },
}));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    principalId: ME.toText(),
    isAuthenticated: true,
    isAdmin: false,
    isLoading: false,
    login,
    renewShort: vi.fn(),
    sessionEndsAt: null,
  }),
}));
vi.mock("./useDefi", () => ({
  useNow: () => NOW,
  useDefiConfig: () => ({
    data: {
      swapFeeBps: 50n,
      enforceCanister: false,
      pause: "none",
      ledgersChecked: true,
    },
    isError: false,
  }),
  useIsProduction: () => ({ data: true }),
  useMyOffers: () => ({ data: mine }),
  useDefiSummary: () => ({
    data: { icp7d: (17n * E8S) / 10n, goldao7d: 640n * E8S },
  }),
  useOpenOffers: (side: string) => {
    const list = side === "sellGoldao" ? asks : bids;
    return {
      offers: list,
      total: list.length,
      isLoading: false,
      isError: false,
    };
  },
  useSwapQuotes: (list: OfferView[]) =>
    list.map((o) => quotes[o.id.toString()] ?? null),
  useSwapQuoteState: (o: OfferView) => ({
    quote: quotes[o.id.toString()] ?? null,
    loading: false,
  }),
  useSwapPrice: () => ({ data: 397.3 }),
  useRecentTrades: () => ({
    data: [{ goldao: 3_714n * E8S, icp: 10n * E8S }],
  }),
  useWatchedOffer: () => ({ data: undefined, dataUpdatedAt: 0 }),
}));
vi.mock("./useDefiTrade", () => ({
  useAutoAdvance: () => {},
  useAcceptOffer: () => accept,
  useCancelOffer: () => vi.fn(),
  useCreateOffer: () => vi.fn(),
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({
    data: { GOLDAO: 1_000_000n * E8S, ICP: 10_000n * E8S },
  }),
}));
vi.mock("./CreateOfferDialog", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <p>Create offer dialog</p> : null,
}));
vi.mock("./WalletTab", () => ({ default: () => null }));
vi.mock("./TradeHistory", () => ({ default: () => null }));
vi.mock("./MyOffers", () => ({ default: () => null }));
vi.mock("./AdminPanel", () => ({ default: () => null }));
vi.mock("../game/AdminSessionLock", () => ({ AdminSessionLock: () => null }));

import DefiPage from "./DefiPage";

const table = () => screen.getByRole("table", { name: "Order book" });
const rowOf = (text: string) =>
  within(table())
    .getAllByRole("row")
    .find((r) => r.textContent?.includes(text));

beforeEach(() => {
  accept.mockReset();
  mine = [];
});
afterEach(cleanup);

describe("DefiPage market", () => {
  it("shows the title, the volume and the middle of the book", () => {
    render(<DefiPage />);
    expect(screen.getByRole("heading", { name: "DeFi" })).toBeTruthy();
    expect(screen.getByText("Volume 7d")).toBeTruthy();
    expect(screen.getByText("1.7 ICP")).toBeTruthy();
    expect(within(table()).getByText("Last trade")).toBeTruthy();
    expect(within(table()).getByText("371.4")).toBeTruthy();
    expect(within(table()).getByText("397.3")).toBeTruthy();
  });

  it("picks the best offers by the gain over ICPSwap, not by the rate, and leaves out own offers", () => {
    render(<DefiPage />);
    const buy = screen.getByText("Best to buy").closest("div")!.parentElement!;
    expect(buy.textContent).toContain("18,820.37 GOLDAO");
    expect(buy.textContent).toContain("for 50 ICP");
    const sell = screen.getByText("Best to sell").closest("div")!
      .parentElement!;
    expect(sell.textContent).toContain("994.99 ICP");
    expect(sell.textContent).toContain("for 375,000 GOLDAO");
  });

  it("shows ten offers of each side with All, every offer of one side with Buy or Sell", () => {
    render(<DefiPage />);
    const takes = () => within(table()).queryAllByRole("button");
    // 10 asks and 3 bids, one of them own with Cancel.
    expect(takes().length).toBe(13);
    fireEvent.click(
      screen.getByRole("button", { name: "Show only sell offers" }),
    );
    expect(takes().length).toBe(12);
    expect(within(table()).queryByText("Last trade")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Show only buy offers" }),
    );
    expect(takes().length).toBe(3);
    expect(
      within(table()).getByRole("button", { name: "Cancel" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all offers" }));
    expect(takes().length).toBe(13);
  });

  it("opens the accept panel of the best offer from its card", () => {
    render(<DefiPage />);
    const card = screen.getByText("Best to buy").closest("div")!.parentElement!;
    fireEvent.click(within(card).getByRole("button", { name: "Buy" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "#3 Buy GOLDAO" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("18,820.37 GOLDAO")).toBeTruthy();
  });

  it("opens the accept panel of a row of the book", () => {
    render(<DefiPage />);
    const row = rowOf("7,644")!;
    fireEvent.click(within(row).getByRole("button", { name: "Sell" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "#21 Sell GOLDAO" }),
    ).toBeTruthy();
  });

  it("opens the create panel", () => {
    render(<DefiPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create offer" }));
    expect(screen.getByText("Create offer dialog")).toBeTruthy();
  });

  it("says in How it works that the offer is locked while the payment runs", () => {
    render(<DefiPage />);
    expect(
      screen.getByText(/the offer is locked and cannot be cancelled/),
    ).toBeTruthy();
  });
});
