import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CreateOfferDialog from "./CreateOfferDialog";

const create = vi.fn();
const E8S = 100_000_000n;
const config = {
  goldaoMin: 1000n * E8S,
  goldaoMax: 10n ** 20n,
  icpMin: E8S,
  icpMax: 10n ** 20n,
  minExpiryNs: 3_600n * 1_000_000_000n,
  maxExpiryNs: 365n * 86_400n * 1_000_000_000n,
};
/** Spot GOLDAO per ICP. */
const SPOT = 400;
let balances: Record<string, bigint> | undefined;
let watched: { __kind__: string } | undefined;
/** ICPSwap gives this share of the spot value for the amount sold; below 1 is price impact. */
let quoteShare: number | null;
let spot: number | null;
vi.mock("./useDefiTrade", () => ({ useCreateOffer: () => create }));
vi.mock("./useDefi", () => ({
  useWatchedOffer: () => ({ data: watched }),
  useDefiConfig: () => ({ data: config }),
  useSwapPrice: () => ({ data: spot }),
  useRecentTrades: () => ({ data: [] }),
  useSwapQuoteFor: (asset: string, amount: bigint | null) => {
    if (amount === null || quoteShare === null) {
      return { quote: null, loading: false };
    }
    const value =
      asset === "ICP"
        ? Number(amount) * SPOT * quoteShare
        : (Number(amount) / SPOT) * quoteShare;
    return { quote: BigInt(Math.floor(value)), loading: false };
  },
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({ data: balances }),
}));

beforeEach(() => {
  create.mockReset();
  balances = { GOLDAO: 200_000n * E8S, ICP: 50n * E8S };
  watched = undefined;
  quoteShare = 1;
  spot = SPOT;
});
afterEach(cleanup);

const open = () => render(<CreateOfferDialog open onClose={() => {}} />);
const sellGoldao = () =>
  fireEvent.click(screen.getByRole("button", { name: "Sell GOLDAO" }));
const typeSell = (v: string) =>
  fireEvent.change(screen.getByLabelText("You sell"), { target: { value: v } });
const typeGet = (v: string) =>
  fireEvent.change(screen.getByLabelText(/You get if it/), {
    target: { value: v },
  });
const getValue = () =>
  (screen.getByLabelText(/You get if it/) as HTMLInputElement).value;
const rateValue = () =>
  (screen.getByLabelText("Rate in GOLDAO per ICP") as HTMLInputElement).value;
const typeRate = (v: string) =>
  fireEvent.change(screen.getByLabelText("Rate in GOLDAO per ICP"), {
    target: { value: v },
  });
const publishButton = () =>
  screen.getByRole("button", { name: "Publish offer" }) as HTMLButtonElement;
const settled = () =>
  waitFor(() =>
    expect(screen.queryByText("Comparing with ICPSwap…")).toBeNull(),
  );

describe("CreateOfferDialog", () => {
  it("starts on Buy GOLDAO with an expiry of 1 year", () => {
    open();
    expect(
      screen
        .getByRole("button", { name: "Buy GOLDAO" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByLabelText("You get if it buys")).toBeTruthy();
    const labels = ["1 year", "90 days", "30 days", "7 days"];
    const buttons = labels.map((l) => screen.getByRole("button", { name: l }));
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    // In this order, first to last.
    for (let i = 1; i < buttons.length; i++) {
      expect(
        buttons[i - 1].compareDocumentPosition(buttons[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("works out what you get from the rate and compares it with ICPSwap as an amount", async () => {
    open();
    typeSell("2");
    typeRate("410");
    expect(getValue()).toBe("820");
    await settled();
    // ICPSwap gives 800 GOLDAO for 2 ICP.
    expect(screen.getByText("+20 GOLDAO vs ICPSwap")).toBeTruthy();
  });

  it("works out the rate from what you want to get", () => {
    open();
    typeSell("2");
    typeGet("900");
    expect(rateValue()).toBe("450.00");
    typeRate("400");
    expect(getValue()).toBe("800");
  });

  it("shows the rate with two decimals, an empty rate as 0, and rounds what you get", () => {
    open();
    expect(
      (screen.getByLabelText("Rate in GOLDAO per ICP") as HTMLInputElement)
        .placeholder,
    ).toBe("0");
    typeSell("2");
    typeRate("410.333");
    // 820.666 GOLDAO rounds to whole GOLDAO.
    expect(getValue()).toBe("821");
    sellGoldao();
    typeSell("1000");
    typeRate("397.3");
    // 2.51698 ICP rounds to 2 decimals.
    expect(getValue()).toBe("2.52");
  });

  it("offers Market, +5%, +10% and +20%, better for the maker on each side", () => {
    open();
    typeSell("2");
    expect(screen.queryByRole("button", { name: "+2%" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+10%" }));
    expect(rateValue()).toBe("440.00");
    expect(
      screen.getByRole("button", { name: "+10%" }).getAttribute("aria-pressed"),
    ).toBe("true");
    sellGoldao();
    expect(screen.getByLabelText("You get if it sells")).toBeTruthy();
    typeSell("4000");
    fireEvent.click(screen.getByRole("button", { name: "+20%" }));
    expect(rateValue()).toBe("320.00");
    expect(getValue()).toBe("12.5");
    for (const l of ["Market", "+5%", "+10%", "+20%"]) {
      expect(screen.getByRole("button", { name: l })).toBeTruthy();
    }
  });

  it("publishes exactly the terms on screen", async () => {
    create.mockResolvedValue({ ok: true, id: 12n, open: true });
    open();
    typeSell("3");
    typeRate("410");
    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    await settled();
    fireEvent.click(publishButton());
    await waitFor(() =>
      expect(screen.getByText("Offer #12 is live.")).toBeTruthy(),
    );
    expect(create.mock.calls[0][0]).toEqual({
      side: "sellIcp",
      sellAmount: 3n * E8S,
      askAmount: 1230n * E8S,
      expiresInSeconds: 30n * 86_400n,
    });
  });

  it("asks for a tick when the price is more than 20% worse than swapping", async () => {
    open();
    typeSell("2");
    typeRate("300");
    await settled();
    expect(screen.getByText(/25% worse for you than swapping it/)).toBeTruthy();
    expect(publishButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(publishButton().disabled).toBe(false);
  });

  it("refuses a price more than 90% worse than swapping", async () => {
    open();
    typeSell("2");
    typeRate("30");
    await settled();
    expect(
      screen.getByText(/Offers more than 90% worse cannot be published/),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(publishButton().disabled).toBe(true);
  });

  it("counts the price impact: a big sale near the market price is not called worse", async () => {
    // ICPSwap would give only 60% of the spot value for this amount.
    quoteShare = 0.6;
    open();
    sellGoldao();
    typeSell("100000");
    typeRate("410");
    await settled();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(/^\+[\d,.]+ ICP vs ICPSwap$/)).toBeTruthy();
    expect(publishButton().disabled).toBe(false);
  });

  it("refuses a price more than 90% above the market, measured on the spot price", async () => {
    quoteShare = 0.3;
    open();
    typeSell("2");
    typeRate("800");
    await settled();
    expect(screen.getByText(/100% above the market/)).toBeTruthy();
    expect(publishButton().disabled).toBe(true);
  });

  it("asks for a tick when there is no ICPSwap price", async () => {
    quoteShare = null;
    open();
    typeSell("2");
    typeRate("410");
    await settled();
    expect(screen.getByText(/no ICPSwap price/)).toBeTruthy();
    expect(publishButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(publishButton().disabled).toBe(false);
  });

  it("switching sides clears the amounts", () => {
    open();
    typeSell("2");
    sellGoldao();
    expect((screen.getByLabelText("You sell") as HTMLInputElement).value).toBe(
      "",
    );
  });

  it("blocks the button when the wallet cannot cover the amount and both fees", () => {
    balances = { GOLDAO: 0n, ICP: 2n * E8S };
    open();
    typeSell("2");
    typeRate("410");
    expect(screen.getByRole("alert").textContent).toContain("Not enough ICP");
    expect(publishButton().disabled).toBe(true);
  });

  it("refuses amounts below the limits of the desk without calling anything", async () => {
    open();
    typeSell("0.5");
    typeRate("410");
    await settled();
    fireEvent.click(publishButton());
    expect(screen.getByRole("alert").textContent).toContain("You can offer");
    expect(create).not.toHaveBeenCalled();
  });

  it("says the offer is pending, then live once its deposit is confirmed", async () => {
    create.mockResolvedValue({ ok: true, id: 13n, open: false });
    const view = open();
    typeSell("3");
    typeRate("410");
    await settled();
    fireEvent.click(publishButton());
    await waitFor(() => expect(screen.getByText("Pending")).toBeTruthy());
    watched = { __kind__: "Open" };
    view.rerender(<CreateOfferDialog open onClose={() => {}} />);
    expect(screen.getByText("Offer #13 is live.")).toBeTruthy();
  });

  it("keeps the form open and shows the reason when the desk refuses", async () => {
    create.mockResolvedValue({
      ok: false,
      code: "rejected",
      message: "You have a payment in progress. Wait for it to finish.",
    });
    open();
    typeSell("3");
    typeRate("410");
    await settled();
    fireEvent.click(publishButton());
    await waitFor(() =>
      expect(screen.getByText(/payment in progress/)).toBeTruthy(),
    );
    expect(publishButton()).toBeTruthy();
  });
});
