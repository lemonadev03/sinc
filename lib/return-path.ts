/** A path on this site to go back to, or null. Anything that could lead to another site is refused. */
export function returnPath(value: unknown): string | null {
  return typeof value === "string" && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : null;
}
