import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The DeFi module and the game must not depend on each other. Both may use the
// neutral modules (common components, lib/errors, lib/term-ui, backend icrc/admins).
const root = process.cwd();
const backend = join(root, "..", "backend");

const BACKEND_DEFI = [
  "lib/defi.mo",
  "lib/defi-config.mo",
  "lib/defi-ledger.mo",
  "types/defi.mo",
  "mixins/defi-api.mo",
];
const BACKEND_FORBIDDEN =
  /import\s+\w+\s+"[^"]*(game|ledger|security-log|ranking|treasury|test-faucet)[^"]*"/;

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("backend DeFi files", () => {
  for (const file of BACKEND_DEFI) {
    it(`${file} does not import game code`, () => {
      const text = readFileSync(join(backend, file), "utf8");
      const imports = text.split("\n").filter((l) => l.startsWith("import "));
      for (const line of imports) {
        // defi-ledger.mo is the DeFi ledger helper, the only allowed name with "ledger".
        const allowed =
          line.includes("defi-ledger") || line.includes("DefiLedger");
        if (!allowed) expect(line).not.toMatch(BACKEND_FORBIDDEN);
      }
    });
  }

  it("game files do not import DeFi code", () => {
    for (const file of [
      "lib/game.mo",
      "lib/ledger.mo",
      "mixins/game-api.mo",
      "types/game.mo",
    ]) {
      const path = join(backend, file);
      if (!existsSync(path)) continue;
      expect(readFileSync(path, "utf8")).not.toMatch(
        /import\s+\w+\s+"[^"]*defi/,
      );
    }
  });
});

describe("frontend DeFi files", () => {
  const defiFiles = [
    ...walk(join(root, "src/pages/defi")),
    ...walk(join(root, "src/components/defi")),
  ].filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__"));

  it("do not import from the game", () => {
    for (const file of defiFiles) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /from\s+["'][^"']*(pages\/game|components\/game|useGame)/,
      );
    }
  });

  it("game files do not import DeFi", () => {
    const gameFiles = walk(join(root, "src/pages/game")).filter((f) =>
      /\.(ts|tsx)$/.test(f),
    );
    for (const file of gameFiles) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /from\s+["'][^"']*defi/,
      );
    }
  });
});
