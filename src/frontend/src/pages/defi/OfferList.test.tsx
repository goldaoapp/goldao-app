import { Principal } from "@icp-sdk/core/principal";
import { cleanup, render, screen, within } from "@testing-library/react";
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
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
    createdAt: BigInt(NOW) * NS,
    side: "sellGoldao" as Side,
    sellAmount: 100_000n * E8S,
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
    expect(within(table()).getAllByText("384.6").length).toBeGreaterThan(0);
    expect(within(table()).getByText("100,000")).toBeTruthy();
    expect(within(table()).getByText("260.00")).toBeTruthy();
    expect(within(table()).getByText("+6.9%")).toBeTruthy();
  });

  it("shows the price the maker set, not the rate after fees", () => {
    book({
      bids: [bid({ sellAmount: 279_000_000n, askAmount: 1_057n * E8S })],
      swapFeeBps: 50n,
    });
    expect(within(table()).getByText("378.9")).toBeTruthy();
    expect(within(table()).queryByText("388.0")).toBeNull();
  });

  it("orders each side by the offer price", () => {
    book({
      asks: [
        ask({ id: 1n, sellAmount: 1_000n * E8S, askAmount: 3n * E8S }),
        ask({ id: 2n, sellAmount: 1_200n * E8S, askAmount: 3n * E8S }),
      ],
      bids: [
        bid({ id: 3n, sellAmount: 3n * E8S, askAmount: 1_170n * E8S }),
        bid({ id: 4n, sellAmount: 3n * E8S, askAmount: 1_110n * E8S }),
      ],
    });
    const prices = within(table())
      .getAllByText(/^\d{3}\.\d$/)
      .map((e) => e.textContent);
    expect(prices).toEqual(["333.3", "400.0", "370.0", "390.0"]);
  });

  it("compares the amount received after the escrow fee, in gray with a minus", () => {
    book({
      asks: [ask({ sellAmount: 105n * E8S, askAmount: E8S / 10n })],
      askQuotes: [100n * E8S],
    });
    expect(within(table()).getByText("\u22125.2%")).toBeTruthy();
  });

  it("lists the sell offers above the middle and the buy offers below it", () => {
    book({
      asks: [ask({ id: 1n }), ask({ id: 2n, askAmount: 300n * E8S })],
      bids: [bid({ id: 3n }), bid({ id: 4n, askAmount: 1_100n * E8S })],
      action: (o) => <button type="button">act {o.id.toString()}</button>,
    });
    const order = Array.from(table().querySelectorAll("tbody tr")).map(
      (r) => r.textContent ?? "",
    );
    const at = (needle: string) => order.findIndex((t) => t.includes(needle));
    // Worst ask first, best ask right above the middle.
    expect(at("act 2")).toBeLessThan(at("act 1"));
    expect(at("act 1")).toBeLessThan(at("Last trade"));
    expect(at("Last trade")).toBeLessThan(at("act 3"));
    expect(at("act 3")).toBeLessThan(at("act 4"));
  });

  it("shows the last trade and the ICPSwap rate in the middle", () => {
    book({ asks: [ask()], bids: [bid()], lastRate: 371.4, swapRate: 397.3 });
    expect(within(table()).getByText("371.4")).toBeTruthy();
    expect(within(table()).getByText("397.3")).toBeTruthy();
    expect(within(table()).getByText("Last trade")).toBeTruthy();
  });

  it("keeps the middle when a side is empty", () => {
    book({ asks: [ask()] });
    expect(
      within(table()).getByText("Nobody is buying GOLDAO right now"),
    ).toBeTruthy();
    expect(within(table()).getByText("Last trade")).toBeTruthy();
  });

  it("shows ICP with two decimals and plain column names, each token in its own color", () => {
    book({ asks: [ask({ askAmount: 1_999_970_000n })] });
    expect(within(table()).getByText("19.99").className).toContain("#6d4fb0");
    expect(within(table()).getByText("100,000").className).toContain("#94690f");
    expect(within(table()).getByText("GOLDAO")).toBeTruthy();
    expect(within(table()).getByText("ICP")).toBeTruthy();
  });

  it("shows at most the limit per side with both sides, and every offer of one side alone", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      ask({ id: BigInt(i + 1), askAmount: BigInt(250 + i) * E8S }),
    );
    const action = (o: OfferView) => (
      <button type="button">act {o.id.toString()}</button>
    );
    const view = book({ asks: many, bids: [bid()], action, limit: 10 });
    expect(within(table()).getAllByText(/^act /).length).toBe(11);
    view.rerender(
      <OfferList
        asks={many}
        bids={[bid()]}
        askQuotes={[]}
        bidQuotes={[]}
        nowMs={NOW}
        me={null}
        action={action}
        limit={10}
        view="asks"
      />,
    );
    expect(within(table()).getAllByText(/^act /).length).toBe(12);
    expect(within(table()).queryByText("Last trade")).toBeNull();
    view.rerender(
      <OfferList
        asks={many}
        bids={[bid()]}
        askQuotes={[]}
        bidQuotes={[]}
        nowMs={NOW}
        me={null}
        action={action}
        limit={10}
        view="bids"
      />,
    );
    expect(within(table()).getAllByText(/^act /).length).toBe(1);
  });

  it("marks own offers and shows the action only when it can be taken", () => {
    const mine = Principal.fromText("aaaaa-aa").toText();
    const waiting = ask({
      id: 7n,
      maker: Principal.anonymous(),
      expiresAt: BigInt(NOW - 60_000) * NS,
    });
    const open = ask({ id: 9n, maker: Principal.anonymous() });
    const own = ask({ id: 10n });
    book({
      asks: [waiting, open, own],
      askQuotes: [null, null, null],
      me: mine,
      action: (o) => <button type="button">take {o.id.toString()}</button>,
    });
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
