import { Principal } from "@icp-sdk/core/principal";
import { afterEach, describe, expect, it } from "vitest";
import { partAsk } from "../lib/defi-parts";

import type { DefiConfig, OfferView, Side } from "../backend";
import {
  APPROVE_TTL_MS,
  DEFI_CANISTER,
  DEFI_SPENDER_SUB,
  clearUnsureForTests,
  runAccept,
  runCreate,
} from "../lib/defi-actions";
import { GOLDAO_LEDGER, ICP_LEDGER } from "../lib/goldao-ledger";

const E8S = 100_000_000n;
const NOW = 1_700_000_000_000;
const NS = 1_000_000n;
const ME = Principal.fromUint8Array(new Uint8Array(29).fill(5)).toText();
const FEE = { GOLDAO: 1_000_000_000n, ICP: 10_000n } as const;

afterEach(() => clearUnsureForTests(ME));

/** Small deterministic generator, so a failure can be replayed from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const config = (pause: string): DefiConfig =>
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
    pause,
    productionCanister: DEFI_CANISTER,
    swapFeeBps: 30n,
    treasury: "mkbc4-kaq3u-voc2z-j7yut-xgc3h-2gcgd-hfuzl-ss6uo-4q5q7-egfp4-qqe",
  }) as unknown as DefiConfig;

const openOffer = (side: Side, sell: bigint, ask: bigint): OfferView =>
  ({
    id: 7n,
    maker: Principal.fromText("aaaaa-aa"),
    status: { __kind__: "Open", Open: null },
    askAmount: ask,
    expiresAt: BigInt(NOW + 3_600_000) * NS,
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
    createdAt: BigInt(NOW) * NS,
    side,
    sellAmount: sell,
  }) as unknown as OfferView;

describe("accept and create under random faults", () => {
  it("keeps its invariants over thousands of runs with failing ledgers and desks", async () => {
    const rand = rng(20261201);
    const pick = (p: number) => rand() < p;
    let finalCalls = 0;
    let ok = 0;
    let unknown = 0;

    for (let i = 0; i < 3000; i++) {
      const goldaoSide = pick(0.5);
      const side = (goldaoSide ? "sellGoldao" : "sellIcp") as Side;
      const sell = goldaoSide
        ? BigInt(50 + Math.floor(rand() * 4950)) * E8S
        : BigInt(1 + Math.floor(rand() * 900)) * (E8S / 10n);
      const ask = goldaoSide
        ? BigInt(1 + Math.floor(rand() * 900)) * (E8S / 10n)
        : BigInt(50 + Math.floor(rand() * 4950)) * E8S;
      // Some offers already sold a part, and some buyers take only a part of what is left.
      const filled = pick(0.4) ? sell / 4n : 0n;
      const take = pick(0.5) ? sell - filled : (sell - filled) / 2n;
      const seen = {
        id: 7n,
        side,
        sellAmount: sell,
        askAmount: ask,
        filled,
        minPart: 0n,
        take,
        feeBps: 30n,
      };
      const payAsset = goldaoSide ? "ICP" : "GOLDAO";
      const need = partAsk(seen, take) + FEE[payAsset];

      let balance = BigInt(
        Math.floor(rand() * 2 * Number(need + 2n * FEE[payAsset])),
      );
      let allowance = pick(0.4) ? need + BigInt(Math.floor(rand() * 5)) : 0n;
      const approves: Array<[string, bigint, bigint]> = [];
      let finals = 0;
      let throwAt = pick(0.35) ? Math.floor(rand() * 9) : -1;
      let tick = 0;
      const maybeFail = () => {
        if (tick++ === throwAt) throw new Error("network");
      };
      const pauseValue = pick(0.05) ? "admin" : "none";
      const stateAtFinal: Array<[bigint, bigint]> = [];
      const desk = pick(0.15) ? "refuse" : "ok";

      const result = await runAccept(
        {
          me: ME,
          isProduction: async () => {
            maybeFail();
            return !pick(0.03);
          },
          readConfig: async () => {
            maybeFail();
            return config(pauseValue);
          },
          readOffer: async () => {
            maybeFail();
            return pick(0.05)
              ? null
              : { ...openOffer(side, sell, ask), filled };
          },
          readMine: async () => {
            maybeFail();
            return [];
          },
          readBalance: async () => {
            maybeFail();
            return balance;
          },
          readAllowance: async () => {
            maybeFail();
            return allowance;
          },
          approve: async (asset, amount, ttl) => {
            maybeFail();
            approves.push([asset, amount, ttl]);
            balance -= FEE[payAsset];
            allowance = amount;
            // Sometimes the balance disappears right after authorizing; the desk refuses then.
            if (pick(0.1)) balance = 0n;
          },
          accept: async () => {
            finals++;
            stateAtFinal.push([balance, allowance]);
            maybeFail();
            if (desk === "refuse") return { ok: false, err: "refused" };
            return {
              ok: true,
              n: 1n,
              status: { __kind__: "Paid", Paid: null } as never,
            };
          },
        },
        seen,
      );

      finalCalls += finals;
      // Every authorization is for the exact payment plus fee, in the paid asset, with an expiry.
      for (const [asset, amount, ttl] of approves) {
        expect(asset).toBe(payAsset);
        expect(amount).toBe(need);
        expect(ttl).toBe(BigInt(NOW) * NS + BigInt(APPROVE_TTL_MS) * NS);
      }
      // The desk is called at most once, and only with an authorization of exactly the payment. The
      // balance is checked again by the desk itself, on the ledger, before anything moves.
      expect(finals).toBeLessThanOrEqual(1);
      for (const [, a] of stateAtFinal) {
        expect(a).toBe(need);
      }
      if (result.ok) {
        ok++;
        expect(finals).toBe(1);
      } else if (result.code === "unknown") {
        unknown++;
        expect(finals).toBe(1);
      } else if (result.code !== "rejected") {
        expect(finals).toBe(0);
      }
      // A run never leaves the wallet locked, except after an unknown final answer.
      clearUnsureForTests(ME);
      const again = await runAccept(
        {
          me: ME,
          isProduction: async () => false,
          readConfig: async () => config("none"),
          readOffer: async () => null,
          readMine: async () => [],
          readBalance: async () => 0n,
          readAllowance: async () => 0n,
          approve: async () => {},
          accept: async () => ({ ok: false, err: "x" }),
        },
        seen,
      );
      expect((again as { code?: string }).code).not.toBe("busy");
    }
    // The simulation really exercised every path.
    expect(ok).toBeGreaterThan(100);
    expect(unknown).toBeGreaterThan(20);
    expect(finalCalls).toBeGreaterThan(100);
  });

  it("creates only with enough balance and authorization, and never twice per run", async () => {
    const rand = rng(777);
    const pick = (p: number) => rand() < p;
    let created = 0;
    for (let i = 0; i < 2000; i++) {
      const goldaoSide = pick(0.5);
      const side = (goldaoSide ? "sellGoldao" : "sellIcp") as Side;
      const sellAsset = goldaoSide ? "GOLDAO" : "ICP";
      const sell = goldaoSide
        ? BigInt(40 + Math.floor(rand() * 5100)) * E8S
        : BigInt(Math.floor(rand() * 1200)) * (E8S / 100n);
      const ask = goldaoSide
        ? BigInt(Math.floor(rand() * 1200)) * (E8S / 100n)
        : BigInt(40 + Math.floor(rand() * 5100)) * E8S;
      const need = sell + FEE[sellAsset];
      let balance = BigInt(
        Math.floor(rand() * 2 * Number(need + 2n * FEE[sellAsset])),
      );
      let allowance = pick(0.3) ? need : 0n;
      let finals = 0;
      const atFinal: Array<[bigint, bigint]> = [];
      const throwAt = pick(0.3) ? Math.floor(rand() * 8) : -1;
      let tick = 0;
      const maybeFail = () => {
        if (tick++ === throwAt) throw new Error("network");
      };
      const approves: bigint[] = [];

      const result = await runCreate(
        {
          me: ME,
          readMine: async () => {
            maybeFail();
            return [];
          },
          isProduction: async () => {
            maybeFail();
            return true;
          },
          readConfig: async () => {
            maybeFail();
            return config("none");
          },
          readBalance: async () => {
            maybeFail();
            return balance;
          },
          readAllowance: async () => {
            maybeFail();
            return allowance;
          },
          approve: async (_a, amount) => {
            maybeFail();
            approves.push(amount);
            balance -= FEE[sellAsset];
            allowance = amount;
          },
          create: async () => {
            finals++;
            atFinal.push([balance, allowance]);
            maybeFail();
            return { ok: true, id: 1n };
          },
        },
        {
          side,
          sellAmount: sell,
          askAmount: ask,
          expiresInSeconds: pick(0.9) ? 7n * 86_400n : 30n,
        },
      );
      for (const a of approves) expect(a).toBe(need);
      expect(finals).toBeLessThanOrEqual(1);
      for (const [b, a] of atFinal) {
        expect(b).toBeGreaterThanOrEqual(need);
        expect(a).toBeGreaterThanOrEqual(need);
      }
      if (result.ok) {
        created++;
        expect(finals).toBe(1);
      } else if (result.code !== "unknown") {
        expect(finals).toBe(0);
      }
      clearUnsureForTests(ME);
    }
    expect(created).toBeGreaterThan(50);
  });
});
