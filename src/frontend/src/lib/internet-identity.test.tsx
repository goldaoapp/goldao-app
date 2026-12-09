import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MIN = 60_000;
let sessionEndsAt = 0;
const signOut = vi.fn(async () => {});

function fakeIdentity(endsAtMs: number) {
  return {
    getPrincipal: () => ({ toString: () => "user-principal" }),
    getDelegation: () => ({
      delegations: [
        { delegation: { expiration: BigInt(endsAtMs) * 1_000_000n } },
      ],
    }),
  };
}

vi.mock("@icp-sdk/auth/client", () => ({
  AuthClient: class {
    async getIdentity() {
      return fakeIdentity(sessionEndsAt);
    }
    isAuthenticated() {
      return Date.now() < sessionEndsAt;
    }
    signOut = signOut;
  },
}));

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false, json: async () => ({}) })),
  );
  hidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  signOut.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  const { InternetIdentityProvider, useInternetIdentity } = await import(
    "./internet-identity"
  );
  const seen: { authenticated: boolean; principal: string | null }[] = [];
  function Probe() {
    const { isAuthenticated, identity } = useInternetIdentity();
    seen.push({
      authenticated: isAuthenticated,
      principal: identity ? identity.getPrincipal().toString() : null,
    });
    return null;
  }
  render(
    <InternetIdentityProvider>
      <Probe />
    </InternetIdentityProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return () => seen[seen.length - 1];
}

describe("InternetIdentityProvider session end", () => {
  it("closes the session a minute before the delegation expires", async () => {
    sessionEndsAt = Date.now() + 10 * MIN;
    const now = await mount();
    expect(now()).toEqual({ authenticated: true, principal: "user-principal" });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8 * MIN);
    });
    expect(now().authenticated).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(MIN + 1_000);
    });
    expect(now()).toEqual({ authenticated: false, principal: null });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("closes an ended session as soon as the tab is shown again", async () => {
    sessionEndsAt = Date.now() + 10 * MIN;
    const now = await mount();
    // A hidden tab whose timer was delayed past the end of the session.
    hidden = true;
    vi.setSystemTime(Date.now() + 30 * MIN);
    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(now()).toEqual({ authenticated: false, principal: null });
  });
});
