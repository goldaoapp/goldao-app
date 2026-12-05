import { beforeEach, describe, expect, it, vi } from "vitest";

// The signed ledger actor is replaced: its icrc2_approve answers are set per test.
const answers: Array<Record<string, unknown>> = [];
const sent: Array<{ expires_at: [] | [bigint] }> = [];
vi.mock("@icp-sdk/core/agent", () => ({
  HttpAgent: { create: async () => ({}) },
  Actor: {
    createActor: () => ({
      icrc2_approve: async (a: { expires_at: [] | [bigint] }) => {
        sent.push(a);
        return answers.shift();
      },
    }),
  },
}));

const { approveDesk, GOLDAO_LEDGER } = await import("../lib/goldao-ledger");

const TTL = 600_000;
const approve = () =>
  approveDesk({}, "aaaaa-aa", new Uint8Array(32), 5n, TTL, GOLDAO_LEDGER);

beforeEach(() => {
  answers.length = 0;
  sent.length = 0;
});

describe("approveDesk with a device clock that is behind", () => {
  it("asks once more with the expiry counted from the ledger time", async () => {
    const ledgerTime = 1_800_000_000_000_000_000n;
    answers.push({ Err: { Expired: { ledger_time: ledgerTime } } }, { Ok: 1n });
    await expect(approve()).resolves.toBeUndefined();
    expect(sent).toHaveLength(2);
    expect(sent[1].expires_at).toEqual([ledgerTime + BigInt(TTL) * 1_000_000n]);
  });

  it("does not loop: a second refusal is reported", async () => {
    const e = { Err: { Expired: { ledger_time: 1n } } };
    answers.push(e, e);
    await expect(approve()).rejects.toThrow(/date and time/);
    expect(sent).toHaveLength(2);
  });

  it("asks only once when the ledger accepts", async () => {
    answers.push({ Ok: 1n });
    await approve();
    expect(sent).toHaveLength(1);
  });
});
