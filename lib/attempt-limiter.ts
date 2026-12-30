const MAX_KEYS = 10_000;

/**
 * Allows a number of attempts per key in a time window. Kept in memory: the
 * website runs as one process, and a restart only gives people a fresh window.
 */
export class AttemptLimiter {
  private windows = new Map<string, { count: number; endsAt: number }>();

  constructor(
    private limit: number,
    private windowMs: number
  ) {}

  /** Counts one attempt. Returns false when the key has none left. */
  take(key: string, now = Date.now()): boolean {
    const current = this.windows.get(key);
    if (current && current.endsAt > now) {
      if (current.count >= this.limit) return false;
      current.count += 1;
      return true;
    }
    if (this.windows.size >= MAX_KEYS) this.dropOld(now);
    this.windows.set(key, { count: 1, endsAt: now + this.windowMs });
    return true;
  }

  clear(key: string): void {
    this.windows.delete(key);
  }

  private dropOld(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.endsAt <= now) this.windows.delete(key);
    }
    // Still full of live windows: drop the oldest, so memory stays bounded.
    const oldest = this.windows.keys().next();
    if (this.windows.size >= MAX_KEYS && !oldest.done) this.windows.delete(oldest.value);
  }
}
