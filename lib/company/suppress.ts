export const SUPPRESS_BELOW = 5;

/** Small counts could identify someone, so they are reported as "<5". Zero stays 0. */
export function suppress(n: number): number | "<5" {
  return n > 0 && n < SUPPRESS_BELOW ? "<5" : n;
}
