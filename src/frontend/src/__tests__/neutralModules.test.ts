import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Modules shared by several pages must not depend on any page. The game files
// re-export them, so this is the only direction allowed: pages -> shared.
const SHARED = [
  "src/components/common/Spinner.tsx",
  "src/components/common/ConfirmDialog.tsx",
  "src/components/common/CopyField.tsx",
  "src/hooks/usePageCanister.ts",
  "src/lib/term-ui.ts",
  "src/lib/common-format.ts",
  "src/lib/errors.ts",
];

describe("shared modules", () => {
  for (const file of SHARED) {
    it(`${file} does not import from a page`, () => {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      expect(text).not.toMatch(/from\s+["'][^"']*pages\//);
      expect(text).not.toMatch(/from\s+["']\.\.?\/[^"']*game/);
    });
  }
});
