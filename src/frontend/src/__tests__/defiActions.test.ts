import { Principal } from "@icp-sdk/core/principal";
import { describe, expect, it, vi } from "vitest";
import type { DefiConfig, OfferView, Side } from "../backend";
import {
  APPROVE_TTL_MS,
  type AcceptDeps,
  DEFI_SPENDER_SUB,
  type SendDeps,
  clearUnsureForTests,
  runAccept,
  runSend,
} from "../lib/defi-actions";
import {
  GOLDAO_LEDGER,
  ICP_LEDGER,
  TransferUnknown,
} from "../lib/goldao-ledger";

const E8S = 100_000_000n;
const NOW = 1_700_000_000_000;
const NS = 1_000_000n;
const ME = Principal.fromUint8Array(new Uint8Array(29).fill(7)).toText();
const USER2 = Principal.fromUint8Array(new Uint8Array(29).fill(9)).toText();

const config = (over: Partial<DefiConfig> = {}): DefiConfig =>
  ({
    maxExpiryNs: 0n,
    enforceCanister: true,
    spenderSubaccount: DEFI_SPENDER_SUB,
    icpFee: 10_000n,
    icpMax: 10n * E8S,
    icpMin: 10_000_000n,
    goldaoFee: 1_000_000_000n,
    goldaoMax: 5000n * E8S,
    goldaoMin: 50n * E8S,
    goldaoLedger: GOLDAO_LEDGER,
    acceptCooldownNs: 0n,
    ledgersChecked: true,
    icpLedger: ICP_LEDGER,
    pause: "none",
    productionCanister: "x",
    ...over,
  }) as unknown as DefiConfig;

const offer = (over: Partial<OfferView> = {}): OfferView => ({
  id: 7n,
  maker: Principal.fromText("aaaaa-aa"),
  status: { __kind__: "Open", Open: null },
  askAmount: 3n * E8S,
  expiresAt: BigInt(NOW + 3_600_000) * NS,
  createdAt: BigInt(NOW) * NS,
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  acceptAfter: 0n,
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
    readBalance: async () => 10n * E8S,
    readAllowance: async () => allowance,
    approve: async (_a, amount) => {
      calls.push("approve");
      allowance = amount;
    },
    accept: async () => {
      calls.push("accept");
      return { ok: true, status: { __kind__: "Locked", Locked: null } };
    },
    now: () => NOW,
    ...over,
  };
  return { d, calls };
}
const seen = {
  id: 7n,
  side: "sellGoldao" as Side,
  sellAmount: 1000n * E8S,
  askAmount: 3n * E8S,
};

describe("runAccept", () => {
  it("checks, authorizes, checks again and accepts, in that order", async () => {
    const steps: string[] = [];
    const { d, calls } = deps({ onStep: (s) => steps.push(s) });
    expect(await runAccept(d, seen)).toEqual({ ok: true });
    expect(steps).toEqual(["check", "approve", "recheck", "accept"]);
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

  it("does not authorize again when the allowance already covers it", async () => {
    const { d, calls } = deps({ readAllowance: async () => 5n * E8S });
    await runAccept(d, seen);
    expect(calls).toEqual(["accept"]);
  });

  it("stops before authorizing when the balance does not cover payment and fees", async () => {
    const { d, calls } = deps({ readBalance: async () => 3n * E8S + 10_000n });
    const r = await runAccept(d, seen);
    expect(r).toMatchObject({ ok: false, code: "funds" });
    expect(calls).toEqual([]);
  });

  it("needs only one fee when the authorization is already in place", async () => {
    const { d, calls } = deps({
      readAllowance: async () => 5n * E8S,
      readBalance: async () => 3n * E8S + 10_000n,
    });
    expect(await runAccept(d, seen)).toEqual({ ok: true });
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
        {
          readOffer: async () =>
            offer({ acceptAfter: BigInt(NOW + 60_000) * NS }),
        },
        "cooldown",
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

  it("does not trust a config that points at other ledgers, fees or spender", async () => {
    const bad = [
      config({ goldaoLedger: "aaaaa-aa" }),
      config({ icpLedger: "aaaaa-aa" }),
      config({ icpFee: 1n }),
      config({ goldaoFee: 1n }),
      config({ spenderSubaccount: new Uint8Array(32) }),
    ];
    for (const c of bad) {
      const { d, calls } = deps({ readConfig: async () => c });
      expect(await runAccept(d, seen)).toMatchObject({ code: "config" });
      expect(calls).toEqual([]);
    }
  });

  it("stops after authorizing if the offer is taken meanwhile, without accepting", async () => {
    let reads = 0;
    const { d, calls } = deps({
      readOffer: async () =>
        ++reads > 1
          ? offer({ status: { __kind__: "Locked", Locked: null } })
          : offer(),
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "taken" });
    expect(calls).toEqual(["approve"]);
  });

  it("does not accept if the balance dropped after the first check", async () => {
    let reads = 0;
    const { d, calls } = deps({
      readBalance: async () => (++reads > 1 ? 1n * E8S : 10n * E8S),
    });
    expect(await runAccept(d, seen)).toMatchObject({ code: "funds" });
    expect(calls).toEqual(["approve"]);
  });

  it("does not accept if the authorization is not on the ledger", async () => {
    const { d, calls } = deps({ readAllowance: async () => 0n });
    expect(await runAccept(d, seen)).toMatchObject({ code: "allowance" });
    expect(calls).toEqual(["approve"]);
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
    expect(await first).toEqual({ ok: true });
    expect(await runAccept(d, seen)).toEqual({ ok: true });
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
    expect(await runAccept(deps().d, seen)).toEqual({ ok: true });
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
      readBalance: async () => 100n * E8S,
      transfer: async (...a) => {
        sent.push(a);
      },
      ...over,
    };
    return { d, sent };
  };
  it("sends after checking the address and the balance again", async () => {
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
  it("refuses when the balance cannot cover amount and fee", async () => {
    const { d, sent } = base({ readBalance: async () => 5n * E8S });
    expect(
      await runSend(d, { asset: "ICP", to: USER2, amount: 5n * E8S }),
    ).toMatchObject({ code: "funds" });
    expect(sent).toEqual([]);
    const ok = base({ readBalance: async () => 5n * E8S + 10_000n });
    expect(
      await runSend(ok.d, { asset: "ICP", to: USER2, amount: 5n * E8S }),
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

describe("guards across operations", () => {
  it("authorizes for five minutes only", async () => {
    let ttl = 0;
    let allowance = 0n;
    const { d } = deps({
      approve: async (_a, n, t) => {
        ttl = t;
        allowance = n;
      },
      readAllowance: async () => allowance,
    });
    await runAccept(d, seen);
    expect(ttl).toBe(APPROVE_TTL_MS);
    expect(APPROVE_TTL_MS).toBe(300_000);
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
        readBalance: async () => 100n * E8S,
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
      readBalance: async () => 100n * E8S,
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
