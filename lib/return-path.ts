/** A path on this site to go back to, or null. Anything that could lead to another site is refused. */
export function returnPath(value: unknown): string | null {
  return typeof value === "string" && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : null;
}

/** The same path with `?error=`, for the page to explain with `signInFailure`. */
export function withError(path: string, error: string): string {
  const url = new URL(path, "http://sinc");
  url.searchParams.set("error", error);
  return url.pathname + url.search;
}
