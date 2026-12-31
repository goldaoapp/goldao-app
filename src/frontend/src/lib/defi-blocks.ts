/**
 * Reads one block of the GOLDAO or ICP ledger, to check the taker payment of a desk offer before an
 * admin confirms it. Read only: nothing here signs or sends anything.
 *
 * GOLDAO (SNS ledger): get_transactions, following the archive callback when the block is archived.
 * ICP ledger: query_blocks, following the archive callback; accounts are AccountIdentifiers, which
 * the ledger itself computes with account_identifier.
 */

import { Actor, HttpAgent } from "@dfinity/agent";
import { IDL } from "@dfinity/candid";
import { Principal } from "@icp-sdk/core/principal";
import type { OfferView } from "../backend";
import { DEFI_CANISTER, DEFI_SPENDER_SUB } from "./defi-actions";
import { type Asset, takerLegs } from "./defi-format";
import { GOLDAO_LEDGER, ICP_LEDGER } from "./goldao-ledger";

const HOST = "https://icp-api.io";

/** A transfer read from a ledger block. Accounts are principal text (GOLDAO) or hex (ICP). */
export type BlockTransfer = {
  from: string;
  to: string;
  spender: string | null;
  amount: bigint;
  memo: string | null;
};

export type BlockCheck = {
  label: string;
  expected: string;
  found: string;
  ok: boolean;
};

// GOLDAO (ICRC-1 SNS ledger). Only the fields read here are declared; Candid ignores the rest.
const IcrcAccount = IDL.Record({
  owner: IDL.Principal,
  subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)),
});
const IcrcTransfer = IDL.Record({
  from: IcrcAccount,
  to: IcrcAccount,
  amount: IDL.Nat,
  memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
  spender: IDL.Opt(IcrcAccount),
});
const IcrcTransaction = IDL.Record({
  kind: IDL.Text,
  transfer: IDL.Opt(IcrcTransfer),
});
const GetTxRequest = IDL.Record({ start: IDL.Nat, length: IDL.Nat });
const TxRange = IDL.Record({ transactions: IDL.Vec(IcrcTransaction) });
const IcrcArchiveFn = IDL.Func([GetTxRequest], [TxRange], ["query"]);
const GetTxResponse = IDL.Record({
  first_index: IDL.Nat,
  transactions: IDL.Vec(IcrcTransaction),
  archived_transactions: IDL.Vec(
    IDL.Record({ start: IDL.Nat, length: IDL.Nat, callback: IcrcArchiveFn }),
  ),
});
const icrcLedgerIdl: IDL.InterfaceFactory = () =>
  IDL.Service({
    get_transactions: IDL.Func([GetTxRequest], [GetTxResponse], ["query"]),
  });
const icrcArchiveIdl =
  (method: string): IDL.InterfaceFactory =>
  () =>
    IDL.Service({ [method]: IcrcArchiveFn });

// ICP ledger.
const Tokens = IDL.Record({ e8s: IDL.Nat64 });
const IcpOperation = IDL.Variant({
  Mint: IDL.Record({ to: IDL.Vec(IDL.Nat8), amount: Tokens }),
  Burn: IDL.Record({
    from: IDL.Vec(IDL.Nat8),
    spender: IDL.Opt(IDL.Vec(IDL.Nat8)),
    amount: Tokens,
  }),
  Transfer: IDL.Record({
    from: IDL.Vec(IDL.Nat8),
    to: IDL.Vec(IDL.Nat8),
    amount: Tokens,
    fee: Tokens,
    spender: IDL.Opt(IDL.Vec(IDL.Nat8)),
  }),
  Approve: IDL.Record({
    from: IDL.Vec(IDL.Nat8),
    spender: IDL.Vec(IDL.Nat8),
    allowance_e8s: IDL.Int,
    allowance: Tokens,
    fee: Tokens,
    expires_at: IDL.Opt(IDL.Record({ timestamp_nanos: IDL.Nat64 })),
    expected_allowance: IDL.Opt(Tokens),
  }),
});
const IcpBlock = IDL.Record({
  transaction: IDL.Record({
    icrc1_memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    operation: IDL.Opt(IcpOperation),
  }),
});
const GetBlocksArgs = IDL.Record({ start: IDL.Nat64, length: IDL.Nat64 });
const IcpArchiveResult = IDL.Variant({
  Ok: IDL.Record({ blocks: IDL.Vec(IcpBlock) }),
  Err: IDL.Reserved,
});
const IcpArchiveFn = IDL.Func([GetBlocksArgs], [IcpArchiveResult], ["query"]);
const QueryBlocksResponse = IDL.Record({
  first_block_index: IDL.Nat64,
  blocks: IDL.Vec(IcpBlock),
  archived_blocks: IDL.Vec(
    IDL.Record({ start: IDL.Nat64, length: IDL.Nat64, callback: IcpArchiveFn }),
  ),
});
const icpLedgerIdl: IDL.InterfaceFactory = () =>
  IDL.Service({
    query_blocks: IDL.Func([GetBlocksArgs], [QueryBlocksResponse], ["query"]),
    account_identifier: IDL.Func([IcrcAccount], [IDL.Vec(IDL.Nat8)], ["query"]),
  });
const icpArchiveIdl =
  (method: string): IDL.InterfaceFactory =>
  () =>
    IDL.Service({ [method]: IcpArchiveFn });

type Opt<T> = [] | [T];
type RawAccount = { owner: Principal; subaccount: Opt<Uint8Array | number[]> };
type RawIcrcTransfer = {
  from: RawAccount;
  to: RawAccount;
  amount: bigint;
  memo: Opt<Uint8Array | number[]>;
  spender: Opt<RawAccount>;
};
type RawIcrcTx = { kind: string; transfer: Opt<RawIcrcTransfer> };
type RawIcpOp = {
  Transfer?: {
    from: Uint8Array | number[];
    to: Uint8Array | number[];
    amount: { e8s: bigint };
    spender: Opt<Uint8Array | number[]>;
  };
};
type RawIcpBlock = {
  transaction: {
    icrc1_memo: Opt<Uint8Array | number[]>;
    operation: Opt<RawIcpOp>;
  };
};
type Callback = [{ toText(): string }, string];

let agentPromise: Promise<HttpAgent> | null = null;
const agent = () => {
  if (!agentPromise) agentPromise = HttpAgent.create({ host: HOST });
  return agentPromise;
};
const actor = async <T>(idl: IDL.InterfaceFactory, canisterId: string) =>
  Actor.createActor(idl, { agent: await agent(), canisterId }) as unknown as T;

const hex = (b: Uint8Array | number[]) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const memoText = (m: Opt<Uint8Array | number[]>): string | null => {
  if (m.length === 0) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(m[0]),
    );
  } catch {
    return `0x${hex(m[0])}`;
  }
};
const isDefaultSub = (s: Opt<Uint8Array | number[]>) =>
  s.length === 0 || Array.from(s[0]).every((x) => x === 0);
const accountText = (a: RawAccount): string =>
  isDefaultSub(a.subaccount)
    ? a.owner.toText()
    : `${a.owner.toText()}.${hex(a.subaccount[0] as Uint8Array)}`;

async function goldaoTransfer(index: bigint): Promise<BlockTransfer | null> {
  type Ledger = {
    get_transactions: (r: { start: bigint; length: bigint }) => Promise<{
      first_index: bigint;
      transactions: RawIcrcTx[];
      archived_transactions: {
        start: bigint;
        length: bigint;
        callback: Callback;
      }[];
    }>;
  };
  const ledger = await actor<Ledger>(icrcLedgerIdl, GOLDAO_LEDGER);
  const r = await ledger.get_transactions({ start: index, length: 1n });
  let tx: RawIcrcTx | undefined;
  if (r.transactions.length > 0 && r.first_index === index) {
    tx = r.transactions[0];
  } else {
    const range = r.archived_transactions.find(
      (a) => a.start <= index && index < a.start + a.length,
    );
    if (!range) return null;
    const [canister, method] = range.callback;
    const archive = await actor<
      Record<string, (q: unknown) => Promise<{ transactions: RawIcrcTx[] }>>
    >(icrcArchiveIdl(method), canister.toText());
    tx = (await archive[method]({ start: index, length: 1n })).transactions[0];
  }
  const t = tx?.transfer[0];
  if (!t) return null;
  return {
    from: accountText(t.from),
    to: accountText(t.to),
    spender: t.spender.length ? accountText(t.spender[0]) : null,
    amount: t.amount,
    memo: memoText(t.memo),
  };
}

async function icpTransfer(index: bigint): Promise<BlockTransfer | null> {
  type Ledger = {
    query_blocks: (r: { start: bigint; length: bigint }) => Promise<{
      first_block_index: bigint;
      blocks: RawIcpBlock[];
      archived_blocks: { start: bigint; length: bigint; callback: Callback }[];
    }>;
  };
  const ledger = await actor<Ledger>(icpLedgerIdl, ICP_LEDGER);
  const r = await ledger.query_blocks({ start: index, length: 1n });
  let block: RawIcpBlock | undefined;
  if (r.blocks.length > 0 && r.first_block_index === index) {
    block = r.blocks[0];
  } else {
    const range = r.archived_blocks.find(
      (a) => a.start <= index && index < a.start + a.length,
    );
    if (!range) return null;
    const [canister, method] = range.callback;
    const archive = await actor<
      Record<
        string,
        (q: unknown) => Promise<{ Ok?: { blocks: RawIcpBlock[] } }>
      >
    >(icpArchiveIdl(method), canister.toText());
    block = (await archive[method]({ start: index, length: 1n })).Ok?.blocks[0];
  }
  const op = block?.transaction.operation[0]?.Transfer;
  if (!block || !op) return null;
  return {
    from: hex(op.from),
    to: hex(op.to),
    spender: op.spender.length ? hex(op.spender[0]) : null,
    amount: op.amount.e8s,
    memo: memoText(block.transaction.icrc1_memo),
  };
}

/** The transfer recorded in block `index` of the ledger of `asset`, or null when there is none. */
export function readTransfer(
  asset: Asset,
  index: bigint,
): Promise<BlockTransfer | null> {
  return asset === "GOLDAO" ? goldaoTransfer(index) : icpTransfer(index);
}

/** How the accounts of an ask payment are written in the block of each ledger. */
async function expectedAccounts(asset: Asset, offer: OfferView) {
  const taker = offer.taker?.toText() ?? "";
  const maker = offer.maker.toText();
  const spender = `${DEFI_CANISTER}.${hex(DEFI_SPENDER_SUB)}`;
  if (asset === "GOLDAO") return { taker, maker, spender };
  type Ledger = {
    account_identifier: (a: RawAccount) => Promise<Uint8Array | number[]>;
  };
  const ledger = await actor<Ledger>(icpLedgerIdl, ICP_LEDGER);
  const id = async (owner: string, sub?: Uint8Array) =>
    hex(
      await ledger.account_identifier({
        owner: Principal.fromText(owner),
        subaccount: sub ? [sub] : [],
      }),
    );
  if (!offer.taker)
    return {
      taker: "",
      maker: await id(maker),
      spender: await id(DEFI_CANISTER, DEFI_SPENDER_SUB),
    };
  const [t, m, s] = await Promise.all([
    id(taker),
    id(maker),
    id(DEFI_CANISTER, DEFI_SPENDER_SUB),
  ]);
  return { taker: t, maker: m, spender: s };
}

/**
 * Compares block `index` with the payment the taker of `offer` had to make: from the taker to the
 * maker, the asked amount, taken by the desk, with the memo of the ask leg.
 */
export async function checkAskBlock(
  offer: OfferView,
  index: bigint,
): Promise<{ checks: BlockCheck[]; ok: boolean }> {
  const { pay } = takerLegs(offer);
  // The payment in review is the one of a part: its own amount and memo.
  const part = offer.part;
  const amount = part ? part.ask : pay.amount;
  const [found, want] = await Promise.all([
    readTransfer(pay.asset, index),
    expectedAccounts(pay.asset, offer),
  ]);
  const n = part && part.n > 0n ? part.n.toString() : "";
  const memo = `d${offer.id.toString()}:a${n}`;
  const none = "no transfer in this block";
  const checks: BlockCheck[] = [
    {
      label: "From (taker)",
      expected: want.taker,
      found: found?.from ?? none,
      ok: !!found && want.taker !== "" && found.from === want.taker,
    },
    {
      label: "To (maker)",
      expected: want.maker,
      found: found?.to ?? none,
      ok: !!found && found.to === want.maker,
    },
    {
      label: "Amount",
      expected: amount.toString(),
      found: found ? found.amount.toString() : none,
      ok: !!found && found.amount === amount,
    },
    {
      label: "Taken by the desk",
      expected: want.spender,
      found: found?.spender ?? none,
      ok: !!found && found.spender === want.spender,
    },
    {
      label: "Memo",
      expected: memo,
      found: found?.memo ?? none,
      ok: !!found && found.memo === memo,
    },
  ];
  return { checks, ok: checks.every((c) => c.ok) };
}
