// Formatting helpers shared by every page.

export function fmtDate(ns: bigint): string {
  return new Date(Number(ns / 1_000_000n)).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function shortPrincipal(p: string): string {
  return p.length > 14 ? `${p.slice(0, 5)}…${p.slice(-5)}` : p;
}
