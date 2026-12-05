import { Principal } from "@icp-sdk/core/principal";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OfferView, Side, StatusView } from "../../backend";
import AcceptDialog from "./AcceptDialog";

const accept = vi.fn();
let balances: Record<string, bigint> | undefined;
let feeBps: bigint | undefined;
let quote: bigint | null = 93_500n * 100_000_000n;
let quoteLoading = false;
let configError = false;
let watched: StatusView | undefined;
vi.mock("./useDefiTrade", () => ({ useAcceptOffer: () => accept }));
vi.mock("./useDefi", () => ({
  useSwapQuotes: () => [quote],
  useSwapQuoteState: () => ({ quote, loading: quoteLoading }),
  useWatchedOffer: () => ({ data: watched }),
  useDefiConfig: () => ({
    data: feeBps === undefined ? undefined : { swapFeeBps: feeBps },
    isError: configError,
  }),
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({ data: balances }),
}));

const E8S = 100_000_000n;
const offer: OfferView = {
  id: 41n,
  maker: Principal.fromText("aaaaa-aa"),
  status: { __kind__: "Open", Open: null },
  askAmount: 260n * E8S,
  expiresAt: 0n,
  createdAt: 0n,
  side: "sellGoldao" as Side,
  sellAmount: 100_000n * E8S,
  acceptAfter: 0n,
};

beforeEach(() => {
  accept.mockReset();
  balances = { GOLDAO: 0n, ICP: 500n * E8S };
  feeBps = 30n;
  quote = 93_500n * 100_000_000n;
  quoteLoading = false;
  configError = false;
  watched = undefined;
});
afterEach(cleanup);

const open = () => render(<AcceptDialog offer={offer} onClose={() => {}} />);

describe("AcceptDialog", () => {
  it("shows the payment, the fees and what arrives after the release fee and swap fee", () => {
    open();
    expect(screen.getByText("You pay")).toBeTruthy();
    expect(screen.getByText("260")).toBeTruthy();
    // 100,000 GOLDAO offered: 10 GOLDAO release fee and 300 GOLDAO swap fee (0.3%) taken off.
    expect(screen.getByText("99,690")).toBeTruthy();
    expect(screen.getByText("Network fees, at most")).toBeTruthy();
    expect(screen.getByText("260.0002 ICP")).toBeTruthy();
  });

  it("breaks the wallet total into payment and network fees", () => {
    open();
    expect(screen.getByText("Taken from your wallet, at most")).toBeTruthy();
    expect(screen.getByText("(260 + 0.0002 fees)")).toBeTruthy();
  });

  it("warns when the offer is clearly worse than ICPSwap, without blocking", () => {
    quote = 110_000n * 100_000_000n;
    open();
    expect(screen.getByText(/less than swapping the same amount/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("asks for an explicit confirmation when the offer is far worse than ICPSwap", () => {
    quote = 135_000n * 100_000_000n;
    open();
    const button = () =>
      screen.getByRole("button", {
        name: "Confirm and pay",
      }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button().disabled).toBe(false);
  });

  it("needs a new tick when a price arrives after the missing price was accepted", () => {
    quote = null;
    const view = open();
    const button = () =>
      screen.getByRole("button", {
        name: "Confirm and pay",
      }) as HTMLButtonElement;
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button().disabled).toBe(false);
    quote = 135_000n * 100_000_000n;
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.getByText(/less than swapping the same amount/)).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
      false,
    );
    expect(button().disabled).toBe(true);
  });

  it("says when the desk settings cannot be read instead of loading forever", () => {
    feeBps = undefined;
    configError = true;
    open();
    expect(screen.getByText("Not available, retrying")).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Confirm and pay",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("asks for an explicit confirmation when there is no market price", () => {
    quote = null;
    open();
    expect(screen.getByText(/no ICPSwap price/)).toBeTruthy();
    expect(screen.getByRole("checkbox")).toBeTruthy();
  });

  it("goes on without the market price when it takes too long", async () => {
    vi.useFakeTimers();
    try {
      quoteLoading = true;
      quote = null;
      open();
      await act(async () => {
        vi.advanceTimersByTime(4_900);
      });
      expect(screen.queryByText(/no ICPSwap price/)).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText(/no ICPSwap price/)).toBeTruthy();
      expect(screen.getByRole("checkbox")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for the market price before allowing the payment, and says so", () => {
    quoteLoading = true;
    open();
    expect(
      (
        screen.getByRole("button", {
          name: "Comparing with ICPSwap…",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows the swap fee with its amount", () => {
    open();
    expect(screen.getByText("Swap fee")).toBeTruthy();
    expect(screen.getByText("0.3% · 300 GOLDAO")).toBeTruthy();
  });

  it("shows the swap fee as waived when it is zero", () => {
    feeBps = 0n;
    open();
    expect(screen.getByText("Waived")).toBeTruthy();
    expect(screen.getByText("99,990")).toBeTruthy();
  });

  it("waives the swap fee when it would not cover the ledger fee", () => {
    render(
      <AcceptDialog
        offer={{ ...offer, sellAmount: 1000n * E8S, askAmount: 3n * E8S }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("0.3% · waived on this trade")).toBeTruthy();
    expect(screen.getByText("990")).toBeTruthy();
  });

  it("keeps the button disabled until the swap fee is known", () => {
    feeBps = undefined;
    open();
    expect(
      (
        screen.getByRole("button", {
          name: "Confirm and pay",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("blocks the button when the wallet cannot cover the payment and a fee", () => {
    balances = { GOLDAO: 0n, ICP: 100n * E8S };
    open();
    expect(screen.getByRole("alert").textContent).toContain("Not enough ICP");
    expect(
      (
        screen.getByRole("button", {
          name: "Confirm and pay",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("sends exactly the offer the person saw and ends with a clear result", async () => {
    accept.mockResolvedValue({
      ok: true,
      status: { __kind__: "Completed" },
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    await waitFor(() =>
      expect(screen.getByText("You received 99,690 GOLDAO.")).toBeTruthy(),
    );
    expect(screen.getByText("Received")).toBeTruthy();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept.mock.calls[0][0]).toEqual({
      id: 41n,
      side: "sellGoldao",
      sellAmount: 100_000n * E8S,
      askAmount: 260n * E8S,
      feeBps: 30n,
    });
  });

  it("shows the reason when the flow stops, and lets the person try again", async () => {
    accept.mockResolvedValue({
      ok: false,
      code: "changed",
      message: "This offer changed. Review it again.",
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    await waitFor(() =>
      expect(
        screen.getByText("This offer changed. Review it again."),
      ).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: "Confirm and pay" }),
    ).toBeTruthy();
  });

  it("offers only Close when the result of the payment is not known", async () => {
    accept.mockResolvedValue({
      ok: false,
      code: "unknown",
      message: "The result could not be confirmed.",
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    await waitFor(() =>
      expect(
        screen.getByText("The result could not be confirmed."),
      ).toBeTruthy(),
    );
    expect(
      screen.queryByRole("button", { name: "Confirm and pay" }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "Close" }).length,
    ).toBeGreaterThan(0);
  });

  it("does not claim the payment when the desk answered with a pending state", async () => {
    accept.mockResolvedValue({
      ok: true,
      status: { __kind__: "Locked", Locked: null },
    });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    await waitFor(() =>
      expect(
        screen.getByText("The payment is not confirmed yet."),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Your payment was sent.")).toBeNull();
  });

  it("follows the trade after the payment until the tokens arrive", async () => {
    accept.mockResolvedValue({
      ok: true,
      status: { __kind__: "Paid", Paid: null },
    });
    const view = open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    await waitFor(() =>
      expect(screen.getByText("Your payment was sent.")).toBeTruthy(),
    );
    expect(screen.getByText("Releasing")).toBeTruthy();
    watched = { __kind__: "Completed" } as unknown as StatusView;
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.getByText("You received 99,690 GOLDAO.")).toBeTruthy();
  });

  it("does not warn about the balance while paying or after paying", async () => {
    let finish: (v: unknown) => void = () => {};
    accept.mockReturnValue(
      new Promise((r) => {
        finish = r;
      }),
    );
    const view = open();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and pay" }));
    // The payment already left the wallet: the new balance no longer covers this offer.
    balances = { GOLDAO: 0n, ICP: 1n * E8S };
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.queryByText(/Not enough ICP/)).toBeNull();
    await act(async () => {
      finish({ ok: true, status: { __kind__: "Completed", Completed: null } });
    });
    expect(screen.queryByText(/Not enough ICP/)).toBeNull();
    expect(screen.getByText("Received")).toBeTruthy();
  });
});
