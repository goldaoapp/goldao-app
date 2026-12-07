import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SendDialog from "./SendDialog";

const send = vi.fn();
vi.mock("./useDefiWallet", () => ({
  BLOCKED_RECIPIENTS: ["epksw-wiaaa-aaaad-agwna-cai"],
  useSendTokens: () => send,
}));

const E8S = 100_000_000n;
const ME = "ryjl3-tyaaa-aaaaa-aaaba-cai";
const USER2 = Principal.fromUint8Array(new Uint8Array(29).fill(9)).toText();
const balances = { GOLDAO: 500n * E8S, ICP: 2n * E8S };

function setup() {
  return render(
    <SendDialog
      open
      onClose={() => {}}
      me={ME}
      balances={balances}
      initialAsset="ICP"
    />,
  );
}
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => {
  cleanup();
  send.mockReset();
});

describe("SendDialog", () => {
  it("does not reach the review with a bad address or amount", () => {
    setup();
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByRole("alert").textContent).toMatch(/recipient/i);
    type(/recipient/i, USER2);
    type(/amount/i, "1e3");
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByRole("alert").textContent).toMatch(/decimals/);
    type(/amount/i, "5");
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByRole("alert").textContent).toMatch(/up to/);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows exactly what will be sent and sends it once", async () => {
    let finish: (v: { ok: true }) => void = () => {};
    send.mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    setup();
    type(/recipient/i, ` ${USER2} `);
    type(/amount/i, "1.5");
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByText(USER2)).toBeTruthy();
    expect(screen.getByText(/Transfers cannot be undone/)).toBeTruthy();
    const confirm = screen.getByText("Confirm and send");
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Sending 1.5 ICP")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.queryByText("Confirm and send")).toBeNull();
    expect(send).toHaveBeenCalledWith({
      asset: "ICP",
      to: USER2,
      amount: 150_000_000n,
    });
    finish({ ok: true });
    await waitFor(() => expect(screen.getByText(/sent\./)).toBeTruthy());
  });

  it("shows a failure and lets the person go back", async () => {
    send.mockResolvedValue({
      ok: false,
      code: "funds",
      message: "Not enough ICP.",
    });
    setup();
    type(/recipient/i, USER2);
    type(/amount/i, "1");
    fireEvent.click(screen.getByText("Review"));
    fireEvent.click(screen.getByText("Confirm and send"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Not enough ICP."),
    );
    fireEvent.click(screen.getByText("Back"));
    expect(screen.getByText("Review")).toBeTruthy();
  });

  it("asks for a tick before sending to a canister address", () => {
    setup();
    type(/recipient/i, "k46ek-4qaaa-aaaag-qcyzq-cai");
    type(/amount/i, "1");
    fireEvent.click(screen.getByText("Review"));
    const confirm = screen.getByText("Confirm and send") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirm.disabled).toBe(false);
  });

  it("does not offer to send again after an unconfirmed transfer", async () => {
    send.mockResolvedValue({
      ok: false,
      code: "unknown",
      message: "Check your balance.",
    });
    setup();
    type(/recipient/i, USER2);
    type(/amount/i, "1");
    fireEvent.click(screen.getByText("Review"));
    fireEvent.click(screen.getByText("Confirm and send"));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Check your balance."),
    );
    expect(screen.queryByText("Confirm and send")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "Close" }).length,
    ).toBeGreaterThan(0);
  });

  it("Max fills the balance minus the fee", () => {
    setup();
    fireEvent.click(screen.getByText("Max"));
    expect((screen.getByLabelText(/amount/i) as HTMLInputElement).value).toBe(
      "1.9999",
    );
  });
});
