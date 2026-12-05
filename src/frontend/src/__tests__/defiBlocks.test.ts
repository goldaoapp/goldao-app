import { Principal } from "@icp-sdk/core/principal";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OfferView } from "../backend";

// Ledger answers by canister id, set per test. The real agent is never created.
const services: Record<string, Record<string, (...a: never[]) => unknown>> = {};
vi.mock("@dfinity/agent", () => ({
  HttpAgent: { create: async () => ({}) },
  Actor: {
    createActor: (_idl: unknown, { canisterId }: { canisterId: string }) =>
      services[canisterId],
  },
}));

const { checkAskBlock } = await import("../lib/defi-blocks");
const { DEFI_CANISTER, DEFI_SPENDER_SUB } = await import("../lib/defi-actions");

const GOLDAO = "tyyy3-4aaaa-aaaaq-aab7a-cai";
const ICP = "ryjl3-tyaaa-aaaaa-aaaba-cai";
const ARCHIVE = "qjdve-lqaaa-aaaaa-aaaeq-cai";
const maker = Principal.fromText("aaaaa-aa");
const taker = Principal.fromText("2vxsx-fae");
const desk = Principal.fromText(DEFI_CANISTER);
const enc = (t: string) => new TextEncoder().encode(t);

// An offer that sells ICP: the taker pays 1000 GOLDAO on the GOLDAO ledger.
const sellIcp = {
  id: 7n,
  side: "sellIcp",
  sellAmount: 100_000_000n,
  askAmount: 100_000_000_000n,
  maker,
  taker,
} as unknown as OfferView;
// An offer that sells GOLDAO: the taker pays 1 ICP on the ICP ledger.
const sellGoldao = {
  ...sellIcp,
  id: 8n,
  side: "sellGoldao",
  sellAmount: 100_000_000_000n,
  askAmount: 100_000_000n,
} as unknown as OfferView;

const icrcTx = (over: Record<string, unknown> = {}) => ({
  kind: "transfer",
  transfer: [
    {
      from: { owner: taker, subaccount: [] },
      to: { owner: maker, subaccount: [] },
      amount: 100_000_000_000n,
      memo: [enc("d7:a")],
      spender: [{ owner: desk, subaccount: [DEFI_SPENDER_SUB] }],
      ...over,
    },
  ],
});

beforeEach(() => {
  for (const k of Object.keys(services)) delete services[k];
});

describe("checkAskBlock on the GOLDAO ledger", () => {
  it("passes when the block is the taker payment of the offer", async () => {
    services[GOLDAO] = {
      get_transactions: async () => ({
        first_index: 55n,
        transactions: [icrcTx()],
        archived_transactions: [],
      }),
    };
    const r = await checkAskBlock(sellIcp, 55n);
    expect(r.ok).toBe(true);
  });

  it("follows the archive when the block is archived", async () => {
    services[GOLDAO] = {
      get_transactions: async () => ({
        first_index: 900n,
        transactions: [],
        archived_transactions: [
          {
            start: 0n,
            length: 800n,
            callback: [Principal.fromText(ARCHIVE), "get_transactions"],
          },
        ],
      }),
    };
    services[ARCHIVE] = {
      get_transactions: async () => ({ transactions: [icrcTx()] }),
    };
    const r = await checkAskBlock(sellIcp, 12n);
    expect(r.ok).toBe(true);
  });

  it("fails when amount, memo, payer or spender do not match", async () => {
    for (const [over, label] of [
      [{ amount: 1n }, "Amount"],
      [{ memo: [enc("d8:a")] }, "Memo"],
      [{ from: { owner: maker, subaccount: [] } }, "From (taker)"],
      [{ spender: [] }, "Taken by the desk"],
    ] as const) {
      services[GOLDAO] = {
        get_transactions: async () => ({
          first_index: 1n,
          transactions: [icrcTx(over)],
          archived_transactions: [],
        }),
      };
      const r = await checkAskBlock(sellIcp, 1n);
      expect(r.ok).toBe(false);
      expect(r.checks.find((c) => c.label === label)?.ok).toBe(false);
    }
  });

  it("fails when the block holds no transfer", async () => {
    services[GOLDAO] = {
      get_transactions: async () => ({
        first_index: 3n,
        transactions: [{ kind: "approve", transfer: [] }],
        archived_transactions: [],
      }),
    };
    const r = await checkAskBlock(sellIcp, 3n);
    expect(r.ok).toBe(false);
  });
});

describe("checkAskBlock on the ICP ledger", () => {
  const ids: Record<string, number[]> = {
    taker: Array(32).fill(1),
    maker: Array(32).fill(2),
    spender: Array(32).fill(3),
  };
  const icpLedger = (block: unknown, archived = false) => ({
    account_identifier: async (a: {
      owner: Principal;
      subaccount: unknown[];
    }) =>
      a.owner.toText() === taker.toText()
        ? ids.taker
        : a.owner.toText() === maker.toText()
          ? ids.maker
          : a.subaccount.length
            ? ids.spender
            : Array(32).fill(9),
    query_blocks: async () =>
      archived
        ? {
            first_block_index: 500n,
            blocks: [],
            archived_blocks: [
              {
                start: 0n,
                length: 500n,
                callback: [Principal.fromText(ARCHIVE), "get_blocks"],
              },
            ],
          }
        : { first_block_index: 40n, blocks: [block], archived_blocks: [] },
  });
  const block = (over: Record<string, unknown> = {}) => ({
    transaction: {
      icrc1_memo: [enc("d8:a")],
      operation: [
        {
          Transfer: {
            from: ids.taker,
            to: ids.maker,
            amount: { e8s: 100_000_000n },
            fee: { e8s: 10_000n },
            spender: [ids.spender],
            ...over,
          },
        },
      ],
    },
  });

  it("passes when the block is the taker payment of the offer", async () => {
    services[ICP] = icpLedger(block());
    const r = await checkAskBlock(sellGoldao, 40n);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("follows the archive callback", async () => {
    services[ICP] = icpLedger(null, true);
    services[ARCHIVE] = {
      get_blocks: async () => ({ Ok: { blocks: [block()] } }),
    };
    const r = await checkAskBlock(sellGoldao, 7n);
    expect(r.ok).toBe(true);
  });

  it("fails on a payment to another account", async () => {
    services[ICP] = icpLedger(block({ to: Array(32).fill(5) }));
    const r = await checkAskBlock(sellGoldao, 40n);
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.label === "To (maker)")?.ok).toBe(false);
  });
});
