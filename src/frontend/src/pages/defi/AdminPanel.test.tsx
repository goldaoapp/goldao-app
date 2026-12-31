import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminView__1, OfferView } from "../../backend";
import AdminPanel from "./AdminPanel";

let blockOk = true;
const checkAskBlock = vi.fn(async () => ({
  ok: blockOk,
  checks: [
    {
      label: "Amount",
      expected: "1",
      found: blockOk ? "1" : "2",
      ok: blockOk,
    },
  ],
}));
vi.mock("@/lib/defi-blocks", () => ({
  checkAskBlock: (...a: unknown[]) => checkAskBlock(...(a as [])),
}));

const E8S = 100_000_000n;
let isAdmin = true;
let view: {
  data?: AdminView__1;
  isLoading: boolean;
  isError: boolean;
  error?: Error;
};
const actions = {
  setPaused: vi.fn(),
  verifyLedgers: vi.fn(),
  escrowBalance: vi.fn(),
  resolve: vi.fn(),
  refund: vi.fn(),
  sendSwapFee: vi.fn(),
  advance: vi.fn(),
};
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isAdmin }),
}));
vi.mock("./useDefiAdmin", () => ({
  useAdminView: () => view,
  useAdminActions: () => actions,
}));

const maker = Principal.fromUint8Array(new Uint8Array(29).fill(3));
const offer = (over: Partial<OfferView> = {}): OfferView =>
  ({
    id: 9n,
    maker,
    status: { __kind__: "NeedsReview", NeedsReview: "ask" },
    askAmount: 3n * E8S,
    expiresAt: 0n,
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
    createdAt: 0n,
    side: "sellGoldao",
    sellAmount: 1000n * E8S,
    ...over,
  }) as unknown as OfferView;

const data = (over: Partial<AdminView__1> = {}): AdminView__1 =>
  ({
    pause: "none",
    ledgersChecked: true,
    needsReview: [offer()],
    pending: [],
    events: [
      {
        at: 1n,
        code: "accept_denied",
        text: "Not enough balance.",
        level: "info",
        offerId: 9n,
      },
    ],
    ...over,
  }) as unknown as AdminView__1;

beforeEach(() => {
  isAdmin = true;
  view = { data: data(), isLoading: false, isError: false };
  for (const f of Object.values(actions))
    f.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("AdminPanel", () => {
  it("shows nothing to someone who is not an admin", () => {
    isAdmin = false;
    const { container } = render(<AdminPanel />);
    expect(container.textContent).toBe("");
  });

  it("shows the reason when the backend refuses the call", () => {
    view = {
      isLoading: false,
      isError: true,
      error: new Error("Not allowed."),
    };
    render(<AdminPanel />);
    expect(screen.getByRole("alert").textContent).toBe("Not allowed.");
  });

  it("keeps the panel and what was typed when a later refresh fails", () => {
    const panel = render(<AdminPanel />);
    const input = screen.getByLabelText("Number of the offer to return");
    fireEvent.change(input, { target: { value: "12" } });
    view = { ...view, isError: true, error: new Error("net") };
    panel.rerender(<AdminPanel />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      (
        screen.getByLabelText(
          "Number of the offer to return",
        ) as HTMLInputElement
      ).value,
    ).toBe("12");
  });

  it("lists what needs review and the events", () => {
    render(<AdminPanel />);
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getAllByText("#9").length).toBe(2);
    expect(screen.getByText("accept_denied")).toBeTruthy();
  });

  it("pauses the desk only after a confirmation", async () => {
    render(<AdminPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Pause the desk" }));
    expect(actions.setPaused).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    await waitFor(() => expect(actions.setPaused).toHaveBeenCalledWith(true));
  });

  it("resolves an unanswered taker payment with the block that was typed", async () => {
    blockOk = true;
    render(<AdminPanel />);
    fireEvent.change(screen.getByLabelText("Block of the taker payment"), {
      target: { value: "4082" },
    });
    const resolve = () =>
      screen.getByRole("button", { name: "Resolve" }) as HTMLButtonElement;
    // The desk checks the block itself: the check here is optional.
    expect(resolve().disabled).toBe(false);
    fireEvent.click(resolve());
    expect(actions.resolve).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    await waitFor(() =>
      expect(actions.resolve).toHaveBeenCalledWith(9n, 4082n),
    );
  });

  it("keeps Resolve disabled when the block does not match the offer", async () => {
    blockOk = false;
    render(<AdminPanel />);
    fireEvent.change(screen.getByLabelText("Block of the taker payment"), {
      target: { value: "4083" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Check block" }));
    await waitFor(() => expect(screen.getByText("NO")).toBeTruthy());
    expect(
      (screen.getByRole("button", { name: "Resolve" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(actions.resolve).not.toHaveBeenCalled();
  });

  it("resolves with no block when the field is empty, and refuses a bad block", async () => {
    render(<AdminPanel />);
    const input = screen.getByLabelText("Block of the taker payment");
    fireEvent.change(input, { target: { value: "12x" } });
    expect(
      (screen.getByRole("button", { name: "Resolve" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    await waitFor(() => expect(actions.resolve).toHaveBeenCalledWith(9n, null));
  });

  it("keeps the confirmation open with a progress bar until the return ends", async () => {
    let finish: () => void = () => {};
    actions.refund.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    render(<AdminPanel />);
    fireEvent.change(screen.getByLabelText("Number of the offer to return"), {
      target: { value: "42" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Return to maker" }));
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    await waitFor(() =>
      expect(
        screen.getByText("Returning the escrow to the maker"),
      ).toBeTruthy(),
    );
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /confirm/i })).toBeNull();
    finish();
    await waitFor(() =>
      expect(
        screen.queryByText("Returning the escrow to the maker"),
      ).toBeNull(),
    );
    expect(
      screen.getByText("The offer was returned to its maker."),
    ).toBeTruthy();
  });

  it("returns an open offer to its maker after confirming", async () => {
    render(<AdminPanel />);
    const input = screen.getByLabelText("Number of the offer to return");
    const button = () =>
      screen.getByRole("button", {
        name: "Return to maker",
      }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "7a" } });
    expect(button().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.click(button());
    expect(actions.refund).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirm/i }));
    await waitFor(() => expect(actions.refund).toHaveBeenCalledWith(42n));
  });

  it("sends a pending swap fee for the trade number typed", async () => {
    render(<AdminPanel />);
    fireEvent.change(
      screen.getByLabelText("Number of the trade with a pending swap fee"),
      { target: { value: "15" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send to treasury" }));
    await waitFor(() => expect(actions.sendSwapFee).toHaveBeenCalledWith(15n));
  });

  it("shows the error of a failed admin call", async () => {
    actions.verifyLedgers.mockRejectedValue(
      new Error("A ledger does not match."),
    );
    render(<AdminPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Verify ledgers" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "A ledger does not match.",
      ),
    );
  });
});
