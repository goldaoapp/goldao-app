// A send without a confirmed result is kept in this browser, so it can be repeated as the same
// transfer. The ledger never executes it twice.
import type { Asset } from "./defi-format";

export type PendingSend = {
  asset: Asset;
  to: string;
  amount: bigint;
  createdAtNs: bigint;
};

const keyOf = (me: string) => `goldao-pending-send:${me}`;

export function readPendingSend(me: string): PendingSend | null {
  try {
    const raw = localStorage.getItem(keyOf(me));
    if (!raw) return null;
    const v = JSON.parse(raw) as Record<string, string>;
    if (v.asset !== "GOLDAO" && v.asset !== "ICP") return null;
    return {
      asset: v.asset,
      to: String(v.to),
      amount: BigInt(v.amount),
      createdAtNs: BigInt(v.createdAtNs),
    };
  } catch {
    return null;
  }
}

export function savePendingSend(me: string, send: PendingSend): void {
  try {
    localStorage.setItem(
      keyOf(me),
      JSON.stringify({
        asset: send.asset,
        to: send.to,
        amount: send.amount.toString(),
        createdAtNs: send.createdAtNs.toString(),
      }),
    );
  } catch {
    // Without storage the send still works, only the repeat is not offered.
  }
}

export function clearPendingSend(me: string): void {
  try {
    localStorage.removeItem(keyOf(me));
  } catch {
    // Nothing to remove without storage.
  }
}
