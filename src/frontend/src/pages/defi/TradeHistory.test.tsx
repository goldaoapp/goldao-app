import { Principal } from "@icp-sdk/core/principal";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogEntry, TradeView } from "../../backend";

const E8S = 100_000_000n;
const NOW_NS = BigInt(Date.now()) * 1_000_000n;
const DAY_NS = 86_400_000_000_000n;
const ME = Principal.fromText("aaaaa-aa");

// 23 trades, oldest first as the backend returns them.
const trades: TradeView[] = Array.from({ length: 23 }, (_, i) => ({
  at: NOW_NS - BigInt(23 - i) * 60_000_000_000n,
  icp: 10n * E8S,
  goldao: BigInt(3_700 + i) * E8S,
  side: "sellGoldao" as never,
  askBlock: BigInt(1_000 + i),
  payoutBlock: BigInt(2_000 + i),
  offerId: BigInt(i + 1),
  n: 1n,
}));
const activity: LogEntry[] = [
  { at: NOW_NS - 2n * DAY_NS, by: ME, code: "created", text: "", offerId: 1n },
  { at: NOW_NS - DAY_NS, by: ME, code: "created", text: "", offerId: 2n },
  {
    at: NOW_NS - DAY_NS,
    by: Principal.anonymous(),
    code: "created",
    text: "",
    offerId: 3n,
  },
  { at: NOW_NS, by: ME, code: "created", text: "", offerId: 4n },
];

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ principalId: ME.toText() }),
}));
vi.mock("./useDefi", () => ({
  useRecentTrades: () => ({ data: trades, isLoading: false, isError: false }),
  useActivity: () => ({ data: activity, isLoading: false, isError: false }),
}));

import TradeHistory from "./TradeHistory";

afterEach(cleanup);
const bodyRows = () => screen.getByRole("table").querySelectorAll("tbody tr");

describe("TradeHistory", () => {
  it("says it is the history of the whole desk", () => {
    render(<TradeHistory />);
    expect(screen.getByRole("heading", { name: "Desk history" })).toBeTruthy();
    expect(screen.getByText(/from all holders/)).toBeTruthy();
  });

  it("shows ten trades per page, newest first", () => {
    render(<TradeHistory />);
    expect(bodyRows().length).toBe(10);
    expect(bodyRows()[0].textContent).toContain("3,722");
    const next = screen.getByRole("button", { name: "Next page" });
    fireEvent.click(next);
    fireEvent.click(next);
    expect(screen.getByText("3 / 3")).toBeTruthy();
    expect(bodyRows().length).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(bodyRows().length).toBe(10);
    expect(
      (screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("links both ledger blocks of a trade", () => {
    render(<TradeHistory />);
    const links = within(bodyRows()[0] as HTMLElement).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://dashboard.internetcomputer.org/tokens/tx/1022",
      "https://dashboard.internetcomputer.org/tokens/tyyy3-4aaaa-aaaaq-aab7a-cai/tx/2022",
    ]);
  });

  it("groups the activity by day, newest day open", () => {
    render(<TradeHistory />);
    fireEvent.click(screen.getByRole("button", { name: "Activity" }));
    const today = screen.getByRole("button", { name: /Today/ });
    const yesterday = screen.getByRole("button", { name: /Yesterday/ });
    expect(today.getAttribute("aria-expanded")).toBe("true");
    expect(yesterday.getAttribute("aria-expanded")).toBe("false");
    expect(yesterday.textContent).toContain("2 events");
    expect(screen.getAllByText("You").length).toBe(1);
    fireEvent.click(yesterday);
    expect(yesterday.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByText("You").length).toBe(2);
    fireEvent.click(today);
    expect(today.getAttribute("aria-expanded")).toBe("false");
  });
});
