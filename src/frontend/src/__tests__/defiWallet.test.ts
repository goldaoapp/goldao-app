import { Principal } from "@icp-sdk/core/principal";
import { describe, expect, it } from "vitest";
import type { OfferView, Side } from "../backend";
import {
  checkRecipient,
  fmtExact,
  lockedInOffers,
  looksLikeCanister,
  maxSendable,
  parseAmount,
} from "../lib/defi-wallet";

const E8S = 100_000_000n;
const ME = Principal.fromUint8Array(new Uint8Array(29).fill(7)).toText();
const USER2 = Principal.fromUint8Array(new Uint8Array(29).fill(9)).toText();

describe("parseAmount", () => {
  it("reads plain decimals into e8s", () => {
    expect(parseAmount("12.5")).toBe(1_250_000_000n);
    expect(parseAmount(" 0.00000001 ")).toBe(1n);
    expect(parseAmount("100")).toBe(100n * E8S);
  });
  it("refuses anything ambiguous or out of range", () => {
    for (const bad of [
      "",
      "0",
      "0.0",
      "-1",
      "+1",
      "1e3",
      "1,5",
      "1.123456789",
      ".5",
      "5.",
      "0x10",
      "NaN",
      "Infinity",
      "1 000",
      "9999999999999999",
    ]) {
      expect(parseAmount(bad), bad).toBeNull();
    }
  });
  it("round trips with fmtExact", () => {
    for (const v of [1n, 123_456_789n, 100n * E8S, 5n * E8S + 10n]) {
      expect(parseAmount(fmtExact(v))).toBe(v);
    }
  });
});

describe("maxSendable", () => {
  it("leaves room for the fee", () => {
    expect(maxSendable(100n * E8S, "GOLDAO")).toBe(90n * E8S);
    expect(maxSendable(E8S, "ICP")).toBe(E8S - 10_000n);
    expect(maxSendable(5n, "ICP")).toBe(0n);
    expect(maxSendable(1_000_000_000n, "GOLDAO")).toBe(0n);
  });
});

describe("checkRecipient", () => {
  const blocked = ["epksw-wiaaa-aaaad-agwna-cai"];
  it("accepts a plain principal and returns it in canonical form", () => {
    const r = checkRecipient(` ${USER2} `, ME, blocked);
    expect(r).toEqual({ ok: true, principal: USER2 });
  });
  it("refuses account ids, subaccounts, garbage and wrong case", () => {
    expect(checkRecipient("a".repeat(64), ME, blocked).ok).toBe(false);
    expect(checkRecipient("aaaaa-aa.1", ME, blocked).ok).toBe(false);
    expect(checkRecipient("not an address", ME, blocked).ok).toBe(false);
    expect(checkRecipient("AAAAA-AA", ME, blocked).ok).toBe(false);
    expect(checkRecipient("", ME, blocked).ok).toBe(false);
    expect(checkRecipient("aaaaa-ab", ME, blocked).ok).toBe(false);
  });
  it("refuses anonymous, yourself and blocked addresses", () => {
    expect(checkRecipient("2vxsx-fae", ME, blocked).ok).toBe(false);
    expect(checkRecipient(ME, ME, blocked).ok).toBe(false);
    expect(checkRecipient(blocked[0], ME, blocked).ok).toBe(false);
  });
  it("refuses the Internet Computer system canisters", () => {
    for (const p of [
      "aaaaa-aa",
      "rrkah-fqaaa-aaaaa-aaaaq-cai",
      "rwlgt-iiaaa-aaaaa-aaaaa-cai",
      "qhbym-qaaaa-aaaaa-aaafq-cai",
    ]) {
      expect(checkRecipient(p, ME, []).ok, p).toBe(false);
    }
  });
  it("flags every canister address, not only the ones ending in -cai", () => {
    expect(looksLikeCanister("ryjl3-tyaaa-aaaaa-aaaba-cai")).toBe(true);
    expect(looksLikeCanister("aaaaa-aa")).toBe(true);
    expect(looksLikeCanister(ME)).toBe(false);
    expect(looksLikeCanister("not a principal")).toBe(false);
  });
});

function offer(over: Partial<OfferView>): OfferView {
  return {
    id: 1n,
    maker: Principal.fromText(ME),
    status: { __kind__: "Open", Open: null },
    askAmount: 3n * E8S,
    expiresAt: 0n,
    filled: 0n,
    minPart: 0n,
    swapHeld: 0n,
    createdAt: 0n,
    side: "sellGoldao" as Side,
    sellAmount: 1000n * E8S,
    ...over,
  };
}

describe("lockedInOffers", () => {
  it("counts only what is left of an offer sold in parts", () => {
    const r = lockedInOffers(
      [offer({ sellAmount: 1000n * E8S, filled: 400n * E8S })],
      ME,
    );
    expect(r.total.GOLDAO).toBe(600n * E8S);
  });

  it("adds up what is in escrow for own offers only, not once the buyer has paid", () => {
    const other = Principal.fromText("aaaaa-aa");
    const r = lockedInOffers(
      [
        offer({ id: 1n }),
        offer({ id: 2n, side: "sellIcp" as Side, sellAmount: 2n * E8S }),
        offer({ id: 3n, status: { __kind__: "Paid", Paid: null } }),
        offer({
          id: 7n,
          status: { __kind__: "NeedsReview", NeedsReview: "payout" as never },
        }),
        offer({
          id: 8n,
          status: { __kind__: "NeedsReview", NeedsReview: "ask" as never },
        }),
        offer({
          id: 4n,
          status: {
            __kind__: "Completed",
            Completed: { at: 0n, payoutBlock: 0n, askBlock: 0n },
          },
        }),
        offer({
          id: 5n,
          status: {
            __kind__: "Cancelled",
            Cancelled: { at: 0n, refundBlock: 0n },
          },
        }),
        offer({ id: 6n, maker: other }),
      ],
      ME,
    );
    expect(r.total.GOLDAO).toBe(2000n * E8S);
    expect(r.total.ICP).toBe(2n * E8S);
    expect(r.items.map((i) => i.id)).toEqual([1n, 2n, 8n]);
  });
  it("is empty when signed out", () => {
    expect(lockedInOffers([offer({})], null).items).toEqual([]);
  });
});
