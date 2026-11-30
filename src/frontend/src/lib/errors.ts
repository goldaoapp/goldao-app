/**
 * Turns an error from the network layer into a message a person can act on.
 * Each page passes its own table of [pattern, message]; the first match wins.
 */
export function explainError(
  e: unknown,
  table: ReadonlyArray<readonly [RegExp, string]>,
): string {
  if (e instanceof Error) {
    // Agent errors carry the reject text deep inside the message.
    const m = e.message.match(/Reject text: (.*)/);
    const text = m ? m[1] : e.message;
    const known = table.find(([re]) => re.test(text));
    return known ? known[1] : text;
  }
  return "Something went wrong. Try again.";
}
