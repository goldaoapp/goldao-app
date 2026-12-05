import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const { approveDesk, approveSpender, GOLDAO_LEDGER } = await import(
  "../lib/goldao-ledger"
);

/** Expiry given by the desk flow: the time of the canister plus ten minutes. */
const AT = 1_800_000_000_000_000_000n;
const desk = () =>
  approveDesk({}, "aaaaa-aa", new Uint8Array(32), 5n, AT, GOLDAO_LEDGER);

beforeEach(() => {
  answers.length = 0;
  sent.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe("approveDesk", () => {
  it("sends the expiry it is given, whatever the clock of the device says", async () => {
    vi.spyOn(Date, "now").mockReturnValue(0);
    answers.push({ Ok: 1n });
    await desk();
    expect(sent).toHaveLength(1);
    expect(sent[0].expires_at).toEqual([AT]);
  });

  it("asks only once and reports a refusal", async () => {
    answers.push({ Err: { Expired: { ledger_time: AT + 1n } } });
    await expect(desk()).rejects.toThrow(/rejected/);
    expect(sent).toHaveLength(1);
  });
});

describe("approveSpender of the game", () => {
  it("still asks once more with the ledger time when the device clock is behind", async () => {
    const ledgerTime = 1_800_000_000_000_000_000n;
    answers.push({ Err: { Expired: { ledger_time: ledgerTime } } }, { Ok: 1n });
    await approveSpender({}, "aaaaa-aa", 5n, 600_000, GOLDAO_LEDGER);
    expect(sent).toHaveLength(2);
    expect(sent[1].expires_at).toEqual([ledgerTime + 600_000n * 1_000_000n]);
  });
});
