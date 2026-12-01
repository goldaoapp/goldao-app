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
  maxExpiryNs: 90n * 86_400n * 1_000_000_000n,
};
let balances: Record<string, bigint> | undefined;
vi.mock("./useDefiTrade", () => ({ useCreateOffer: () => create }));
vi.mock("./useDefi", () => ({
  useDefiConfig: () => ({ data: config }),
  useSwapPrice: () => ({ data: 0.0026 }),
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({ data: balances }),
}));

beforeEach(() => {
  create.mockReset();
  balances = { GOLDAO: 2000n * E8S, ICP: 5n * E8S };
});
afterEach(cleanup);

const open = () => render(<CreateOfferDialog open onClose={() => {}} />);
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const publish = () =>
  fireEvent.click(screen.getByRole("button", { name: "Lock and publish" }));

describe("CreateOfferDialog", () => {
  it("shows what gets locked, the fees and what comes back if cancelled", () => {
    open();
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    expect(screen.getByText("Locked in escrow")).toBeTruthy();
    // 100 GOLDAO minus the 10 GOLDAO fee of the release.
    expect(screen.getByText("90 GOLDAO")).toBeTruthy();
    expect(screen.getByText("20 GOLDAO")).toBeTruthy();
    expect(screen.getByText(/Your price: 0.00260/)).toBeTruthy();
  });

  it("refuses amounts outside the limits of the desk without calling anything", () => {
    open();
    type(/You sell/, "10");
    type(/You ask/, "0.26");
    publish();
    expect(screen.getByRole("alert").textContent).toContain(
      "between 50 and 5,000 GOLDAO",
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("publishes with the chosen side, amounts and expiry", async () => {
    create.mockResolvedValue({ ok: true, id: 12n });
    open();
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

  it("has no expiry by default and sends zero seconds", async () => {
    create.mockResolvedValue({ ok: true, id: 3n });
    open();
    expect(
      screen
        .getByRole("button", { name: "No expiry" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    type(/You sell/, "100");
    type(/You ask/, "0.26");
    publish();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0].expiresInSeconds).toBe(0n);
  });

  it("switching to Sell ICP clears the amounts and uses ICP limits", () => {
    open();
    type(/You sell/, "100");
    fireEvent.click(screen.getByRole("button", { name: "Sell ICP" }));
    expect((screen.getByLabelText(/You sell/) as HTMLInputElement).value).toBe(
      "",
    );
    expect(screen.getByLabelText(/You sell \(ICP\)/)).toBeTruthy();
  });

  it("blocks the button when the wallet cannot cover the amount and both fees", () => {
    balances = { GOLDAO: 100n * E8S, ICP: 0n };
    open();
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
    open();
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
