/**
 * Deduplicates per-track lookups and keeps successful results (including
 * "not found" as an empty string) in a small LRU. Errors are not cached.
 */
export class LookupCache {
  private readonly maxEntries: number;
  private readonly results = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  async get(key: string, lookup: () => Promise<string>, onFailure?: (error: unknown) => void): Promise<string> {
    const cached = this.results.get(key);
    if (cached !== undefined) {
      this.results.delete(key);
      this.results.set(key, cached);
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = lookup()
      .then((value) => {
        this.remember(key, value);
        return value;
      })
      .catch((error: unknown) => {
        try {
          onFailure?.(error);
        } catch {
          // A failing callback must never break the lookup itself.
        }
        return '';
      });
    this.inFlight.set(key, request);
    try {
      return await request;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private remember(key: string, value: string): void {
    if (!this.results.has(key) && this.results.size >= this.maxEntries) {
      const oldest = this.results.keys().next().value;
      if (oldest !== undefined) this.results.delete(oldest);
    }
    this.results.set(key, value);
  }
}
