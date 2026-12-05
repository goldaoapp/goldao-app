// Wallet data of the DeFi page: balances read straight from the ledgers, and the guarded send.
import { useAuth } from "@/context/AuthContext";
import { POOLS } from "@/lib/api";
import {
  DEFI_CANISTER,
  type Failure,
  type Pass,
  REFRESH_WAIT_MS,
  runSend,
  withTimeout,
} from "@/lib/defi-actions";
import type { Asset } from "@/lib/defi-format";
import {
  GOLDAO_LEDGER,
  GOLDAO_TEST_LEDGER,
  ICP_LEDGER,
  fetchWalletBalance,
  transferTokens,
} from "@/lib/goldao-ledger";
import { useInternetIdentity } from "@/lib/internet-identity";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

const KEY = ["defi", "wallet"];

export const LEDGER_OF: Record<Asset, string> = {
  GOLDAO: GOLDAO_LEDGER,
  ICP: ICP_LEDGER,
};

/** Wallet balances of the signed-in person, from the ledgers and not from the backend. */
export function useWalletBalances() {
  const { principalId } = useAuth();
  return useQuery({
    queryKey: [...KEY, principalId],
    queryFn: async (): Promise<Record<Asset, bigint>> => {
      const me = principalId as string;
      const [GOLDAO, ICP] = await Promise.all([
        fetchWalletBalance(me, GOLDAO_LEDGER),
        fetchWalletBalance(me, ICP_LEDGER),
      ]);
      return { GOLDAO, ICP };
    },
    enabled: !!principalId,
    refetchInterval: 15_000,
  });
}

/** Addresses the wallet refuses to send to: the ledgers, the pool and this app's own canister. */
export function useBlockedRecipients(): { list: string[]; ready: boolean } {
  return { ready: true, list: BLOCKED };
}

const BLOCKED = [
  GOLDAO_LEDGER,
  GOLDAO_TEST_LEDGER,
  ICP_LEDGER,
  POOLS.GOLDAO_ICP.id,
  DEFI_CANISTER,
];

/** Sends tokens from the person's wallet after every check has been repeated. */
export function useSendTokens() {
  const { principalId } = useAuth();
  const { identity } = useInternetIdentity();
  const queryClient = useQueryClient();
  const blocked = useBlockedRecipients();

  return useCallback(
    async (input: {
      asset: Asset;
      to: string;
      amount: bigint;
    }): Promise<Pass | Failure> => {
      const signer = identity?.getPrincipal().toText();
      if (
        !principalId ||
        !identity ||
        signer !== principalId ||
        !blocked.ready
      ) {
        return {
          ok: false,
          code: "session",
          message: "Sign in again to continue.",
        };
      }
      const result = await runSend(
        {
          me: principalId,
          blocked: blocked.list,
          readBalance: (a) => fetchWalletBalance(principalId, LEDGER_OF[a]),
          transfer: (a, to, amount) =>
            transferTokens(identity, LEDGER_OF[a], to, amount),
        },
        input,
      );
      await withTimeout(
        queryClient.invalidateQueries({ queryKey: KEY }),
        REFRESH_WAIT_MS,
        undefined,
      );
      return result;
    },
    [principalId, identity, blocked.ready, blocked.list, queryClient],
  );
}
