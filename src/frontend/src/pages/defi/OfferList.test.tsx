import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { OfferView, Side } from "../../backend";
import OfferList from "./OfferList";

const E8S = 100_000_000n;
const NS = 1_000_000n;
const NOW = 1_700_000_000_000;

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

const ask = (over: Partial<OfferView> = {}) => offer(over);
const bid = (over: Partial<OfferView> = {}) =>
  offer({
    side: "sellIcp" as Side,
    sellAmount: 2n * E8S,
    askAmount: 1_000n * E8S,
    ...over,
  });

function book(props: Partial<React.ComponentProps<typeof OfferList>> = {}) {
  return render(
    <OfferList
      asks={[]}
      bids={[]}
      askQuotes={[]}
      bidQuotes={[]}
      nowMs={NOW}
      me={null}
      {...props}
    />,
  );
}

const table = () => screen.getAllByRole("table")[0];

describe("OfferList", () => {
  it("shows price, amounts and the short comparison of a sell offer", () => {
    book({ asks: [ask()], askQuotes: [93_500n * E8S] });
    expect(within(table()).getAllByText("0.00260").length).toBeGreaterThan(0);
    expect(within(table()).getByText("100,000")).toBeTruthy();
    expect(within(table()).getByText("260")).toBeTruthy();
    expect(within(table()).getByText("+6.9%")).toBeTruthy();
  });

  it("compares the amount received after the escrow fee, in gray with a minus", () => {
    book({
      asks: [ask({ sellAmount: 105n * E8S, askAmount: E8S / 10n })],
      askQuotes: [100n * E8S],
    });
    expect(within(table()).getByText("\u22125.0%")).toBeTruthy();
  });

  it("lists the sell offers above the middle and the buy offers below it", () => {
    book({
      asks: [ask({ id: 1n }), ask({ id: 2n, askAmount: 300n * E8S })],
      bids: [bid({ id: 3n }), bid({ id: 4n, askAmount: 900n * E8S })],
      action: (o) => <button type="button">act {o.id.toString()}</button>,
    });
    const order = Array.from(table().querySelectorAll("tbody tr")).map(
      (r) => r.textContent ?? "",
    );
    const at = (needle: string) => order.findIndex((t) => t.includes(needle));
    // Worst ask first, best ask right above the middle.
    expect(at("act 2")).toBeLessThan(at("act 1"));
    expect(at("act 1")).toBeLessThan(at("You buy at"));
    expect(at("You sell at")).toBeLessThan(at("act 3"));
    expect(at("act 3")).toBeLessThan(at("act 4"));
  });

  it("shows the best prices and the spread in the middle", () => {
    book({
      asks: [ask({ askAmount: 260n * E8S })],
      bids: [bid({ sellAmount: 100n * E8S, askAmount: 40_000n * E8S })],
    });
    // Best buy price 0.00260, best sell price 0.0025: ask is 4.0% above.
    expect(within(table()).getByText("You buy at")).toBeTruthy();
    expect(within(table()).getByText("You sell at")).toBeTruthy();
    expect(within(table()).getByText("Spread")).toBeTruthy();
  });

  it("shows Crossed book when a buyer offers more than a seller asks", () => {
    book({
      asks: [ask({ askAmount: 200n * E8S })],
      bids: [bid({ sellAmount: 100n * E8S, askAmount: 30_000n * E8S })],
    });
    expect(within(table()).getByText("Crossed book")).toBeTruthy();
    expect(within(table()).queryByText("Spread")).toBeNull();
  });

  it("does not show Crossed book when the prices do not cross", () => {
    book({ asks: [ask()], bids: [bid()] });
    expect(within(table()).queryByText("Crossed book")).toBeNull();
  });

  it("keeps the middle when a side is empty", () => {
    book({ asks: [ask()] });
    expect(
      within(table()).getByText("Nobody is buying GOLDAO right now"),
    ).toBeTruthy();
    expect(within(table()).getByText("You sell at")).toBeTruthy();
  });

  it("shows Show 10 more only when asked for, on each side", () => {
    let asks = 0;
    let bids = 0;
    book({
      asks: [ask()],
      bids: [bid()],
      onMoreAsks: () => {
        asks += 1;
      },
      onMoreBids: () => {
        bids += 1;
      },
    });
    const more = screen.getAllByText("Show 10 more");
    expect(more.length).toBe(2);
    fireEvent.click(more[0]);
    fireEvent.click(more[1]);
    expect([asks, bids]).toEqual([1, 1]);
  });

  it("hides Show 10 more when there is nothing else to load", () => {
    book({ asks: [ask()], bids: [bid()] });
    expect(screen.queryByText("Show 10 more")).toBeNull();
  });

  it("marks own offers and shows the action only when it can be taken", () => {
    const mine = Principal.fromText("aaaaa-aa").toText();
    const waiting = ask({
      id: 7n,
      maker: Principal.anonymous(),
      acceptAfter: BigInt(NOW + 5 * 60_000) * NS,
    });
    const open = ask({ id: 9n, maker: Principal.anonymous() });
    const own = ask({ id: 10n });
    book({
      asks: [waiting, open, own],
      askQuotes: [null, null, null],
      me: mine,
      action: (o) => <button type="button">take {o.id.toString()}</button>,
    });
    expect(within(table()).getByText("In 5m")).toBeTruthy();
    expect(within(table()).queryByText("take 7")).toBeNull();
    expect(within(table()).getByText("take 9")).toBeTruthy();
    expect(within(table()).getByText("take 10")).toBeTruthy();
    expect(within(table()).getAllByText("you").length).toBe(1);
    expect(within(table()).getAllByText("n/a").length).toBe(3);
  });

  it("uses the quote of the bid for a buy offer, not the one of an ask", () => {
    book({
      asks: [ask()],
      bids: [bid()],
      askQuotes: [null],
      bidQuotes: [null],
    });
    expect(within(table()).getAllByText("n/a").length).toBe(2);
  });
});
