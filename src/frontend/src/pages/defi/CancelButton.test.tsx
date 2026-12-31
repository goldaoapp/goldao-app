import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OfferView, Side } from "../../backend";
import CancelButton from "./CancelButton";

const cancel = vi.fn();
vi.mock("./useDefiTrade", () => ({ useCancelOffer: () => cancel }));

const E8S = 100_000_000n;
const offer: OfferView = {
  id: 16n,
  maker: Principal.fromText("aaaaa-aa"),
  status: { __kind__: "Open", Open: null },
  side: "sellIcp" as Side,
  sellAmount: 279_000_000n,
  askAmount: 1_057n * E8S,
  expiresAt: 0n,
  filled: 0n,
  minPart: 0n,
  swapHeld: 0n,
  createdAt: 0n,
};

afterEach(() => {
  cleanup();
  cancel.mockReset();
});

describe("CancelButton", () => {
  it("shows a progress bar instead of the buttons while the offer is cancelled", async () => {
    let finish: (v: { ok: true }) => void = () => {};
    cancel.mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    render(<CancelButton offer={offer} />);
    fireEvent.click(screen.getByText("Cancel"));
    fireEvent.click(screen.getByText("Cancel offer"));
    expect(cancel).toHaveBeenCalledWith(16n);
    expect(
      screen.getByText("Returning 2.7899 ICP to your wallet"),
    ).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByText("Cancel offer")).toBeNull();
    finish({ ok: true });
    await waitFor(() => expect(screen.queryByText(/Returning/)).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
