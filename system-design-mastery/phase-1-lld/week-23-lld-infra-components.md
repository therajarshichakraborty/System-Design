# Week 23: Infrastructure Components (LRU/LFU Cache, Rate Limiter, Logger)

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

These are the LLD questions that double as data structure questions and as HLD building blocks. An LRU cache is in every CDN, database buffer pool, and browser. Rate limiters protect every API. A logging framework touches every pattern (singleton, strategy, chain, decorator, observer). Building them now makes weeks 30 and 39 (distributed caching and rate limiting) much easier.

## Learning outcomes

- Implement LRU in O(1) with a hash map + doubly linked list, and LFU in O(1) with frequency buckets.
- Implement 5 rate limiting algorithms and compare burst behaviour, memory, and accuracy.
- Design an extensible logging framework with levels, appenders, formatters, and async buffering.
- Discuss thread safety and TTLs for each.

## Part 1: LRU Cache

### Design

- `Map<K, Node>` for O(1) lookup.
- Doubly linked list ordered by recency: head = most recent, tail = least recent.
- `get`: move node to head. `put`: insert at head; if over capacity, evict tail.

```ts
class Node<K, V> { prev: Node<K, V> | null = null; next: Node<K, V> | null = null; constructor(public key: K, public value: V, public expiresAt: number) {} }

export class LRUCache<K, V> {
  private map = new Map<K, Node<K, V>>();
  private head: Node<K, V> | null = null;
  private tail: Node<K, V> | null = null;
  constructor(private capacity: number, private defaultTtlMs = Infinity, private now = Date.now) {
    if (capacity < 1) throw new Error('capacity must be >= 1');
  }

  get(key: K): V | undefined {
    const n = this.map.get(key);
    if (!n) return undefined;
    if (n.expiresAt <= this.now()) { this.remove(n); this.map.delete(key); return undefined; } // lazy expiry
    this.moveToHead(n);
    return n.value;
  }

  set(key: K, value: V, ttlMs = this.defaultTtlMs): void {
    const existing = this.map.get(key);
    if (existing) { existing.value = value; existing.expiresAt = this.now() + ttlMs; this.moveToHead(existing); return; }
    const n = new Node(key, value, this.now() + ttlMs);
    this.map.set(key, n); this.addToHead(n);
    if (this.map.size > this.capacity) { const t = this.tail!; this.remove(t); this.map.delete(t.key); }
  }

  private addToHead(n: Node<K, V>) { n.prev = null; n.next = this.head; if (this.head) this.head.prev = n; this.head = n; if (!this.tail) this.tail = n; }
  private remove(n: Node<K, V>) {
    if (n.prev) n.prev.next = n.next; else this.head = n.next;
    if (n.next) n.next.prev = n.prev; else this.tail = n.prev;
    n.prev = n.next = null;
  }
  private moveToHead(n: Node<K, V>) { if (this.head === n) return; this.remove(n); this.addToHead(n); }
}
```

JS shortcut worth mentioning: a `Map` preserves insertion order, so `delete` + `set` on access and evicting `map.keys().next().value` gives LRU in a few lines. Know both; interviewers usually want the linked list.

## Part 2: LFU Cache (O(1))

- `keyToNode: Map<K, {value, freq}>`
- `freqToKeys: Map<number, Set<K>>` (a JS `Set` keeps insertion order, so the first key in a bucket is the least recently used among equal frequency)
- `minFreq` tracks the smallest frequency present.

```ts
export class LFUCache<K, V> {
  private vals = new Map<K, { v: V; f: number }>();
  private buckets = new Map<number, Set<K>>();
  private minFreq = 0;
  constructor(private cap: number) {}

  get(k: K): V | undefined {
    const e = this.vals.get(k); if (!e) return undefined;
    this.touch(k, e); return e.v;
  }
  set(k: K, v: V) {
    if (this.cap === 0) return;
    const e = this.vals.get(k);
    if (e) { e.v = v; this.touch(k, e); return; }
    if (this.vals.size >= this.cap) {
      const b = this.buckets.get(this.minFreq)!;
      const evict = b.values().next().value as K;
      b.delete(evict); this.vals.delete(evict);
    }
    this.vals.set(k, { v, f: 1 });
    (this.buckets.get(1) ?? this.buckets.set(1, new Set()).get(1)!).add(k);
    this.minFreq = 1;
  }
  private touch(k: K, e: { f: number }) {
    const b = this.buckets.get(e.f)!; b.delete(k);
    if (b.size === 0 && this.minFreq === e.f) this.minFreq++;
    e.f++;
    (this.buckets.get(e.f) ?? this.buckets.set(e.f, new Set()).get(e.f)!).add(k);
  }
}
```

LRU vs LFU vs others:

| Policy | Good for | Weakness |
|---|---|---|
| LRU | Recency heavy workloads | A single scan of cold keys flushes the cache |
| LFU | Stable popular items | Old popular items never leave (add decay/aging) |
| FIFO | Simplicity | Ignores usage |
| TinyLFU / W-TinyLFU (Caffeine) | Best general hit ratios | Complexity |
| Redis approximated LRU/LFU | Huge key counts, sampling based | Approximate |

## Part 3: Rate Limiter (5 algorithms)

![Token bucket](../assets/images/token-bucket.png)

```ts
export interface RateLimiter { tryAcquire(key: string, now?: number): { allowed: boolean; remaining: number; retryAfterMs: number } }
```

| Algorithm | Idea | Burst | Memory per key | Accuracy |
|---|---|---|---|---|
| Fixed window counter | Count per clock window (per minute) | 2x burst at window edges | 1 counter | Low at edges |
| Sliding window log | Store timestamps of each request | Smooth | O(limit) timestamps | Exact |
| Sliding window counter | Weighted current + previous window | Smooth enough | 2 counters | Approximate, very good |
| Token bucket | Tokens refill at rate r up to capacity b | Allows bursts up to b | tokens + last refill time | Good |
| Leaky bucket | Queue drains at constant rate | Smooths output | queue or counter | Good, adds latency |

Token bucket (lazy refill, no timers):

```ts
export class TokenBucket implements RateLimiter {
  private state = new Map<string, { tokens: number; last: number }>();
  constructor(private capacity: number, private refillPerSec: number) {}
  tryAcquire(key: string, now = Date.now()) {
    const s = this.state.get(key) ?? { tokens: this.capacity, last: now };
    const elapsed = (now - s.last) / 1000;
    s.tokens = Math.min(this.capacity, s.tokens + elapsed * this.refillPerSec);
    s.last = now;
    let allowed = false;
    if (s.tokens >= 1) { s.tokens -= 1; allowed = true; }
    this.state.set(key, s);
    const retryAfterMs = allowed ? 0 : Math.ceil(((1 - s.tokens) / this.refillPerSec) * 1000);
    return { allowed, remaining: Math.floor(s.tokens), retryAfterMs };
  }
}
```

Sliding window counter:

```ts
// estimate = prevCount * (1 - elapsedInCurrentWindow / windowSize) + currCount
```

Design discussions:
- **Keying:** per IP, per user, per API key, per endpoint, per tenant; layered limits.
- **Memory:** evict idle keys (LRU from Part 1!).
- **Distributed:** in memory limits per instance multiply by instance count. Week 39 moves state to Redis with atomic Lua scripts.
- **Response:** 429 + `Retry-After` + `RateLimit-*` headers.

## Part 4: Logging Framework

### Requirements

- Levels: TRACE < DEBUG < INFO < WARN < ERROR < FATAL; configurable min level per logger name (`app.db` DEBUG, root INFO).
- Hierarchical loggers (`app.http.auth` inherits from `app.http`).
- Appenders (where): console, file with rotation (size or daily), HTTP batch (to a log service).
- Formatters (how): JSON, pretty text, logfmt.
- Context: child loggers with bound fields (`log.child({ requestId })`).
- Async, buffered appenders that never block the request path; flush on shutdown.
- Redaction of secrets (`password`, `authorization`, `token` keys).

### Pattern map

```mermaid
classDiagram
  class LoggerFactory { <<singleton>> +getLogger(name) Logger }
  class Logger { +name +level +child(fields) Logger +info(msg, fields) ... }
  class LogRecord { <<value object>> +level +msg +fields +time +loggerName }
  class Appender { <<interface>> +append(record) }
  class Formatter { <<interface>> +format(record) string }
  class Filter { <<interface>> +accept(record) bool }
  class AsyncAppender { -buffer -inner: Appender }
  class RedactingFormatter
  LoggerFactory --> Logger
  Logger --> Appender : chain to parent
  Appender <|.. ConsoleAppender
  Appender <|.. RotatingFileAppender
  Appender <|.. HttpBatchAppender
  Appender <|.. AsyncAppender
  AsyncAppender --> Appender : decorates
  Appender --> Formatter : strategy
  Formatter <|.. JsonFormatter
  Formatter <|.. RedactingFormatter
  RedactingFormatter --> Formatter : decorates
```

Singleton (factory), Strategy (formatter), Decorator (async, redacting), Chain of Responsibility (record bubbles up the logger hierarchy, like log4j additivity), Observer (appenders subscribed to loggers), Builder (config).

## Drills

1. Implement LRU (linked list version) in 15 minutes from a blank file, timed, three times this week.
2. Implement all 5 rate limiters; write a simulation that sends bursty traffic and plots allowed requests per second for each (CSV + any chart tool).
3. Explain why a fixed window allows 2x the limit at boundaries with a timeline drawing.

## POC: `infra-kit` library

### Requirements

- `LRUCache` and `LFUCache` with TTL, `onEvict` callback, stats (hits, misses, evictions, hit ratio), and a `getOrLoad(key, loader)` that uses single flight (week 18) to prevent stampedes.
- Rate limiter package with all 5 algorithms behind one interface, a Hono middleware using any of them, standard headers.
- Logger package with the requirements above; benchmark against pino for 1M log lines (do not expect to win, measure the gap and explain it).
- Model based tests (fast-check commands) for LRU and LFU against a naive reference implementation.

### Acceptance criteria

- [ ] LRU and LFU operations are O(1): benchmark 1M ops at capacity 10k and 1M, time per op roughly constant.
- [ ] Model based tests: 1,000 random op sequences match the reference.
- [ ] Rate limiter simulation chart in README showing burst differences.
- [ ] Logger never blocks: with a slow HTTP appender (500 ms), request latency is unaffected; buffer has a max size and a drop policy (count dropped logs).

### Stretch goals

- Implement W-TinyLFU (simplified) and compare hit ratios on a Zipfian workload.
- Logger: sampling (log 1% of DEBUG in production) and per request debug override via header.

## Interview questions

1. Design an LRU cache with O(1) operations. Make it thread safe.
2. LRU vs LFU: when is each better? What is the scan problem?
3. Compare rate limiting algorithms. Which would you choose for a public API and why?
4. How do you rate limit across 20 API servers?
5. Design a logging library. Which patterns appear and where?
6. How do you prevent logging from slowing down requests?

## Common mistakes

- O(n) eviction (scanning for the oldest entry).
- Rate limiters with timers per key (do lazy refill instead).
- Synchronous file writes in log calls.
- Logging secrets.

## Rabbit hole

**Core**
- Redis key eviction (approximated LRU and LFU): https://redis.io/docs/latest/develop/reference/eviction/
- Cloudflare, How we built rate limiting capable of scaling to millions of domains: https://blog.cloudflare.com/counting-things-a-lot-of-different-things/
- Stripe, Scaling your API with rate limiters: https://stripe.com/blog/rate-limiters

**Go deeper**
- TinyLFU paper (paper): https://arxiv.org/abs/1512.00727
- Caffeine design (Java cache, best in class): https://github.com/ben-manes/caffeine/wiki/Design
- pino (fast Node logger) and why it is fast: https://getpino.io
- LeetCode 146 (LRU) and 460 (LFU) for practice.

## Done checklist

- [ ] LRU three timed rounds
- [ ] Rate limiter simulation chart
- [ ] `infra-kit` with caches, limiters, logger, model based tests
- [ ] Journal entry written
