import { Principal } from "@icp-sdk/core/principal";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { OfferView, Side } from "../../backend";
import OfferList from "./OfferList";

const E8S = 100_000_000n;
const NS = 1_000_000n;
const NOW = 1_700_000_000_000;
const MAKER = "k2f9x-q7mhd-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa-aaaaa-aae";

function offer(over: Partial<OfferView>): OfferView {
  return {
    id: 41n,
    maker: Principal.fromText("aaaaa-aa"),
    status: { __kind__: "Open", Open: null },
    askAmount: 260n * E8S,
    expiresAt: BigInt(NOW + 6 * 86_400_000) * NS,
    createdAt: BigInt(NOW) * NS,
    side: "sellGoldao" as Side,
    sellAmount: 100_000n * E8S,
    acceptAfter: 0n,
    ...over,
  };
}

afterEach(cleanup);

describe("OfferList", () => {
  it("shows what the taker gets and pays, with the comparison", () => {
    render(
      <OfferList
        offers={[offer({})]}
        quotes={[93_500n * E8S]}
        nowMs={NOW}
        me={null}
      />,
    );
    const table = screen.getAllByRole("table")[0];
    expect(within(table).getByText("#41")).toBeTruthy();
    expect(within(table).getByText("100,000")).toBeTruthy();
    expect(within(table).getByText("260")).toBeTruthy();
    expect(within(table).getByText("0.00260")).toBeTruthy();
    expect(within(table).getByText("6d 0h")).toBeTruthy();
    expect(within(table).getByText("+6.9% more")).toBeTruthy();
  });

  it("compares the amount received after the escrow fee, not the gross one", () => {
    const small = offer({
      sellAmount: 105n * E8S,
      askAmount: E8S / 10n,
    });
    render(
      <OfferList
        offers={[small]}
        quotes={[100n * E8S]}
        nowMs={NOW}
        me={null}
      />,
    );
    const table = screen.getAllByRole("table")[0];
    expect(within(table).getByText("5.0% less")).toBeTruthy();
  });

  it("marks the own offers and hides the action when it cannot be taken", () => {
    const mine = Principal.fromText("aaaaa-aa").toText();
    const waiting = offer({
      id: 7n,
      acceptAfter: BigInt(NOW + 5 * 60_000) * NS,
    });
    const expired = offer({ id: 8n, expiresAt: BigInt(NOW - 1000) * NS });
    const open = offer({ id: 9n });
    render(
      <OfferList
        offers={[waiting, expired, open]}
        quotes={[null, null, null]}
        nowMs={NOW}
        me={mine}
        action={(o) => <button type="button">take {o.id.toString()}</button>}
      />,
    );
    const table = screen.getAllByRole("table")[0];
    expect(within(table).getAllByText("You").length).toBe(3);
    expect(within(table).getByText("Available in 5m")).toBeTruthy();
    expect(within(table).getByText("Expired")).toBeTruthy();
    expect(within(table).queryByText("take 7")).toBeNull();
    expect(within(table).queryByText("take 8")).toBeNull();
    expect(within(table).getByText("take 9")).toBeTruthy();
    expect(within(table).getAllByText("n/a").length).toBe(3);
  });

  it("swaps the tokens for an offer that sells ICP", () => {
    const sellIcp = offer({
      side: "sellIcp" as Side,
      sellAmount: 5n * E8S,
      askAmount: 1_000n * E8S,
    });
    render(
      <OfferList offers={[sellIcp]} quotes={[null]} nowMs={NOW} me={MAKER} />,
    );
    const row = screen
      .getAllByRole("table")[0]
      .querySelector("tbody tr") as HTMLElement;
    const cells = row.querySelectorAll("td");
    expect(cells[2].textContent).toContain("ICP");
    expect(cells[3].textContent).toContain("GOLDAO");
  });
});
