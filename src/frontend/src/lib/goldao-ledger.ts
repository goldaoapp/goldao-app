/**
 * GOLDAO ledger (ICRC-1 SNS ledger) — direct Candid queries.
 *
 * Why on-chain instead of the icrc-api indexer: the indexer lags minutes
 * behind; a ledger query is real-time and, when nothing changed, returns an
 * empty vec + log_length (a few bytes).
 */

import { Actor, HttpAgent } from "@dfinity/agent";
import type { IDL as IDLType } from "@dfinity/candid";
import {
  Actor as SignedActor,
  HttpAgent as SignedAgent,
} from "@icp-sdk/core/agent";
import { Principal } from "@icp-sdk/core/principal";

export const GOLDAO_LEDGER = "tyyy3-4aaaa-aaaaq-aab7a-cai";
/** Test token ledger used by the test deployment. */
export const GOLDAO_TEST_LEDGER = "q4yq5-miaaa-aaaaj-qsjca-cai";
/** ICP ledger. Used by the DeFi desk and the wallet send. */
export const ICP_LEDGER = "ryjl3-tyaaa-aaaaa-aaaba-cai";
/** ICP ledger fee (0.0001 ICP). */
export const ICP_FEE_E8S = 10_000n;
/** The only ledgers the game may ask a wallet signature for, whatever the backend reports. */
const SIGNABLE_LEDGERS: readonly string[] = [GOLDAO_LEDGER, GOLDAO_TEST_LEDGER];
/** The only ledgers the DeFi desk and the wallet send may sign for. Never reachable from the game. */
const DESK_LEDGERS: readonly string[] = [GOLDAO_LEDGER, ICP_LEDGER];

/** Throws unless the ledger is one of the allowed ones. No id means the real GOLDAO ledger. */
export function assertKnownLedger(
  ledgerId?: string,
  allowed: readonly string[] = SIGNABLE_LEDGERS,
): void {
  if (ledgerId && !allowed.includes(ledgerId)) {
    throw new Error("Unknown ledger. The operation was cancelled.");
  }
}

export const GOLDAO_ORIGINAL_SUPPLY = 1_000_000_000;
/** Default ledger fee (10 GOLDAO). No fee collector → every fee is burned. */
export const GOLDAO_FEE_E8S = 1_000_000_000n;

const ICRC_API = `https://icrc-api.internetcomputer.org/api/v2/ledgers/${GOLDAO_LEDGER}/transactions`;

/* ── IDL (only what we use) ─────────────────────────────────────────────── */

const ledgerIdlFactory = (({ IDL }: { IDL: typeof IDLType }) => {
  const Account = IDL.Record({
    owner: IDL.Principal,
    subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)),
  });
  const Burn = IDL.Record({
    from: Account,
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
    amount: IDL.Nat,
    spender: IDL.Opt(Account),
  });
  const Mint = IDL.Record({
    to: Account,
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
    amount: IDL.Nat,
  });
  const Transfer = IDL.Record({
    to: Account,
    fee: IDL.Opt(IDL.Nat),
    from: Account,
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
    amount: IDL.Nat,
    spender: IDL.Opt(Account),
  });
  const Approve = IDL.Record({
    fee: IDL.Opt(IDL.Nat),
    from: Account,
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
    amount: IDL.Nat,
    expected_allowance: IDL.Opt(IDL.Nat),
    expires_at: IDL.Opt(IDL.Nat64),
    spender: Account,
  });
  const Transaction = IDL.Record({
    burn: IDL.Opt(Burn),
    kind: IDL.Text,
    mint: IDL.Opt(Mint),
    approve: IDL.Opt(Approve),
    timestamp: IDL.Nat64,
    transfer: IDL.Opt(Transfer),
  });
  const GetTransactionsRequest = IDL.Record({
    start: IDL.Nat,
    length: IDL.Nat,
  });
  const TransactionRange = IDL.Record({ transactions: IDL.Vec(Transaction) });
  const ArchivedRange = IDL.Record({
    callback: IDL.Func([GetTransactionsRequest], [TransactionRange], ["query"]),
    start: IDL.Nat,
    length: IDL.Nat,
  });
  const ApproveArgs = IDL.Record({
    from_subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)),
    spender: Account,
    amount: IDL.Nat,
    expected_allowance: IDL.Opt(IDL.Nat),
    expires_at: IDL.Opt(IDL.Nat64),
    fee: IDL.Opt(IDL.Nat),
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
  });
  const ApproveError = IDL.Variant({
    GenericError: IDL.Record({ message: IDL.Text, error_code: IDL.Nat }),
    TemporarilyUnavailable: IDL.Null,
    Duplicate: IDL.Record({ duplicate_of: IDL.Nat }),
    BadFee: IDL.Record({ expected_fee: IDL.Nat }),
    AllowanceChanged: IDL.Record({ current_allowance: IDL.Nat }),
    CreatedInFuture: IDL.Record({ ledger_time: IDL.Nat64 }),
    TooOld: IDL.Null,
    Expired: IDL.Record({ ledger_time: IDL.Nat64 }),
    InsufficientFunds: IDL.Record({ balance: IDL.Nat }),
  });
  const TransferArg = IDL.Record({
    to: Account,
    fee: IDL.Opt(IDL.Nat),
    memo: IDL.Opt(IDL.Vec(IDL.Nat8)),
    from_subaccount: IDL.Opt(IDL.Vec(IDL.Nat8)),
    created_at_time: IDL.Opt(IDL.Nat64),
    amount: IDL.Nat,
  });
  const TransferError = IDL.Variant({
    GenericError: IDL.Record({ message: IDL.Text, error_code: IDL.Nat }),
    TemporarilyUnavailable: IDL.Null,
    BadBurn: IDL.Record({ min_burn_amount: IDL.Nat }),
    Duplicate: IDL.Record({ duplicate_of: IDL.Nat }),
    BadFee: IDL.Record({ expected_fee: IDL.Nat }),
    CreatedInFuture: IDL.Record({ ledger_time: IDL.Nat64 }),
    TooOld: IDL.Null,
    InsufficientFunds: IDL.Record({ balance: IDL.Nat }),
  });
  return IDL.Service({
    icrc1_balance_of: IDL.Func([Account], [IDL.Nat], ["query"]),
    icrc1_transfer: IDL.Func(
      [TransferArg],
      [IDL.Variant({ Ok: IDL.Nat, Err: TransferError })],
      [],
    ),
    icrc2_allowance: IDL.Func(
      [IDL.Record({ account: Account, spender: Account })],
      [IDL.Record({ allowance: IDL.Nat, expires_at: IDL.Opt(IDL.Nat64) })],
      ["query"],
    ),
    icrc2_approve: IDL.Func(
      [ApproveArgs],
      [IDL.Variant({ Ok: IDL.Nat, Err: ApproveError })],
      [],
    ),
    icrc1_total_supply: IDL.Func([], [IDL.Nat], ["query"]),
    get_transactions: IDL.Func(
      [GetTransactionsRequest],
      [
        IDL.Record({
          first_index: IDL.Nat,
          log_length: IDL.Nat,
          transactions: IDL.Vec(Transaction),
          archived_transactions: IDL.Vec(ArchivedRange),
        }),
      ],
      ["query"],
    ),
  });
}) as unknown as Parameters<typeof Actor.createActor>[0];

/* ── Raw types ──────────────────────────────────────────────────────────── */

interface RawAmount {
  amount: bigint;
  fee?: [] | [bigint];
}

interface RawTx {
  kind: string;
  timestamp: bigint;
  burn: [] | [RawAmount];
  mint: [] | [RawAmount];
  transfer: [] | [RawAmount];
  approve: [] | [RawAmount];
}

interface RawGetTransactions {
  first_index: bigint;
  log_length: bigint;
  transactions: RawTx[];
  archived_transactions: unknown[];
}

interface Icrc1Account {
  owner: Principal;
  subaccount: [] | [Uint8Array];
}

interface LedgerActor {
  icrc1_balance_of: (a: Icrc1Account) => Promise<bigint>;
  icrc2_allowance: (a: {
    account: Icrc1Account;
    spender: Icrc1Account;
  }) => Promise<{ allowance: bigint; expires_at: [] | [bigint] }>;
  icrc2_approve: (a: {
    from_subaccount: [];
    spender: Icrc1Account;
    amount: bigint;
    expected_allowance: [];
    expires_at: [] | [bigint];
    fee: [];
    memo: [];
    created_at_time: [];
  }) => Promise<{ Ok: bigint } | { Err: Record<string, unknown> }>;
  icrc1_transfer: (a: {
    to: Icrc1Account;
    fee: [bigint];
    memo: [];
    from_subaccount: [];
    created_at_time: [];
    amount: bigint;
  }) => Promise<{ Ok: bigint } | { Err: Record<string, unknown> }>;
  icrc1_total_supply: () => Promise<bigint>;
  get_transactions: (req: {
    start: bigint;
    length: bigint;
  }) => Promise<RawGetTransactions>;
}

let actorPromise: Promise<LedgerActor> | null = null;

function getLedger(): Promise<LedgerActor> {
  if (!actorPromise) {
    actorPromise = HttpAgent.create({ host: "https://icp-api.io" }).then(
      (agent) =>
        Actor.createActor(ledgerIdlFactory, {
          agent,
          canisterId: GOLDAO_LEDGER,
        }) as unknown as LedgerActor,
    );
  }
  return actorPromise;
}

// The game can run on a ledger other than GOLDAO (a test token), so its wallet calls take the
// ledger id reported by the backend. Without one they use the real GOLDAO ledger.
const gameLedgers = new Map<string, Promise<LedgerActor>>();

function getGameLedger(ledgerId?: string): Promise<LedgerActor> {
  if (!ledgerId || ledgerId === GOLDAO_LEDGER) return getLedger();
  let l = gameLedgers.get(ledgerId);
  if (!l) {
    l = HttpAgent.create({ host: "https://icp-api.io" }).then(
      (agent) =>
        Actor.createActor(ledgerIdlFactory, {
          agent,
          canisterId: ledgerId,
        }) as unknown as LedgerActor,
    );
    gameLedgers.set(ledgerId, l);
  }
  return l;
}

/* ── Public API ─────────────────────────────────────────────────────────── */

/** Effect of one ledger block on supply, in whole GOLDAO. */
export interface LedgerDelta {
  index: number;
  kind: string;
  /** GOLDAO removed from supply (burn amount, or the fee of a transfer/approve) */
  burned: number;
  /** GOLDAO added to supply (mints) */
  minted: number;
  /** ms since epoch */
  timestamp: number;
}

const e8s = (v: bigint) => Number(v) / 1e8;

function toDelta(tx: RawTx, index: number): LedgerDelta {
  const ts = Number(tx.timestamp / 1_000_000n);
  const base = { index, kind: tx.kind, timestamp: ts, burned: 0, minted: 0 };

  if (tx.burn[0]) return { ...base, burned: e8s(tx.burn[0].amount) };
  if (tx.mint[0]) return { ...base, minted: e8s(tx.mint[0].amount) };

  const withFee = tx.transfer[0] ?? tx.approve[0];
  if (withFee) {
    const fee = withFee.fee?.[0] ?? GOLDAO_FEE_E8S;
    return { ...base, burned: e8s(fee) };
  }
  return base;
}

/** Current total supply (whole GOLDAO). */
export async function fetchTotalSupply(): Promise<number | null> {
  try {
    const ledger = await getLedger();
    return e8s(await ledger.icrc1_total_supply());
  } catch {
    return null;
  }
}

/** Number of blocks in the ledger (next index to be written). */
export async function fetchLogLength(): Promise<number | null> {
  try {
    const ledger = await getLedger();
    const r = await ledger.get_transactions({ start: 0n, length: 0n });
    return Number(r.log_length);
  } catch {
    return null;
  }
}

export interface NewBlocksResult {
  logLength: number;
  deltas: LedgerDelta[];
  /** true if some blocks were already archived and could not be decoded here */
  gap: boolean;
}

/**
 * Blocks from `start` onward. When nothing is new the response is just the
 * log_length, so polling this every few seconds is cheap.
 */
export async function fetchBlocksFrom(
  start: number,
  max = 100,
): Promise<NewBlocksResult | null> {
  try {
    const ledger = await getLedger();
    const r = await ledger.get_transactions({
      start: BigInt(start),
      length: BigInt(max),
    });
    const logLength = Number(r.log_length);
    const first = Math.max(Number(r.first_index), start);
    const deltas = r.transactions.map((tx, i) => toDelta(tx, first + i));
    const gap = r.archived_transactions.length > 0 || first > start;
    return { logLength, deltas, gap };
  } catch {
    return null;
  }
}

export interface LastBurn {
  index: number;
  amount: number;
  timestamp: number;
}

/**
 * Latest burn block. Burns happen every few days, so this uses the indexer
 * filter (1 row) instead of scanning the ledger backwards. Startup only.
 */
export async function fetchLastBurn(): Promise<LastBurn | null> {
  try {
    const res = await fetch(
      `${ICRC_API}?limit=1&sort_by=-index&include_kind=burn`,
    );
    if (!res.ok) return null;
    const body: {
      data?: { index: number; amount: string; timestamp: string }[];
    } = await res.json();
    const tx = body.data?.[0];
    if (!tx) return null;
    return {
      index: Number(tx.index),
      amount: Number(tx.amount) / 1e8,
      timestamp: Math.floor(Number(tx.timestamp) / 1e6),
    };
  } catch {
    return null;
  }
}

/* ── Game wallet (real ledger mode) ─────────────────────────────────────── */

const acct = (p: string, sub?: Uint8Array): Icrc1Account => ({
  owner: Principal.fromText(p),
  subaccount: sub ? [sub] : [],
});

/** Wallet balance (e8s) of a principal. */
export async function fetchWalletBalance(
  owner: string,
  ledgerId?: string,
): Promise<bigint> {
  const l = await getGameLedger(ledgerId);
  return l.icrc1_balance_of(acct(owner));
}

/** What the spender may still take from the owner, and when that authorization ends (ms, if it does). */
export async function fetchAllowanceInfo(
  owner: string,
  spender: string,
  ledgerId?: string,
  spenderSubaccount?: Uint8Array,
): Promise<{ allowance: bigint; expiresAtMs?: number }> {
  const l = await getGameLedger(ledgerId);
  const r = await l.icrc2_allowance({
    account: acct(owner),
    spender: acct(spender, spenderSubaccount),
  });
  const exp = r.expires_at[0];
  return {
    allowance: r.allowance,
    expiresAtMs: exp === undefined ? undefined : Number(exp / 1_000_000n),
  };
}

/** Amount (e8s) the spender may still take from the owner. */
export async function fetchAllowance(
  owner: string,
  spender: string,
  ledgerId?: string,
  spenderSubaccount?: Uint8Array,
): Promise<bigint> {
  return (await fetchAllowanceInfo(owner, spender, ledgerId, spenderSubaccount))
    .allowance;
}

async function signedLedger(
  identity: unknown,
  ledgerId?: string,
  allowed: readonly string[] = SIGNABLE_LEDGERS,
): Promise<LedgerActor> {
  assertKnownLedger(ledgerId, allowed);
  const agent = await SignedAgent.create({
    identity: identity as never,
    host: "https://icp-api.io",
  });
  // Same SDK as the agent: mixing Actor/agent from two packages breaks the
  // certificate check of update calls ("Could not find canister ranges").
  return SignedActor.createActor(ledgerIdlFactory as never, {
    agent,
    canisterId: ledgerId || GOLDAO_LEDGER,
  }) as unknown as LedgerActor;
}

/** The SDK failed verifying the reply certificate; the call itself may have gone through. */
const isCertError = (e: unknown) =>
  /canister ranges|certificate|Lookup status/i.test(
    e instanceof Error ? e.message : String(e),
  );

/**
 * Signs an icrc2_approve with the caller's identity. It replaces any previous
 * authorization. With `expiresInMs` the ledger drops it by itself after that
 * time, whether or not it was used.
 */
export async function approveSpender(
  identity: unknown,
  spender: string,
  amount: bigint,
  expiresInMs?: number,
  ledgerId?: string,
): Promise<void> {
  return approveOn(
    SIGNABLE_LEDGERS,
    identity,
    spender,
    amount,
    expiresInMs,
    ledgerId,
  );
}

/**
 * Authorizes the DeFi desk (a subaccount of the app canister) on GOLDAO or ICP. Always expires, at a
 * time counted from the clock of the canister, never from the clock of the device.
 * Kept apart from approveSpender so the game can never reach the ICP ledger.
 */
export async function approveDesk(
  identity: unknown,
  spender: string,
  spenderSubaccount: Uint8Array,
  amount: bigint,
  expiresAtNs: bigint,
  ledgerId: string,
): Promise<void> {
  return approveOn(
    DESK_LEDGERS,
    identity,
    spender,
    amount,
    undefined,
    ledgerId,
    spenderSubaccount,
    expiresAtNs,
  );
}

async function approveOn(
  allowed: readonly string[],
  identity: unknown,
  spender: string,
  amount: bigint,
  expiresInMs?: number,
  ledgerId?: string,
  spenderSubaccount?: Uint8Array,
  expiresAtNs?: bigint,
): Promise<void> {
  const l = await signedLedger(identity, ledgerId, allowed);
  let res: { Ok: bigint } | { Err: Record<string, unknown> };
  const send = (expiresAtNs: bigint | undefined) =>
    l.icrc2_approve({
      from_subaccount: [],
      spender: acct(spender, spenderSubaccount),
      amount,
      expected_allowance: [],
      expires_at: expiresAtNs === undefined ? [] : [expiresAtNs],
      fee: [],
      memo: [],
      created_at_time: [],
    });
  try {
    res = await send(
      expiresAtNs ??
        (expiresInMs === undefined
          ? undefined
          : BigInt(Date.now() + expiresInMs) * 1_000_000n),
    );
    // A device clock that is behind gives an expiry the ledger sees as past. The ledger tells its own
    // time, so the authorization is asked once more with the expiry counted from that time.
    const expired = "Err" in res ? res.Err.Expired : undefined;
    if (expiresInMs !== undefined && expired) {
      const ledgerTime = (expired as { ledger_time: bigint }).ledger_time;
      res = await send(ledgerTime + BigInt(expiresInMs) * 1_000_000n);
    }
  } catch (e) {
    // The certificate check failed after the call was sent: the approval may be in place.
    if (isCertError(e)) {
      const owner = (identity as { getPrincipal(): Principal })
        .getPrincipal()
        .toText();
      const allowance = await fetchAllowance(
        owner,
        spender,
        ledgerId,
        spenderSubaccount,
      );
      // An approve sets the authorization to exactly the amount. Any other value means it did not land.
      if (allowance === amount) return;
    }
    throw e;
  }
  if ("Err" in res) {
    // The expiry is computed from the clock of this device. A clock that is behind makes the
    // ledger refuse an authorization that is already over, or refuse it as too old.
    const code = Object.keys(res.Err)[0];
    if (code === "Expired" || code === "TooOld" || code === "CreatedInFuture") {
      throw new Error(
        "The authorization was rejected. Check that the date and time of your device are correct.",
      );
    }
    throw new Error("The authorization was rejected by the ledger.");
  }
}

/** Fee of each ledger a wallet send may use. Fixed here, never taken from the caller. */
const SEND_FEES: Record<string, bigint> = {
  [GOLDAO_LEDGER]: GOLDAO_FEE_E8S,
  [ICP_LEDGER]: ICP_FEE_E8S,
};

/** The ledger answered and refused the transfer: nothing was sent. */
export class TransferRejected extends Error {}
/** The call was made but no answer could be trusted: the transfer may or may not have happened. */
export class TransferUnknown extends Error {}

/**
 * Sends GOLDAO or ICP from the caller's own wallet to a principal. The ledger fee is paid on top.
 * Only the two real ledgers are accepted. Never retried here: when the outcome cannot be confirmed
 * it throws TransferUnknown and the person checks the balance before sending again.
 */
export async function transferTokens(
  identity: unknown,
  ledgerId: string,
  to: string,
  amount: bigint,
): Promise<void> {
  const fee = SEND_FEES[ledgerId];
  if (fee === undefined) {
    throw new Error("Unknown ledger. The operation was cancelled.");
  }
  if (amount <= 0n) throw new Error("Enter an amount.");
  const l = await signedLedger(identity, ledgerId, DESK_LEDGERS);
  let res: { Ok: bigint } | { Err: Record<string, unknown> };
  try {
    res = await l.icrc1_transfer({
      to: acct(to),
      fee: [fee],
      memo: [],
      from_subaccount: [],
      created_at_time: [],
      amount,
    });
  } catch {
    throw new TransferUnknown(
      "The transfer could not be confirmed. Check your balance before sending again.",
    );
  }
  if ("Err" in res) {
    if ("InsufficientFunds" in res.Err) {
      throw new TransferRejected("Not enough funds in your wallet.");
    }
    if ("BadFee" in res.Err) {
      throw new TransferRejected(
        "The ledger fee changed. Reload the page and try again.",
      );
    }
    throw new TransferRejected("The ledger rejected the transfer.");
  }
}

/** Sends GOLDAO from the caller's own wallet. The ledger fee is paid on top. */
export async function transferGoldao(
  identity: unknown,
  to: string,
  amount: bigint,
  ledgerId?: string,
): Promise<void> {
  const l = await signedLedger(identity, ledgerId);
  const owner = (identity as { getPrincipal(): Principal })
    .getPrincipal()
    .toText();
  const before = await fetchWalletBalance(owner, ledgerId);
  let res: { Ok: bigint } | { Err: Record<string, unknown> };
  try {
    res = await l.icrc1_transfer({
      to: acct(to),
      fee: [GOLDAO_FEE_E8S],
      memo: [],
      from_subaccount: [],
      created_at_time: [],
      amount,
    });
  } catch (e) {
    // Reply could not be verified: trust the ledger's balance instead.
    if (isCertError(e)) {
      await new Promise((r) => setTimeout(r, 1500));
      const after = await fetchWalletBalance(owner, ledgerId);
      if (after < before) return;
    }
    throw e;
  }
  if ("Err" in res) {
    if ("InsufficientFunds" in res.Err) {
      throw new Error("Insufficient GOLDAO in your wallet.");
    }
    throw new Error("The ledger rejected the transfer.");
  }
}
