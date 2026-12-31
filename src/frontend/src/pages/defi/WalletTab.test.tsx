import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const E8S = 100_000_000n;
const ME = Principal.fromText("aaaaa-aa").toText();

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: true, login: vi.fn(), principalId: ME }),
}));
vi.mock("./useDefiWallet", () => ({
  useWalletBalances: () => ({
    data: { GOLDAO: 12_450n * E8S, ICP: 31n * E8S },
    isError: false,
  }),
  BLOCKED_RECIPIENTS: [],
  useSendTokens: () => vi.fn(),
}));
vi.mock("./useDefi", () => ({
  useMyOffers: () => ({
    data: [
      {
        id: 1n,
        maker: Principal.fromText("aaaaa-aa"),
        status: { __kind__: "Open", Open: null },
        side: "sellGoldao",
        sellAmount: 1_089n * E8S,
        filled: 0n,
        askAmount: 3n * E8S,
        expiresAt: 0n,
        createdAt: 0n,
      },
    ],
  }),
}));

import WalletTab from "./WalletTab";

afterEach(cleanup);

describe("WalletTab", () => {
  it("shows a card per token with its balance and what is locked", () => {
    render(<WalletTab />);
    expect(screen.getByText("12,450")).toBeTruthy();
    expect(screen.getByText("31")).toBeTruthy();
    expect(screen.getByText(/1,089 GOLDAO in your offers/)).toBeTruthy();
    expect(screen.getByText("Nothing locked")).toBeTruthy();
    expect(screen.getByText(ME)).toBeTruthy();
  });

  it("shows the full address above the balances and copies it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<WalletTab />);
    const address = screen.getByText(ME);
    const balance = screen.getByText("12,450");
    expect(
      address.compareDocumentPosition(balance) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Receive GOLDAO and ICP")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy address" }));
    expect(writeText).toHaveBeenCalledWith(ME);
    await waitFor(() => expect(screen.getByText("Copied")).toBeTruthy());
  });

  it("opens the send panel with the token of the card", () => {
    render(<WalletTab />);
    fireEvent.click(screen.getAllByRole("button", { name: "Send" })[1]);
    const icp = screen.getByRole("button", { name: /ICP/, pressed: true });
    expect(icp).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });
});
