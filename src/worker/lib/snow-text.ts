/** `6-14"`, or `6"` when both ends round to the same inch. */
export function inchRange(low: number, high: number): string {
  const [from, to] = [Math.round(low), Math.round(high)];
  return from === to ? `${from}"` : `${from}-${to}"`;
}
