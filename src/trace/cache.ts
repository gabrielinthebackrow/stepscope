/** Optional second bound of an `LruCache`: a total weight. */
export interface WeightLimit<K, V> {
  weight: (value: V) => number;
  max: number;
  /** Entries for which this is true are never evicted for weight (the cache may then exceed `max`). */
  keep?: (key: K) => boolean;
}

/** Least-recently-used cache backed by a Map (insertion order is recency order). */
export class LruCache<K, V> {
  private readonly map = new Map<K, { value: V; weight: number }>();
  private total = 0;

  constructor(
    private readonly capacity: number,
    private readonly limit?: WeightLimit<K, V>,
  ) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("capacity must be >= 1");
  }

  get size(): number {
    return this.map.size;
  }

  /** Sum of the weights of the entries (0 without a weight function). */
  get weight(): number {
    return this.total;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (entry !== undefined) {
      this.map.delete(key);
      this.map.set(key, entry);
    }
    return entry?.value;
  }

  set(key: K, value: V): void {
    this.remove(key);
    const weight = this.limit ? this.limit.weight(value) : 0;
    this.map.set(key, { value, weight });
    this.total += weight;
    if (this.map.size > this.capacity) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.remove(oldest.value);
    }
    if (this.limit && this.total > this.limit.max) this.evictForWeight(this.limit);
  }

  private remove(key: K): void {
    const entry = this.map.get(key);
    if (!entry) return;
    this.map.delete(key);
    this.total -= entry.weight;
  }

  private evictForWeight({ max, keep }: WeightLimit<K, V>): void {
    for (const key of this.map.keys()) {
      if (this.total <= max) return;
      if (!keep?.(key)) this.remove(key);
    }
  }
}
