import { describe, expect, it } from "vitest";
import {
  GOLDAO_LEDGER,
  GOLDAO_TEST_LEDGER,
  ICP_LEDGER,
  approveDesk,
  approveSpender,
  assertKnownLedger,
  transferTokens,
} from "./goldao-ledger";

describe("assertKnownLedger", () => {
  it("accepts the real ledger, the test ledger and no id", () => {
    expect(() => assertKnownLedger(GOLDAO_LEDGER)).not.toThrow();
    expect(() => assertKnownLedger(GOLDAO_TEST_LEDGER)).not.toThrow();
    expect(() => assertKnownLedger(undefined)).not.toThrow();
  });

  it("keeps the ICP ledger out of the game path", async () => {
    expect(() => assertKnownLedger(ICP_LEDGER)).toThrow(/Unknown ledger/);
    await expect(
      approveSpender({}, "aaaaa-aa", 1n, 1000, ICP_LEDGER),
    ).rejects.toThrow(/Unknown ledger/);
  });

  it("lets the desk path use GOLDAO and ICP but not the test ledger", async () => {
    await expect(
      approveDesk(
        {},
        "aaaaa-aa",
        new Uint8Array(32),
        1n,
        1000n,
        GOLDAO_TEST_LEDGER,
      ),
    ).rejects.toThrow(/Unknown ledger/);
    expect(() =>
      assertKnownLedger(ICP_LEDGER, [GOLDAO_LEDGER, ICP_LEDGER]),
    ).not.toThrow();
  });

  it("rejects any other ledger", () => {
    expect(() => assertKnownLedger("aaaaa-aa")).toThrow(/Unknown ledger/);
  });
});

describe("transferTokens", () => {
  it("refuses any ledger that is not GOLDAO or ICP before signing", async () => {
    await expect(
      transferTokens({}, GOLDAO_TEST_LEDGER, "aaaaa-aa", 1n),
    ).rejects.toThrow(/Unknown ledger/);
    await expect(
      transferTokens({}, "aaaaa-aa", "aaaaa-aa", 1n),
    ).rejects.toThrow(/Unknown ledger/);
  });

  it("refuses a zero amount", async () => {
    await expect(
      transferTokens({}, GOLDAO_LEDGER, "aaaaa-aa", 0n),
    ).rejects.toThrow(/amount/);
  });
});
