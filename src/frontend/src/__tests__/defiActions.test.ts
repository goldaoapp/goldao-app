import { Principal } from "@icp-sdk/core/principal";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DefiConfig, OfferView, Side } from "../backend";
import {
  ALLOWANCE_MIN_LIFE_MS,
  APPROVE_TTL_MS,
  type AcceptDeps,
  type CreateDeps,
  DEFI_CANISTER,
  DEFI_SPENDER_SUB,
  type SendDeps,
  clearUnsureForTests,
  runAccept,
  runCreate,
  runSend,
  termsProblem,
} from "../lib/defi-actions";
import {
  GOLDAO_LEDGER,
  ICP_LEDGER,
  TransferRejected,
  TransferUnknown,
} from "../lib/goldao-ledger";

const E8S = 100_000_000n;
const NOW = 1_700_000_000_000;
const NS = 1_000_000n;
const ME = Principal.fromUint8Array(new Uint8Array(29).fill(7)).toText();
afterEach(() => clearUnsureForTests(ME));

const USER2 = Principal.fromUint8Array(new Uint8Array(29).fill(9)).toText();

const config = (over: Partial<DefiConfig> = {}): DefiConfig =>
  ({
    maxExpiryNs: 90n * 86_400n * 1_000_000_000n,
    minExpiryNs: 3_600n * 1_000_000_000n,
    enforceCanister: true,
    spenderSubaccount: DEFI_SPENDER_SUB,
    icpFee: 10_000n,
    icpMax: 10n * E8S,
    icpMin: 10_000_000n,
    goldaoFee: 1_000_000_000n,
    goldaoMax: 5000n * E8S,
    goldaoMin: 50n * E8S,
    goldaoLedger: GOLDAO_LEDGER,
    now: BigInt(NOW) * NS,
    ledgersChecked: true,
    icpLedger: ICP_LEDGER,
    pause: "none",
    productionCanister: DEFI_CANISTER,
    swapFeeBps: 30n,
    treasury: "mkbc4-kaq3u-voc2z-j7yut-xgc3h-2gcgd-hfuzl-ss6uo-4q5q7-egfp4-qqe",
    ...over,
  }) as unknown as DefiConfig;

const offer = (over: Partial<OfferView> = {}): OfferView => ({
  id: 7n,
  maker: Principal.fromText("aaaaa-aa"),
  status: { __kind__: "Open", Open: null },
  askAmount: 3n * E8S,
  expiresAt: BigInt(NOW + 3_600_000) * NS,
  filled: 0n,
  minPart: 0n,
  swapHeld: 0n,
  createdAt: BigInt(NOW) * NS,
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  ...over,
});

function deps(over: Partial<AcceptDeps> = {}) {
  const calls: string[] = [];
  let allowance = 0n;
  const d: AcceptDeps = {
    me: ME,
    isProduction: async () => true,
    readConfig: async () => config(),
    readOffer: async () => offer(),
    readMine: async () => [],
    readBalance: async () => 10n * E8S,
    readAllowance: async () => allowance,
    approve: async (_a, amount) => {
      calls.push("approve");
      allowance = amount;
    },
    accept: async () => {
      calls.push("accept");
      return {
        ok: true,
        n: 1n,
        status: { __kind__: "Locked", Locked: null },
      };
    },
    ...over,
  };
  return { d, calls };
}
const seen = {
  id: 7n,
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  askAmount: 3n * E8S,
  filled: 0n,
  minPart: 100n * E8S,
  take: 1000n * E8S,
  feeBps: 30n,
};

describe("runAccept of a part", () => {
  it("authorizes the payment of the part, rounded up like the desk", async () => {
    let given = 0n;
    const { d } = deps({
      approve: async (_a, n) => {
        given = n;
      },
      readAllowance: async () => given,
    });
    // 333 of 1000 GOLDAO for 3 ICP: 0.999 ICP exactly.
    await runAccept(d, { ...seen, take: 333n * E8S });
    expect(given).toBe(99_900_000n + 10_000n);
  });

  it("refuses a part when someone else bought first", async () => {
    const { d, calls } = deps({
      readOffer: async () => offer({ filled: 100n * E8S }),
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "filled" });
    expect(calls).toEqual([]);
  });

  it("refuses a part below the minimum or leaving less than it", async () => {
    for (const take of [99n * E8S, 901n * E8S, 1001n * E8S]) {
      const { d, calls } = deps();
      expect(await runAccept(d, { ...seen, take })).toMatchObject({
        code: "size",
      });
      expect(calls).toEqual([]);
    }
  });

  it("authorizes nothing while another payment of the person is in progress", async () => {
    const { d, calls } = deps({
      readMine: async () => [
        offer({
          status: { __kind__: "Locked", Locked: null },
          taker: Principal.fromText(ME),
        }),
      ],
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "pending" });
    expect(calls).toEqual([]);
  });
});

describe("runAccept", () => {
  it("checks, authorizes and accepts, in that order", async () => {
    const steps: string[] = [];
    const { d, calls } = deps({ onStep: (s) => steps.push(s) });
    expect(await runAccept(d, seen)).toMatchObject({ ok: true });
    expect(steps).toEqual(["check", "approve", "accept"]);
    expect(calls).toEqual(["approve", "accept"]);
  });

  it("authorizes exactly the payment plus the fee", async () => {
    const approve = vi.fn(async () => {});
    let given = 0n;
    const { d } = deps({
      approve: async (_a, n, _ttl) => {
        given = n;
        await approve();
      },
      readAllowance: async () => given,
    });
    await runAccept(d, seen);
    expect(given).toBe(3n * E8S + 10_000n);
  });

  it("does not authorize again when the allowance is exactly the payment", async () => {
    const { d, calls } = deps({
      readAllowance: async () => 3n * E8S + 10_000n,
    });
    await runAccept(d, seen);
    expect(calls).toEqual(["accept"]);
  });

  it("replaces a larger allowance with one of the exact payment", async () => {
    const { d, calls } = deps({ readAllowance: async () => 5n * E8S });
    await runAccept(d, seen);
    expect(calls).toEqual(["approve", "accept"]);
  });

  it("stops before authorizing when the balance does not cover payment and fees", async () => {
    const { d, calls } = deps({ readBalance: async () => 3n * E8S + 10_000n });
    const r = await runAccept(d, seen);
    expect(r).toMatchObject({ ok: false, code: "funds" });
    expect(calls).toEqual([]);
  });

  it("needs only one fee when the authorization is already in place", async () => {
    const { d, calls } = deps({
      readAllowance: async () => 3n * E8S + 10_000n,
      readBalance: async () => 3n * E8S + 10_000n,
    });
    expect(await runAccept(d, seen)).toMatchObject({ ok: true });
    expect(calls).toEqual(["accept"]);
  });

  it("refuses when the offer changed price after the person saw it", async () => {
    const { d, calls } = deps({
      readOffer: async () => offer({ askAmount: 30n * E8S }),
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "changed" });
    expect(calls).toEqual([]);
  });

  it("refuses an offer that is gone, taken, own, expiring or paused", async () => {
    const cases: Array<[Partial<AcceptDeps>, string]> = [
      [{ readOffer: async () => null }, "gone"],
      [
        {
          readOffer: async () =>
            offer({ status: { __kind__: "Locked", Locked: null } }),
        },
        "taken",
      ],
      [
        { readOffer: async () => offer({ maker: Principal.fromText(ME) }) },
        "own",
      ],
      [
        {
          readOffer: async () =>
            offer({ expiresAt: BigInt(NOW + 30_000) * NS }),
        },
        "expiring",
      ],
      [
        { readConfig: async () => config({ pause: "admin" as never }) },
        "paused",
      ],
      [{ readConfig: async () => config({ ledgersChecked: false }) }, "closed"],
      [{ isProduction: async () => false }, "preview"],
    ];
    for (const [over, code] of cases) {
      const { d, calls } = deps(over);
      expect(await runAccept(d, seen), code).toMatchObject({ ok: false, code });
      expect(calls, code).toEqual([]);
    }
  });

  it("stops before authorizing when the desk charges other fees than this app counts with", async () => {
    for (const c of [config({ icpFee: 1n }), config({ goldaoFee: 1n })]) {
      const { d, calls } = deps({ readConfig: async () => c });
      expect(await runAccept(d, seen)).toMatchObject({ code: "config" });
      expect(calls).toEqual([]);
    }
  });

  it("authorizes the ledger and the desk account of this app, whatever the desk reports", async () => {
    const { d, calls } = deps({
      readConfig: async () =>
        config({
          goldaoLedger: "aaaaa-aa",
          icpLedger: "aaaaa-aa",
          spenderSubaccount: new Uint8Array(32),
          productionCanister: "aaaaa-aa",
        }),
    });
    // The flow only passes the asset; the hook maps it to the fixed ledger and the fixed desk.
    expect(await runAccept(d, seen)).toMatchObject({ ok: true });
    expect(calls).toEqual(["approve", "accept"]);
  });

  it("leaves the final offer checks to the desk after authorizing", async () => {
    const { d, calls } = deps({
      accept: async () => ({ ok: false, err: "This offer is no longer open." }),
    });
    expect(await runAccept(d, seen)).toMatchObject({
      code: "rejected",
      message: "This offer is no longer open.",
    });
    expect(calls).toEqual(["approve"]);
  });

  it("does not read the ledger again after authorizing: a late copy of it cannot stop the payment", async () => {
    let reads = 0;
    const { d, calls } = deps({
      readAllowance: async () => {
        reads++;
        return 0n;
      },
    });
    expect(await runAccept(d, seen)).toMatchObject({ ok: true });
    expect(reads).toBe(1);
    expect(calls).toEqual(["approve", "accept"]);
  });

  it("ignores a second call for the same offer while one is running", async () => {
    let release: () => void = () => {};
    const gateP = new Promise<void>((r) => {
      release = r;
    });
    const { d } = deps({
      readConfig: async () => {
        await gateP;
        return config();
      },
    });
    const first = runAccept(d, seen);
    const second = await runAccept(d, seen);
    expect(second).toMatchObject({ code: "busy" });
    release();
    expect(await first).toMatchObject({ ok: true });
    expect(await runAccept(d, seen)).toMatchObject({ ok: true });
  });

  it("turns a thrown error into a failure and frees the offer", async () => {
    const { d } = deps({
      approve: async () => {
        throw new Error("x".repeat(500));
      },
    });
    const r = await runAccept(d, seen);
    expect(r).toMatchObject({ ok: false, code: "error" });
    if (!r.ok) expect(r.message.length).toBeLessThan(250);
    expect(await runAccept(deps().d, seen)).toMatchObject({ ok: true });
  });

  it("shows the backend refusal as text", async () => {
    const { d } = deps({
      accept: async () => ({ ok: false, err: "The offer was just taken." }),
    });
    expect(await runAccept(d, seen)).toMatchObject({
      code: "rejected",
      message: "The offer was just taken.",
    });
  });
});

describe("runSend", () => {
  const base = (over: Partial<SendDeps> = {}) => {
    const sent: unknown[] = [];
    const d: SendDeps = {
      me: ME,
      blocked: ["epksw-wiaaa-aaaad-agwna-cai"],
      transfer: async (...a) => {
        sent.push(a);
      },
      ...over,
    };
    return { d, sent };
  };
  it("sends after checking the address", async () => {
    const { d, sent } = base();
    expect(
      await runSend(d, { asset: "ICP", to: USER2, amount: 5n * E8S }),
    ).toEqual({ ok: true });
    expect(sent).toEqual([["ICP", USER2, 5n * E8S]]);
  });
  it("refuses a bad address, a blocked address and yourself without sending", async () => {
    for (const to of [
      "bad",
      "epksw-wiaaa-aaaad-agwna-cai",
      ME,
      "2vxsx-fae",
      "aaaaa-aa",
      "rrkah-fqaaa-aaaaa-aaaaq-cai",
    ]) {
      const { d, sent } = base();
      expect(await runSend(d, { asset: "ICP", to, amount: E8S })).toMatchObject(
        { ok: false, code: "recipient" },
      );
      expect(sent).toEqual([]);
    }
  });
  it("leaves the balance to the ledger and reports its refusal", async () => {
    const { d } = base({
      transfer: async () => {
        throw new TransferRejected("Not enough funds in your wallet.");
      },
    });
    expect(
      await runSend(d, { asset: "ICP", to: USER2, amount: 5n * E8S }),
    ).toMatchObject({
      ok: false,
      code: "error",
      message: "Not enough funds in your wallet.",
    });
    // A refused transfer does not lock the wallet.
    expect(
      await runSend(base().d, { asset: "ICP", to: USER2, amount: 5n * E8S }),
    ).toEqual({ ok: true });
  });
  it("sends only once when called twice at the same time", async () => {
    let release: () => void = () => {};
    const gateP = new Promise<void>((r) => {
      release = r;
    });
    const { d, sent } = base({
      transfer: async (...a) => {
        await gateP;
        sent.push(a);
      },
    });
    const first = runSend(d, {
      asset: "GOLDAO",
      to: USER2,
      amount: 50n * E8S,
    });
    const second = await runSend(d, {
      asset: "GOLDAO",
      to: USER2,
      amount: 50n * E8S,
    });
    expect(second).toMatchObject({ code: "busy" });
    release();
    await first;
    expect(sent.length).toBe(1);
  });
  it("refuses a zero amount", async () => {
    const { d, sent } = base();
    expect(
      await runSend(d, { asset: "ICP", to: USER2, amount: 0n }),
    ).toMatchObject({ code: "amount" });
    expect(sent).toEqual([]);
  });
});

describe("time of the canister", () => {
  it("judges expiry and authorizations by the time of the canister, not of the device", async () => {
    // The device clock is a day behind; the canister says the offer ends in 30 seconds.
    const spy = vi.spyOn(Date, "now").mockReturnValue(NOW - 86_400_000);
    try {
      const { d, calls } = deps({
        readConfig: async () =>
          config({ now: BigInt(NOW + 3_600_000 - 30_000) * NS }),
      });
      expect(await runAccept(d, seen)).toMatchObject({ code: "expiring" });
      expect(calls).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("passes the time of the canister to the allowance check", async () => {
    const seenNow: number[] = [];
    let allowance = 0n;
    const { d } = deps({
      readAllowance: async (_a, nowMs) => {
        seenNow.push(nowMs);
        return allowance;
      },
      approve: async (_a, n) => {
        allowance = n;
      },
    });
    await runAccept(d, seen);
    expect(seenNow).toEqual([NOW]);
  });
});

describe("guards across operations", () => {
  it("authorizes for ten minutes counted from the time of the canister", async () => {
    let expiresAt = 0n;
    let allowance = 0n;
    const { d } = deps({
      approve: async (_a, n, at) => {
        expiresAt = at;
        allowance = n;
      },
      readAllowance: async () => allowance,
    });
    await runAccept(d, seen);
    expect(expiresAt).toBe(BigInt(NOW) * NS + BigInt(APPROVE_TTL_MS) * NS);
    expect(APPROVE_TTL_MS).toBe(600_000);
    expect(ALLOWANCE_MIN_LIFE_MS).toBeGreaterThan(300_000);
  });

  it("does not run two offers or an offer and a send at the same time", async () => {
    let release: () => void = () => {};
    const gateP = new Promise<void>((r) => {
      release = r;
    });
    const { d, calls } = deps({
      readConfig: async () => {
        await gateP;
        return config();
      },
    });
    const first = runAccept(d, seen);
    const other = await runAccept(d, { ...seen, id: 8n });
    expect(other).toMatchObject({ code: "busy" });
    const send = await runSend(
      {
        me: ME,
        blocked: [],
        transfer: async () => {},
      },
      { asset: "ICP", to: USER2, amount: E8S },
    );
    expect(send).toMatchObject({ code: "busy" });
    release();
    await first;
    expect(calls.filter((c) => c === "approve").length).toBe(1);
  });

  it("blocks another send after a transfer whose result is unknown", async () => {
    clearUnsureForTests(ME);
    const sent: unknown[] = [];
    const d: SendDeps = {
      me: ME,
      blocked: [],
      transfer: async () => {
        sent.push(1);
        throw new TransferUnknown("not confirmed");
      },
    };
    const input = { asset: "ICP" as const, to: USER2, amount: E8S };
    expect(await runSend(d, input)).toMatchObject({ code: "unknown" });
    expect(await runSend(d, input)).toMatchObject({ code: "unsure" });
    expect(sent.length).toBe(1);
    clearUnsureForTests(ME);
  });
});

const terms = {
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  askAmount: 3n * E8S,
  expiresInSeconds: 7n * 86_400n,
};

function createDeps(over: Partial<CreateDeps> = {}) {
  const calls: string[] = [];
  let allowance = 0n;
  const d: CreateDeps = {
    me: ME,
    isProduction: async () => true,
    readMine: async () => [],
    readConfig: async () => config(),
    readBalance: async () => 5000n * E8S,
    readAllowance: async () => allowance,
    approve: async (_a, amount) => {
      calls.push("approve");
      allowance = amount;
    },
    create: async () => {
      calls.push("create");
      return { ok: true, id: 12n };
    },
    ...over,
  };
  return { d, calls };
}

describe("runCreate", () => {
  it("asks for nothing while a payment of the person is in progress", async () => {
    const { d, calls } = createDeps({
      readMine: async () => [
        {
          taker: { toText: () => ME },
          status: { __kind__: "Locked" },
        } as never,
      ],
    });
    const r = await runCreate(d, {
      side: "sellGoldao" as never,
      sellAmount: 1_000n * E8S,
      askAmount: 3n * E8S,
      expiresInSeconds: 7n * 86_400n,
    });
    expect(r).toMatchObject({ ok: false, code: "pending" });
    expect(calls.filter((c) => String(c).startsWith("approve"))).toEqual([]);
  });

  it("checks, authorizes and creates, in that order", async () => {
    const steps: string[] = [];
    const { d, calls } = createDeps({ onStep: (s) => steps.push(s) });
    expect(await runCreate(d, terms)).toEqual({ ok: true, id: 12n });
    expect(steps).toEqual(["check", "approve", "create"]);
    expect(calls).toEqual(["approve", "create"]);
  });

  it("authorizes the amount offered plus the fee, in the asset sold", async () => {
    let given: [string, bigint, bigint] | null = null;
    let allowance = 0n;
    const { d } = createDeps({
      approve: async (a, n, ttl) => {
        given = [a, n, ttl];
        allowance = n;
      },
      readAllowance: async () => allowance,
    });
    await runCreate(d, terms);
    expect(given).toEqual([
      "GOLDAO",
      1000n * E8S + 1_000_000_000n,
      BigInt(NOW) * NS + BigInt(APPROVE_TTL_MS) * NS,
    ]);
  });

  it("uses ICP as the asset when the offer sells ICP", async () => {
    let asset = "";
    let allowance = 0n;
    const { d } = createDeps({
      approve: async (a, n) => {
        asset = a;
        allowance = n;
      },
      readAllowance: async () => allowance,
    });
    await runCreate(d, {
      ...terms,
      side: "sellIcp" as Side,
      sellAmount: 2n * E8S,
      askAmount: 600n * E8S,
    });
    expect(asset).toBe("ICP");
  });

  it("does not authorize again when the allowance is exactly the amount", async () => {
    const { d, calls } = createDeps({
      readAllowance: async () => 1000n * E8S + 1_000_000_000n,
    });
    await runCreate(d, terms);
    expect(calls).toEqual(["create"]);
  });

  it("replaces a larger allowance with one of the exact amount", async () => {
    const { d, calls } = createDeps({ readAllowance: async () => 2000n * E8S });
    await runCreate(d, terms);
    expect(calls).toEqual(["approve", "create"]);
  });

  it("refuses before authorizing when the balance does not cover amount and both fees", async () => {
    const { d, calls } = createDeps({
      readBalance: async () => 1000n * E8S + 1_000_000_000n,
    });
    expect(await runCreate(d, terms)).toMatchObject({
      ok: false,
      code: "funds",
    });
    expect(calls).toEqual([]);
  });

  it("refuses terms outside the limits of the desk", async () => {
    const { d, calls } = createDeps();
    expect(
      await runCreate(d, { ...terms, sellAmount: 10n * E8S }),
    ).toMatchObject({ code: "terms" });
    expect(
      await runCreate(d, { ...terms, askAmount: 11n * E8S }),
    ).toMatchObject({ code: "terms" });
    expect(
      await runCreate(d, { ...terms, expiresInSeconds: 60n }),
    ).toMatchObject({ code: "terms" });
    expect(calls).toEqual([]);
  });

  it("refuses in preview mode or when the fees differ", async () => {
    const a = createDeps({ isProduction: async () => false });
    expect(await runCreate(a.d, terms)).toMatchObject({ code: "preview" });
    const b = createDeps({
      readConfig: async () => config({ goldaoFee: 1n }),
    });
    expect(await runCreate(b.d, terms)).toMatchObject({ code: "config" });
    expect([...a.calls, ...b.calls]).toEqual([]);
  });

  it("does not read the ledger again after authorizing", async () => {
    let reads = 0;
    const { d, calls } = createDeps({
      readBalance: async () => {
        reads++;
        return 5000n * E8S;
      },
    });
    expect(await runCreate(d, terms)).toEqual({ ok: true, id: 12n });
    expect(reads).toBe(1);
    expect(calls).toEqual(["approve", "create"]);
  });

  it("reports a refusal from the desk", async () => {
    const { d } = createDeps({
      create: async () => ({
        ok: false,
        err: "You have too many active offers.",
      }),
    });
    expect(await runCreate(d, terms)).toMatchObject({
      code: "rejected",
      message: "You have too many active offers.",
    });
  });

  it("says the result is unknown when the last call has no answer, and blocks a second try", async () => {
    const { d } = createDeps({
      create: async () => {
        throw new Error("timeout");
      },
    });
    expect(await runCreate(d, terms)).toMatchObject({ code: "unknown" });
    // No second offer can be created blind: the first one may exist.
    expect(await runCreate(createDeps().d, terms)).toMatchObject({
      code: "unsure",
    });
  });

  it("allows only one operation at a time", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const slow = createDeps({
      readConfig: async () => {
        await gate;
        return config();
      },
    });
    const first = runCreate(slow.d, terms);
    expect(await runCreate(createDeps().d, terms)).toMatchObject({
      code: "busy",
    });
    release();
    await first;
  });
});

describe("accept with no answer from the last call", () => {
  it("reports an unknown result instead of a plain error", async () => {
    const { d } = deps({
      accept: async () => {
        throw new Error("timeout");
      },
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "unknown" });
    expect(await runAccept(deps().d, seen)).toMatchObject({ code: "unsure" });
  });

  it("returns the status the desk answered with", async () => {
    const { d } = deps({
      accept: async () => ({
        ok: true,
        n: 1n,
        status: { __kind__: "Paid", Paid: null } as never,
      }),
    });
    expect(await runAccept(d, seen)).toMatchObject({
      ok: true,
      status: { __kind__: "Paid" },
    });
  });
});

describe("termsProblem", () => {
  it("accepts terms inside the limits", () => {
    expect(termsProblem(config(), terms)).toBeNull();
  });
  it("names the limits that were broken", () => {
    expect(
      termsProblem(config(), { ...terms, sellAmount: 6000n * E8S }),
    ).toContain("GOLDAO");
  });
});

describe("production only", () => {
  it("refuses a deployment that is not the production canister even if it says it does not enforce it", async () => {
    const { d, calls } = deps({
      isProduction: async () => false,
      readConfig: async () => config({ enforceCanister: false }),
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "preview" });
    expect(calls).toEqual([]);
  });
});

describe("side, limits and expiry", () => {
  it("sends the side the person saw to the desk", async () => {
    let got: unknown;
    const { d } = deps({
      accept: async (s) => {
        got = s;
        return {
          ok: true,
          n: 1n,
          status: { __kind__: "Paid", Paid: null } as never,
        };
      },
    });
    await runAccept(d, seen);
    expect(got).toEqual(seen);
  });

  it("refuses before paying when the swap fee changed since the offer was shown", async () => {
    const { d, calls } = deps({
      readConfig: async () => config({ swapFeeBps: 50n }),
    });
    expect(await runAccept(d, seen)).toMatchObject({ ok: false, code: "fee" });
    expect(calls).not.toContain("accept");
    expect(calls).not.toContain("approve");
  });

  it("refuses an offer without expiry and shows only the minimum when there is no maximum", () => {
    const open = config({
      goldaoMax: 10n ** 20n,
      icpMax: 10n ** 20n,
      goldaoMin: 100n * E8S,
    });
    expect(termsProblem(open, { ...terms, expiresInSeconds: 0n })).toBe(
      "Choose another expiry time.",
    );
    expect(termsProblem(open, { ...terms, sellAmount: 99n * E8S })).toBe(
      "You can offer at least 100 GOLDAO.",
    );
    expect(
      termsProblem(open, { ...terms, sellAmount: 5_000_000n * E8S }),
    ).toBeNull();
  });

  it("does not create an offer without expiry", async () => {
    const { d, calls } = createDeps();
    expect(
      await runCreate(d, { ...terms, expiresInSeconds: 0n }),
    ).toMatchObject({
      ok: false,
    });
    expect(calls).not.toContain("create");
  });
});
