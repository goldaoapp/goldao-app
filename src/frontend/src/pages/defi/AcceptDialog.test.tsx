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
let fill: string | undefined;
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ principalId: "me" }),
}));
vi.mock("./useDefiTrade", () => ({ useAcceptOffer: () => accept }));
vi.mock("./useDefi", () => ({
  useSwapQuotes: () => [quote],
  useSwapQuoteState: () => ({ quote, loading: quoteLoading }),
  useWatchedOffer: () => ({ data: watched }),
  useFillStatus: () => ({ data: fill }),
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
  filled: 0n,
  minPart: 0n,
  swapHeld: 0n,
  createdAt: 0n,
  side: "sellGoldao" as Side,
  sellAmount: 100_000n * E8S,
};

beforeEach(() => {
  accept.mockReset();
  balances = { GOLDAO: 0n, ICP: 500n * E8S };
  feeBps = 30n;
  quote = 93_500n * 100_000_000n;
  quoteLoading = false;
  configError = false;
  watched = undefined;
  fill = undefined;
});
afterEach(cleanup);

const open = () => render(<AcceptDialog offer={offer} onClose={() => {}} />);

const button = () =>
  screen.getByRole("button", { name: "Buy GOLDAO" }) as HTMLButtonElement;

describe("AcceptDialog", () => {
  it("shows what arrives after the release fee and swap fee, and what is paid", () => {
    open();
    // 100,000 GOLDAO offered: 10 GOLDAO release fee and 300 GOLDAO swap fee (0.3%) taken off.
    expect(screen.getByText("99,690")).toBeTruthy();
    expect(screen.getByText("You pay (fees included)")).toBeTruthy();
    // The payment plus the fees of the authorization and the payment.
    expect(screen.getByText("260.0002 ICP")).toBeTruthy();
    expect(screen.queryByText(/1 ICP =/)).toBeNull();
  });

  it("shows the offer number in the title", () => {
    open();
    expect(
      screen.getByRole("heading", { name: "#41 Buy GOLDAO" }),
    ).toBeTruthy();
  });

  it("has no separate fee row and no percentage", () => {
    open();
    expect(screen.queryByText("Fee")).toBeNull();
    expect(screen.queryByText("310.00 GOLDAO")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("shows no amount to receive until the swap fee is known", () => {
    feeBps = undefined;
    open();
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByText("100,000")).toBeNull();
  });

  it("shows how much more the offer gives than ICPSwap", () => {
    open();
    expect(
      screen.getByText(/^\+6,189\.\d\d GOLDAO more than ICPSwap$/),
    ).toBeTruthy();
  });

  it("shows how much less the offer gives than ICPSwap, without blocking", () => {
    quote = 110_000n * 100_000_000n;
    open();
    expect(
      screen.getByText(/^−10,310\.\d\d GOLDAO less than ICPSwap$/),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(button().disabled).toBe(false);
  });

  it("asks for an explicit confirmation when the offer is far worse than ICPSwap", () => {
    quote = 135_000n * 100_000_000n;
    open();
    expect(button().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button().disabled).toBe(false);
  });

  it("needs a new tick when a price arrives after the missing price was accepted", () => {
    quote = null;
    const view = open();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button().disabled).toBe(false);
    quote = 135_000n * 100_000_000n;
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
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
    expect(button().disabled).toBe(true);
  });

  it("asks for an explicit confirmation when there is no market price", () => {
    quote = null;
    open();
    expect(screen.getByText("No ICPSwap price")).toBeTruthy();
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
      expect(screen.queryByText("No ICPSwap price")).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText("No ICPSwap price")).toBeTruthy();
      expect(screen.getByRole("checkbox")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for the market price before allowing the payment, and says so", () => {
    quoteLoading = true;
    open();
    const waiting = screen.getAllByText("Comparing with ICPSwap…");
    expect(waiting.length).toBe(2);
    expect(
      (
        screen.getByRole("button", {
          name: "Comparing with ICPSwap…",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("shows only the release fee when the swap fee is off", () => {
    feeBps = 0n;
    open();
    expect(screen.getByText("99,990")).toBeTruthy();
  });

  it("waives the swap fee when it would not cover the ledger fee", () => {
    render(
      <AcceptDialog
        offer={{ ...offer, sellAmount: 1000n * E8S, askAmount: 3n * E8S }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("990")).toBeTruthy();
  });

  it("keeps the button disabled until the swap fee is known", () => {
    feeBps = undefined;
    open();
    expect(button().disabled).toBe(true);
  });

  it("blocks the button when the wallet cannot cover the payment and a fee", () => {
    balances = { GOLDAO: 0n, ICP: 100n * E8S };
    open();
    expect(screen.getByRole("alert").textContent).toContain("Not enough ICP");
    expect(button().disabled).toBe(true);
  });

  it("shows the progress while paying, without the buttons", async () => {
    accept.mockReturnValue(new Promise(() => {}));
    open();
    fireEvent.click(button());
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText("Checking the offer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Buy GOLDAO" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("sends exactly the offer the person saw and ends with a clear result", async () => {
    accept.mockResolvedValue({
      ok: true,
      status: { __kind__: "Completed" },
    });
    open();
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText("You received")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("99,690 GOLDAO")).toBeTruthy());
    expect(screen.getByText("It is in your wallet.")).toBeTruthy();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(accept.mock.calls[0][0]).toEqual({
      id: 41n,
      side: "sellGoldao",
      sellAmount: 100_000n * E8S,
      askAmount: 260n * E8S,
      filled: 0n,
      minPart: 0n,
      take: 100_000n * E8S,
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
    fireEvent.click(button());
    await waitFor(() =>
      expect(
        screen.getByText("This offer changed. Review it again."),
      ).toBeTruthy(),
    );
    expect(button()).toBeTruthy();
  });

  it("offers only Close when the result of the payment is not known", async () => {
    accept.mockResolvedValue({
      ok: false,
      code: "unknown",
      message: "The result could not be confirmed.",
    });
    open();
    fireEvent.click(button());
    await waitFor(() =>
      expect(
        screen.getByText("The result could not be confirmed."),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole("button", { name: "Buy GOLDAO" })).toBeNull();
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
    fireEvent.click(button());
    await waitFor(() =>
      expect(
        screen.getByText("The payment is not confirmed yet."),
      ).toBeTruthy(),
    );
    expect(screen.queryByText("Your payment was sent.")).toBeNull();
    expect(screen.queryByText("You received")).toBeNull();
  });

  it("follows the trade after the payment until the tokens arrive", async () => {
    accept.mockResolvedValue({
      ok: true,
      status: { __kind__: "Paid", Paid: null },
    });
    const view = open();
    fireEvent.click(button());
    await waitFor(() =>
      expect(screen.getByText("Your payment was sent.")).toBeTruthy(),
    );
    expect(screen.getByText("Releasing")).toBeTruthy();
    fill = "completed";
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.getByText("You received")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("99,690 GOLDAO")).toBeTruthy());
  });

  it("says Not paid only when the desk says so for that part", async () => {
    accept.mockResolvedValue({
      ok: true,
      n: 2n,
      status: { __kind__: "Locked", Locked: null },
    });
    const view = open();
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText("Pending")).toBeTruthy());
    fill = "unknown";
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.queryByText("Not paid")).toBeNull();
    fill = "notPaid";
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.getByText("Not paid")).toBeTruthy();
  });

  it("takes a part as delivered when the offer is open again after paying", async () => {
    accept.mockResolvedValue({
      ok: true,
      n: 1n,
      status: { __kind__: "Open", Open: null },
    });
    open();
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText("You received")).toBeTruthy());
  });

  it("does not warn about the balance while paying or after paying", async () => {
    let finish: (v: unknown) => void = () => {};
    accept.mockReturnValue(
      new Promise((r) => {
        finish = r;
      }),
    );
    const view = open();
    fireEvent.click(button());
    // The payment already left the wallet: the new balance no longer covers this offer.
    balances = { GOLDAO: 0n, ICP: 1n * E8S };
    view.rerender(<AcceptDialog offer={offer} onClose={() => {}} />);
    expect(screen.queryByText(/Not enough ICP/)).toBeNull();
    await act(async () => {
      finish({ ok: true, status: { __kind__: "Completed", Completed: null } });
    });
    expect(screen.queryByText(/Not enough ICP/)).toBeNull();
    expect(screen.getByText("You received")).toBeTruthy();
  });
});
