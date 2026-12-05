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
  goldaoMin: 50n * E8S,
  goldaoMax: 5000n * E8S,
  icpMin: 10_000_000n,
  icpMax: 10n * E8S,
  minExpiryNs: 3_600n * 1_000_000_000n,
  maxExpiryNs: 365n * 86_400n * 1_000_000_000n,
};
let balances: Record<string, bigint> | undefined;
vi.mock("./useDefiTrade", () => ({ useCreateOffer: () => create }));
let watched: { __kind__: string } | undefined;
vi.mock("./useDefi", () => ({
  useWatchedOffer: () => ({ data: watched }),
  useDefiConfig: () => ({ data: config }),
  useSwapPrice: () => ({ data: 0.0026 }),
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({ data: balances }),
}));

beforeEach(() => {
  create.mockReset();
  balances = { GOLDAO: 2000n * E8S, ICP: 5n * E8S };
  watched = undefined;
});
afterEach(cleanup);

const open = () => render(<CreateOfferDialog open onClose={() => {}} />);
// Most cases start from a GOLDAO sale, so they switch away from the default side first.
const openSellGoldao = () => {
  const view = open();
  fireEvent.click(screen.getByRole("button", { name: "Sell GOLDAO" }));
  return view;
};
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const publish = () =>
  fireEvent.click(screen.getByRole("button", { name: "Lock and publish" }));

describe("CreateOfferDialog", () => {
  it("shows what gets locked, the fees and what comes back if cancelled", () => {
    openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    expect(screen.getByText("Locked in escrow")).toBeTruthy();
    // 100 GOLDAO minus the 10 GOLDAO fee of the release.
    expect(screen.getByText("90 GOLDAO")).toBeTruthy();
    expect(screen.getByText("20 GOLDAO")).toBeTruthy();
    expect(screen.getByText(/Your rate: 384.6/)).toBeTruthy();
  });

  it("refuses amounts outside the limits of the desk without calling anything", () => {
    openSellGoldao();
    type(/You sell/, "10");
    type(/You ask/, "0.26");
    publish();
    expect(screen.getByRole("alert").textContent).toContain(
      "between 50 and 5,000 GOLDAO",
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("says the offer is pending while its deposit is not confirmed", async () => {
    create.mockResolvedValue({ ok: true, id: 13n, open: false });
    openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    publish();
    await waitFor(() => expect(screen.getByText("Pending")).toBeTruthy());
    expect(screen.queryByText("Offer #13 is live.")).toBeNull();
  });

  it("shows the offer as live as soon as its deposit is confirmed", async () => {
    create.mockResolvedValue({ ok: true, id: 13n, open: false });
    const view = openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    publish();
    await waitFor(() => expect(screen.getByText("Pending")).toBeTruthy());
    watched = { __kind__: "Open" };
    view.rerender(<CreateOfferDialog open onClose={() => {}} />);
    expect(screen.getByText("Offer #13 is live.")).toBeTruthy();
  });

  it("publishes with the chosen side, amounts and expiry", async () => {
    create.mockResolvedValue({ ok: true, id: 12n, open: true });
    openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    publish();
    await waitFor(() =>
      expect(screen.getByText("Offer #12 is live.")).toBeTruthy(),
    );
    expect(create.mock.calls[0][0]).toEqual({
      side: "sellGoldao",
      sellAmount: 100n * E8S,
      askAmount: 26_000_000n,
      expiresInSeconds: 30n * 86_400n,
    });
  });

  it("expires in 1 year by default and offers no option without expiry", async () => {
    create.mockResolvedValue({ ok: true, id: 3n, open: true });
    openSellGoldao();
    expect(
      screen
        .getByRole("button", { name: "1 year" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.queryByRole("button", { name: "No expiry" })).toBeNull();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    publish();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].expiresInSeconds).toBe(365n * 86_400n);
  });

  it("starts on Buy GOLDAO and switching sides clears the amounts", () => {
    open();
    expect(
      screen
        .getByRole("button", { name: "Buy GOLDAO" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByLabelText(/You sell \(ICP\)/)).toBeTruthy();
    type(/You sell/, "1");
    fireEvent.click(screen.getByRole("button", { name: "Sell GOLDAO" }));
    expect((screen.getByLabelText(/You sell/) as HTMLInputElement).value).toBe(
      "",
    );
    expect(screen.getByLabelText(/You sell \(GOLDAO\)/)).toBeTruthy();
  });

  it("blocks the button when the wallet cannot cover the amount and both fees", () => {
    balances = { GOLDAO: 100n * E8S, ICP: 0n };
    openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    expect(screen.getByRole("alert").textContent).toContain(
      "Not enough GOLDAO",
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Lock and publish",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("keeps the form open and shows the reason when the desk refuses", async () => {
    create.mockResolvedValue({
      ok: false,
      code: "rejected",
      message: "You have too many active offers.",
    });
    openSellGoldao();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    publish();
    await waitFor(() =>
      expect(screen.getByText("You have too many active offers.")).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: "Lock and publish" }),
    ).toBeTruthy();
  });
});
