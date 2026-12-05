// Admin calls of the DeFi desk. The backend checks the caller on every one of them: showing the
// panel only to admins is a convenience, not the protection.
import { useAuth } from "@/context/AuthContext";
import { REFRESH_WAIT_MS, withTimeout } from "@/lib/defi-actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { AdminView__1, Backend } from "../../backend";

const KEY = ["defi", "admin"] as const;

type Reply<T> = { __kind__: "ok"; ok: T } | { __kind__: "err"; err: string };

/** The reply of an admin call, or the reason the backend gave. */
function unwrap<T>(r: Reply<T>): T {
  if (r.__kind__ === "err") throw new Error(r.err);
  return r.ok;
}

/** State of the desk for admins. Refused by the backend for anyone else. */
export function useAdminView(enabled: boolean) {
  const { actor } = useAuth();
  return useQuery<AdminView__1>({
    queryKey: KEY,
    queryFn: async () => unwrap(await actor!.defiAdminView()),
    enabled: enabled && !!actor,
    refetchInterval: 30_000,
    retry: false,
  });
}

export type AdminActions = {
  setPaused: (paused: boolean) => Promise<void>;
  verifyLedgers: () => Promise<void>;
  escrowBalance: (id: bigint) => Promise<bigint>;
  resolve: (id: bigint, askBlock: bigint | null) => Promise<void>;
  refund: (id: bigint) => Promise<void>;
  sendSwapFee: (id: bigint) => Promise<void>;
  advance: (id: bigint) => Promise<void>;
};

export function useAdminActions(): AdminActions {
  const { actor } = useAuth();
  const queryClient = useQueryClient();
  const refresh = useCallback(
    () =>
      Promise.all(
        ["admin", "config", "open", "mine", "summary", "trades"].map((k) =>
          queryClient.invalidateQueries({ queryKey: ["defi", k] }),
        ),
      ),
    [queryClient],
  );
  const run = useCallback(
    async <T>(call: (a: Backend) => Promise<T>): Promise<T> => {
      if (!actor) throw new Error("Sign in again to continue.");
      try {
        return await call(actor);
      } finally {
        await withTimeout(refresh(), REFRESH_WAIT_MS, []);
      }
    },
    [actor, refresh],
  );
  return {
    setPaused: (paused) =>
      run(async (a) => unwrap(await a.defiAdminSetPaused(paused))).then(
        () => undefined,
      ),
    verifyLedgers: () =>
      run(async (a) => unwrap(await a.defiAdminVerifyLedgers())).then(
        () => undefined,
      ),
    escrowBalance: (id) =>
      run(async (a) => unwrap(await a.defiAdminEscrowBalance(id))),
    resolve: (id, askBlock) =>
      run(async (a) => unwrap(await a.defiAdminResolve(id, askBlock))).then(
        () => undefined,
      ),
    refund: (id) =>
      run(async (a) => unwrap(await a.defiAdminRefund(id))).then(
        () => undefined,
      ),
    sendSwapFee: (id) =>
      run(async (a) => unwrap(await a.defiAdminSendSwapFee(id))).then(
        () => undefined,
      ),
    advance: (id) =>
      run(async (a) => unwrap(await a.defiAdvance(id))).then(() => undefined),
  };
}
