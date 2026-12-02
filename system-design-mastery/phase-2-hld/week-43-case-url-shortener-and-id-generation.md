# Week 43: Case Study, URL Shortener, Pastebin, and Unique ID Generation

> Phase 2: High Level Design | Block I: Case Studies | 12 to 15 hours

## Why this week matters

The URL shortener is the "hello world" of HLD interviews, but a strong answer goes deep on ID generation, caching, redirect semantics, analytics at scale, and abuse. Unique ID generation (Snowflake, ULID, ticket servers) is its own common question and underpins every system you will design. From this week on, every case study follows the full HLD template. Do one timed 45 minute mock per week.

## Case 1: URL Shortener (bit.ly)

### 1. Requirements

Functional:
- Create a short URL for a long URL (optional custom alias, optional expiry).
- Redirect short URL to the long URL.
- Click analytics (count, referrer, country, device, time series).
- Users can list and delete their links.

Non functional:
- Very read heavy (100:1). Redirect p99 under 50 ms (from the edge, ideally under 10 ms).
- High availability for redirects (99.99%); creation can be slightly less.
- Short codes unpredictable enough to prevent enumeration of private links.
- Durability: a created link never disappears before expiry.

### 2. Estimates

```
New URLs:        100M/month -> ~40/s avg, ~200/s peak
Redirects:       100:1 -> 10B/month -> ~4k/s avg, ~20k/s peak (viral links spike much more)
Storage:         100M/month x 12 x 5 years = 6B links x 500 B = 3 TB (fine for a sharded KV or big Postgres)
Code length:     base62, 7 chars = 62^7 = 3.5 trillion codes (plenty)
Cache:           20% hot links x daily 330M redirects ... cache the top ~10M links x 500 B = 5 GB (one Redis node)
Analytics:       10B click events/month x 200 B = 2 TB/month raw (columnar store, aggregate)
```

### 3. API

```http
POST /v1/links          { "url": "https://...", "alias": "optional", "expiresAt": "optional" }
-> 201 { "code": "aZ3kP9x", "shortUrl": "https://sho.rt/aZ3kP9x" }

GET /{code}             -> 302 Location: <long url>   (or 301, see below)
GET /v1/links?cursor=   -> user's links
GET /v1/links/{code}/stats?from=&to=&granularity=hour
DELETE /v1/links/{code}
```

### 4. Data model

```sql
CREATE TABLE links (
  code         varchar(16) PRIMARY KEY,         -- the partition key if sharded
  long_url     text NOT NULL,
  owner_id     uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz,
  is_custom    boolean NOT NULL DEFAULT false,
  disabled     boolean NOT NULL DEFAULT false   -- abuse takedown
);
CREATE INDEX ON links (owner_id, created_at DESC);
```

Access pattern is a pure key lookup by `code`: perfect for a KV store (DynamoDB, Cassandra) or Postgres; at 3 TB, Postgres with partitioning or a few shards keyed by code works.

### 5. Architecture

![URL shortener](../assets/images/url-shortener.png)

Write path: client -> API -> generate code -> insert (conditional insert for custom aliases: `ON CONFLICT DO NOTHING`, 409 if taken) -> return.

Read path: client -> CDN/edge (cache redirect responses for popular links) -> redirect service -> Redis -> DB on miss -> 302. Emit a click event asynchronously (never block the redirect on analytics).

### 6. Deep dives

**Code generation options:**

| Approach | How | Pros | Cons |
|---|---|---|---|
| Hash the URL (MD5/SHA) and take 7 base62 chars | Deterministic | Same URL gives same code (dedupe) | Collisions must be detected and retried; dedupe across users may not be wanted |
| Counter + base62 | Global sequence encoded | No collisions, short | Predictable (enumeration), central counter bottleneck |
| Counter with ranges (ticket server / KGS) | Each app server leases a block of 10k ids from a coordinator | No per request coordination, no collisions | Lost ranges on crash (fine), still sequential within a range: scramble with a bijective permutation (for example multiply by a large coprime mod 62^7, or Feistel cipher) |
| Random 7 to 8 chars | Crypto random | Unpredictable | Collision check needed (conditional insert), probability grows as the space fills |
| Snowflake id + base62 | 64 bit time ordered id | No coordination | 11 chars long |

Strong answer: **pre generated key ranges (KGS) + bijective scramble**, or **random 8 chars with conditional insert** (at 6B links in 62^8 = 218T space, collision probability per insert is about 0.003%, retry handles it).

**301 vs 302:** 301 (permanent) is cached by browsers, so later clicks never reach you (no analytics, cannot change destination). 302/307 keeps analytics and control. Most shorteners use 302, or 301 with short cache headers.

**Caching:** Redis cache aside with LRU; CDN caching of redirects with short `max-age` for viral links; negative caching for unknown codes (stop enumeration from hammering the DB); Bloom filter of existing codes as a pre-check.

**Analytics pipeline:** redirect service -> Kafka (`clicks` topic, keyed by code) -> stream processor aggregates per minute/hour -> ClickHouse (raw + rollups) -> stats API. Enrich with geo IP and user agent parsing in the consumer, not the redirect path.

**Abuse:** phishing/malware links (check against Safe Browsing, domain reputation, async scanning and takedown), rate limiting creation per user/IP, CAPTCHA for anonymous creation, disallow redirect loops.

**Expiry:** lazy (check `expires_at` on read) + background cleanup; free codes for reuse only after a long quarantine (or never).

### 7. Bottlenecks and evolution

- Viral link: one key gets 100k req/s. CDN caching + in-process LRU + Redis replica reads.
- DB growth: shard by code (hash) when one node is not enough; owner listing via a secondary index table keyed by owner.
- Multi region: replicate links globally (read only replicas or DynamoDB global tables); writes in one region are fine.

## Case 2: Pastebin (short version)

Differences from the shortener: content is large (up to 10 MB), so store text in **object storage** (key = paste id) and metadata in the DB; serve via CDN; syntax highlighting client side; expiry and burn after read (delete on first read with a conditional delete); private pastes with unguessable ids; size limits and abuse scanning.

## Case 3: Unique ID Generation

### Requirements

Unique across a distributed system, generated without a central bottleneck, roughly time sortable (helps B-tree locality and pagination), compact (64 bits ideally), high throughput (100k+/s per node).

| Scheme | Size | Sortable | Coordination | Notes |
|---|---|---|---|---|
| DB auto increment | 64 bit | Yes | Central DB | Bottleneck, leaks volume |
| UUIDv4 | 128 bit | No | None | Random, index fragmentation |
| UUIDv7 | 128 bit | Yes (ms) | None | Great default for DB keys |
| ULID | 128 bit | Yes (ms) | None | Crockford base32 string form |
| Twitter Snowflake | 64 bit | Yes | Worker id assignment | 41 bits ms timestamp + 10 bits worker + 12 bits sequence = 4,096 ids per ms per worker |
| Instagram style | 64 bit | Yes | Shard id embedded | 41 bits time + 13 bits shard + 10 bits sequence, generated in Postgres via a PL/pgSQL function |
| Ticket server (Flickr) | 64 bit | Yes | Two DBs with odd/even increments | Simple, central-ish |
| Range leasing | 64 bit | Mostly | Lease ranges from a coordinator | Very cheap per id |

Snowflake layout:

```
| 1 bit unused | 41 bits: ms since custom epoch | 10 bits: worker id | 12 bits: sequence |
```

```ts
export class Snowflake {
  private lastMs = -1n; private seq = 0n;
  constructor(private workerId: bigint, private epoch = 1_735_689_600_000n /* 2025-01-01 */) {
    if (workerId < 0n || workerId > 1023n) throw new Error('workerId 0..1023');
  }
  next(): bigint {
    let now = BigInt(Date.now());
    if (now < this.lastMs) throw new Error(`clock moved backwards by ${this.lastMs - now}ms`); // or wait
    if (now === this.lastMs) {
      this.seq = (this.seq + 1n) & 4095n;
      if (this.seq === 0n) { while (now <= this.lastMs) now = BigInt(Date.now()); } // sequence exhausted: wait next ms
    } else this.seq = 0n;
    this.lastMs = now;
    return ((now - this.epoch) << 22n) | (this.workerId << 12n) | this.seq;
  }
}
```

Deep dive points: **worker id assignment** (static config, or lease from etcd/ZooKeeper/Redis with TTL so two workers never share an id), **clock skew** (refuse or wait when the clock moves backwards; NTP slew mode; monitor), 41 bits of ms lasts about 69 years from the custom epoch, JS numbers cannot hold 64 bit ints exactly (use `bigint` and serialize as strings in JSON!).

## Drills

1. Timed 45 minute mock: URL shortener, full template, recorded.
2. Calculate the collision probability for random 7 char base62 codes after 1B insertions (birthday bound: p is about n^2 / 2N).
3. Design the analytics schema in ClickHouse for clicks with hourly rollups.

## POC: Full URL Shortener with Analytics

### Architecture

```mermaid
flowchart LR
  U[Users] --> NG[Nginx edge cache]
  NG --> RD[redirect svc x2<br/>Bun]
  NG --> API[links API]
  API --> IDG[KGS: range leasing<br/>from Postgres sequence]
  API --> PG[(Postgres links)]
  RD --> R[(Redis LRU)]
  RD --> PG
  RD -->|click events| RP[(Redpanda clicks)]
  RP --> AGG[aggregator consumer<br/>geo + UA enrichment]
  AGG --> CH[(ClickHouse)]
  API -->|stats| CH
```

### Requirements

- Links API with auth (reuse week 41), custom aliases, expiry, owner listing with cursor pagination.
- Two code generators behind a strategy: (a) KGS range leasing + Feistel scramble to base62, (b) random 8 chars + conditional insert. Benchmark both.
- Snowflake service as a separate small library with tests for monotonicity, uniqueness across 4 workers, and clock rollback handling.
- Redirect service: Redis cache aside, negative caching, Bloom filter for unknown codes, 302 with `Cache-Control: private, max-age=0` for analytics links and `public, max-age=300` option for "static" links.
- Click events to Redpanda without blocking redirects (fire and forget with a local buffer; measure what happens when Redpanda is down: buffer, then drop with a counter).
- ClickHouse tables: raw clicks (MergeTree partitioned by day) + materialized view for hourly rollups; stats API.
- Load test: 20k redirects/s with a Zipfian distribution and one viral link at 30% of traffic.

### ClickHouse schema

```sql
CREATE TABLE clicks (
  code        String,
  ts          DateTime64(3),
  country     LowCardinality(String),
  device      LowCardinality(String),
  referrer    String
) ENGINE = MergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (code, ts);

CREATE MATERIALIZED VIEW clicks_hourly
ENGINE = SummingMergeTree ORDER BY (code, hour, country)
AS SELECT code, toStartOfHour(ts) AS hour, country, count() AS clicks
FROM clicks GROUP BY code, hour, country;
```

### Acceptance criteria

- [ ] Redirect p99 under 10 ms at 20k req/s on your machine (with cache), viral link included.
- [ ] Zero duplicate codes across 10M generated codes from 4 concurrent API instances.
- [ ] Redpanda outage does not affect redirect latency; dropped event count is reported.
- [ ] Stats API returns hourly series for a link from ClickHouse in under 100 ms.

### Stretch goals

- Safe browsing check pipeline that disables malicious links asynchronously.
- Multi region simulation: two redirect clusters reading from a replicated store.

## Interview questions

1. Design a URL shortener. How do you generate short codes without collisions?
2. 301 or 302 for redirects? Why?
3. How do you handle a link that suddenly gets 100k clicks per second?
4. How do you design analytics for billions of clicks?
5. Design a distributed unique ID generator. How do you handle clock skew?
6. Why might UUIDv4 primary keys hurt database performance?

## Common mistakes

- Analytics writes on the redirect hot path.
- Sequential, guessable codes for private links.
- Forgetting custom alias conflicts and reserved words (`/api`, `/login`).
- 64 bit ids as JS numbers in JSON.

## Rabbit hole

**Core**
- Twitter, Announcing Snowflake: https://blog.x.com/engineering/en_us/a/2010/announcing-snowflake
- Instagram, Sharding and IDs at Instagram: https://instagram-engineering.com/sharding-ids-at-instagram-1cf5a71e5a5c
- Hello Interview, URL shortener (bit.ly) breakdown: https://www.hellointerview.com/learn/system-design/problem-breakdowns/bitly

**Go deeper**
- Flickr, Ticket Servers: Distributed Unique Primary Keys on the Cheap: https://code.flickr.net/2010/02/08/ticket-servers-distributed-unique-primary-keys-on-the-cheap/
- RFC 9562 (UUID versions including v7): https://www.rfc-editor.org/rfc/rfc9562
- ULID spec: https://github.com/ulid/spec
- ClickHouse docs, MergeTree and materialized views: https://clickhouse.com/docs
- Google Safe Browsing API: https://developers.google.com/safe-browsing
- System Design Interview Vol 1, chapters on unique ID generator and URL shortener (book)

## Done checklist

- [ ] Timed mock recorded and scored
- [ ] Collision math and ClickHouse schema drills
- [ ] Full shortener with KGS, Snowflake, cache, Redpanda, ClickHouse
- [ ] Journal entry written
