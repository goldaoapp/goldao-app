import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const state = { fail: false };
const actor = {
  defiOpenOffers: vi.fn(async () => {
    if (state.fail) throw new Error("net");
    return { offers: [{ id: 1n }], total: 1n };
  }),
};
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ actor, principalId: "me" }),
}));
vi.mock("@/hooks/useBackendActor", () => ({ loadEnv: async () => ({}) }));
vi.mock("@/lib/defi-format", () => ({
  mergeOfferPages: (pages: unknown[][]) => pages.flat(),
  swapDirection: () => true,
  takerLegs: () => ({}),
}));

import { useOpenOffers } from "./useDefi";

describe("useOpenOffers", () => {
  it("keeps the offers and reports no error when a later refresh fails", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const book = renderHook(() => useOpenOffers("sellGoldao" as never, 10), {
      wrapper,
    });
    await waitFor(() => expect(book.result.current.offers.length).toBe(1));
    state.fail = true;
    await act(async () => {
      await client.refetchQueries();
    });
    await waitFor(() =>
      expect(
        client.getQueryState(["defi", "open", "sellGoldao", 0])?.status,
      ).toBe("error"),
    );
    expect(book.result.current.offers.length).toBe(1);
    expect(book.result.current.isError).toBe(false);
  });

  it("reports the error when nothing was read yet", async () => {
    state.fail = true;
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const book = renderHook(() => useOpenOffers("sellIcp" as never, 10), {
      wrapper,
    });
    await waitFor(() => expect(book.result.current.isError).toBe(true));
  });
});
