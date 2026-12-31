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
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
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
let gone: bigint | null = null;
const refreshLaterPages = vi.fn();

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
  useRefreshLaterPages: () => refreshLaterPages,
  useOpenOffers: (side: string) => {
    const list = (side === "sellGoldao" ? asks : bids).filter(
      (o) => o.id !== gone,
    );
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
  useSwapQuoteFor: () => ({ quote: null, loading: false }),
  useFillStatus: () => ({ data: undefined }),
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
  gone = null;
  refreshLaterPages.mockReset();
});
afterEach(cleanup);

const openBook = () =>
  fireEvent.click(screen.getByRole("button", { name: "Full order book" }));
const confirm = () =>
  document.querySelector<HTMLButtonElement>('[data-ocid="defi.swap.confirm"]')!;
const amountField = (asset: string) =>
  screen.getByRole<HTMLInputElement>("textbox", {
    name: `Amount of ${asset} taken from the offer`,
  });

describe("DefiPage market", () => {
  it("shows the title, the volume and the middle of the book", () => {
    render(<DefiPage />);
    expect(screen.getByRole("heading", { name: "DeFi" })).toBeTruthy();
    expect(screen.getByText("Volume 7d")).toBeTruthy();
    expect(screen.getByText("1.7 ICP")).toBeTruthy();
    openBook();
    expect(within(table()).getByText("Last trade")).toBeTruthy();
    expect(within(table()).getByText("371.4")).toBeTruthy();
    expect(within(table()).getByText("397.3")).toBeTruthy();
  });

  it("starts with the offer of the best rate, all of it", () => {
    render(<DefiPage />);
    expect(screen.getByText(/Offer #1 · rate/)).toBeTruthy();
    expect(amountField("GOLDAO").value).toBe("3840");
  });

  it("never replaces the offer shown when it leaves the book", () => {
    const { rerender } = render(<DefiPage />);
    fireEvent.click(screen.getByRole("button", { name: /Offer 3:/ }));
    gone = 3n;
    rerender(<DefiPage />);
    expect(
      screen.getByText("Offer #3 is not available right now."),
    ).toBeTruthy();
    expect(screen.queryByText(/Offer #1 · rate/)).toBeNull();
    expect(confirm().disabled).toBe(true);
    expect(refreshLaterPages).toHaveBeenCalledWith("sellGoldao");
    gone = null;
    rerender(<DefiPage />);
    expect(screen.getByText(/Offer #3 · rate/)).toBeTruthy();
    gone = 3n;
    rerender(<DefiPage />);
    fireEvent.click(
      screen.getByRole("button", { name: "Show the best offer" }),
    );
    expect(screen.getByText(/Offer #1 · rate/)).toBeTruthy();
  });

  it("changes to the offers that buy GOLDAO, leaving out own ones", () => {
    render(<DefiPage />);
    fireEvent.click(screen.getByRole("button", { name: "Swap direction" }));
    expect(screen.getByText(/Offer #2[01] · rate/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /Offer 22:/ })
        .disabled,
    ).toBe(true);
  });

  it("takes a part of the chosen offer and opens the review with it", () => {
    render(<DefiPage />);
    fireEvent.click(screen.getByRole("button", { name: /Offer 3:/ }));
    fireEvent.change(amountField("GOLDAO"), { target: { value: "1000" } });
    expect(confirm().textContent).toBe("Buy 985 GOLDAO");
    fireEvent.click(confirm());
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "#3 Buy GOLDAO" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("985")).toBeTruthy();
  });

  it("keeps the button off for an amount that cannot be read or is too large", () => {
    render(<DefiPage />);
    for (const value of ["1,000", "abc", "", "20000"]) {
      fireEvent.change(amountField("GOLDAO"), { target: { value } });
      expect(confirm().disabled, value).toBe(true);
    }
    fireEvent.change(amountField("GOLDAO"), { target: { value: "1000,5" } });
    expect(confirm().disabled).toBe(false);
  });

  it("chooses the offer of the list, and of a row of the book", () => {
    render(<DefiPage />);
    fireEvent.click(screen.getByRole("button", { name: /Offer 3:/ }));
    expect(screen.getByText(/Offer #3 · rate/)).toBeTruthy();
    openBook();
    const row = rowOf("7,644")!;
    fireEvent.click(within(row).getByRole("button", { name: "Sell" }));
    expect(screen.getByText(/Offer #21 · rate/)).toBeTruthy();
  });

  it("shows six offers and more on request", () => {
    render(<DefiPage />);
    const listed = () =>
      screen.getAllByRole("button", { name: /^Offer \d+:/ }).length;
    expect(listed()).toBe(6);
    fireEvent.click(screen.getByRole("button", { name: /Show more/ }));
    expect(listed()).toBe(12);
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
