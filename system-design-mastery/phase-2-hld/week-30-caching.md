# Week 30: Caching Everywhere

> Phase 2: High Level Design | Block F: Foundations | 12 to 15 hours

## Why this week matters

Caching is the highest leverage tool for read heavy systems: it cuts latency by 10 to 100x and protects databases. It is also a classic source of outages: stale data, stampedes that take down the database when a hot key expires, and inconsistent caches after writes. "There are only two hard things in computer science: cache invalidation and naming things." This week you learn to cache deliberately.

## Learning outcomes

- Place caches at every layer (browser, CDN, gateway, application, database) and know what each is good for.
- Implement cache aside, read through, write through, write back, and refresh ahead, with their consistency trade-offs.
- Choose eviction and TTL strategies; design cache keys and invalidation.
- Prevent stampedes (single flight, locks, probabilistic early expiration, stale while revalidate), handle hot keys and big keys.
- Understand Redis data structures, persistence, and clustering at a working level.

## Concepts

### 1. Cache layers

```mermaid
flowchart LR
  U[Browser cache<br/>HTTP headers] --> C[CDN edge<br/>static + public API GETs]
  C --> G[Gateway / reverse proxy cache]
  G --> A[App in-process cache<br/>LRU, ms TTL]
  A --> R[Distributed cache<br/>Redis]
  R --> D[(Database buffer pool<br/>+ OS page cache)]
```

| Layer | Latency | Shared? | Best for |
|---|---|---|---|
| Browser | 0 | Per user | Static assets, user specific GETs with ETag |
| CDN | 5 to 30 ms | Global per edge | Static, public, rarely changing data |
| In-process (LRU) | microseconds | Per instance | Config, feature flags, tiny hot sets |
| Redis | 0.2 to 1 ms | All instances | Sessions, computed views, counters, rate limits |
| DB buffer pool | inside the DB | DB | Automatic, size `shared_buffers` well |

### 2. Strategies

![Caching strategies](../assets/images/caching-strategies.png)

| Strategy | Read path | Write path | Consistency | Risk |
|---|---|---|---|---|
| Cache aside (lazy) | App reads cache, on miss reads DB and fills cache | App writes DB, then deletes (or updates) cache | Eventual, small stale window | Races between concurrent read-fill and write-delete |
| Read through | Cache library loads on miss | Same as cache aside | Same | Library dependency |
| Write through | Read cache | Write cache and DB synchronously | Strong-ish for single writer | Write latency, caches data never read |
| Write back (behind) | Read cache | Write cache, flush to DB async | Data loss on cache failure | Durability risk |
| Refresh ahead | Background refresh before expiry | n/a | Fresher hot keys | Wasted refreshes |

Default for most apps: **cache aside with delete on write** plus TTL as a safety net.

```ts
async function getUser(id: string): Promise<User> {
  const key = `user:v2:${id}`;                         // version the key format
  const hit = await redis.get(key);
  if (hit) return JSON.parse(hit);
  const user = await singleFlight(key, () => db.users.find(id)); // week 18 single flight
  await redis.set(key, JSON.stringify(user), 'EX', 300 + Math.floor(Math.random() * 60)); // jittered TTL
  return user;
}

async function updateUser(id: string, patch: Partial<User>) {
  await db.users.update(id, patch);
  await redis.del(`user:v2:${id}`);                    // delete, do not set (avoids racing writers)
}
```

Why delete instead of set on write: two concurrent writers can set the cache in the opposite order of their DB commits, leaving it stale forever (until TTL). Delete is safer. A remaining race (reader fetches old value, writer deletes, reader sets old value) is rare; mitigate with short TTLs, versioned values, or delayed double delete.

### 3. Invalidation strategies

- **TTL only:** simplest; staleness bounded by TTL.
- **Explicit delete on write:** fresh, but every write path must know every key it affects (hard with derived views).
- **Event driven invalidation:** DB change events (CDC, outbox) -> consumer deletes keys. Decoupled and reliable (week 36).
- **Versioned keys / generational:** include a version or `updated_at` in the key; old keys age out.
- **Tag based:** keep a set of keys per tag (`tag:project:42`), delete all on change (Next.js `revalidateTag` is this).

### 4. Stampede (thundering herd / dogpile)

A hot key expires; 10,000 concurrent requests miss and all hit the database at once.

Defenses:
1. **Single flight / request coalescing** in each instance.
2. **Distributed lock** (`SET lock:key NX PX 5000`): one instance rebuilds, others wait briefly or serve stale.
3. **Stale while revalidate:** store `{value, softExpiry}` with a longer hard TTL; after soft expiry, serve stale and refresh in the background.
4. **Probabilistic early expiration (XFetch):** each request recomputes early with probability rising as expiry approaches: recompute if `now - delta * beta * ln(random()) >= expiry`.
5. **Jittered TTLs** so many keys do not expire at the same moment.
6. **Warm up** caches before traffic shifts (deploys, failovers).

### 5. Hot keys and big keys

- **Hot key:** one key gets a huge share of traffic (a celebrity profile, a flash sale product). One Redis shard melts. Fixes: in-process LRU in front (microsecond TTL), replicate the key with suffixes (`product:1:r{0..9}`, read a random replica), read from Redis replicas.
- **Big key:** a 50 MB value or a set with 10M members. Slow to transfer and blocks Redis (single threaded) on delete. Fixes: split into chunks, use `UNLINK` (async delete), paginate with `SCAN`/`SSCAN`.

### 6. Eviction and sizing

- Policies: LRU, LFU, TTL based, random (Redis `maxmemory-policy`: `allkeys-lru`, `allkeys-lfu`, `volatile-ttl`, `noeviction`).
- Size from the working set: if 20% of items get 80% of reads, cache that 20%. Measure the **hit ratio**; a cache below about 80% hit ratio may not be worth its complexity for some workloads.
- Negative caching: cache "not found" results briefly to stop repeated misses (and enumeration attacks from hammering the DB).

### 7. HTTP caching (free performance)

```http
Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600
ETag: "a1b2c3"
Vary: Accept-Encoding
```

- `max-age` for browsers, `s-maxage` for shared caches (CDN), `private` for user specific data, `no-store` for sensitive data.
- Conditional requests: `If-None-Match` -> `304 Not Modified` saves bandwidth.
- Immutable assets with content hashes: `Cache-Control: public, max-age=31536000, immutable`.

### 8. Redis essentials

- Single threaded command execution (I/O threads optional): every command is atomic. Lua scripts and `MULTI/EXEC` give multi command atomicity.
- Data structures: strings, hashes, lists, sets, sorted sets (leaderboards, feeds, time windows), streams, bitmaps, HyperLogLog (approximate unique counts), geo (week 42), probabilistic structures (Bloom filters in Redis Stack).
- Persistence: RDB snapshots, AOF; as a cache you may disable both.
- High availability: replicas + Sentinel failover, or Redis Cluster (16,384 hash slots across shards; multi key ops need the same slot: use hash tags `{user:42}:profile`).
- Valkey is the community fork after the 2024 license change; managed options: ElastiCache/MemoryDB, Upstash (HTTP, serverless friendly).

### 9. When NOT to cache

- Data that must be strongly consistent on every read (balances shown before a payment decision: read the source).
- Low read:write ratio data.
- When a missing index is the real problem (fix the query first, week 19).

## Drills

1. For a product page (title, price, stock, reviews, recommendations), decide per field: which cache layer, TTL, and invalidation. Price and stock are not the same answer.
2. Draw the cache aside race that leaves stale data permanently when you SET on write.
3. Implement XFetch in 20 lines and explain beta.

## POC: Cache Lab

### Problem

A product catalog API (100k products, Zipfian traffic: 1% of products get 50% of reads) backed by Postgres with an artificially slow query (50 ms). Make it fast and safe.

### Requirements

- Baseline: no cache, measure p50/p99 and DB QPS at 2,000 req/s.
- Implement and benchmark, one at a time:
  1. In-process LRU only (from week 23).
  2. Redis cache aside with jittered TTL.
  3. Two tier: in-process (1 s TTL) + Redis (5 min TTL).
  4. Stampede test: expire the hottest key under load; measure DB spikes with no protection, single flight, Redis lock, stale while revalidate, XFetch.
  5. Write path: price updates 50 times/s; implement delete on write and CDC style invalidation via Postgres `LISTEN/NOTIFY` (a simple stand-in for real CDC).
  6. HTTP caching: ETags and `Cache-Control`; put Nginx or Varnish in front as a shared cache.
- Metrics endpoint: hit ratio per tier, DB QPS, p99. Grafana dashboard (optional this week, mandatory in week 40).

### Architecture

```mermaid
flowchart LR
  K[k6 Zipfian load] --> V[Nginx cache<br/>HTTP layer]
  V --> A1[app-1<br/>LRU] & A2[app-2<br/>LRU]
  A1 & A2 --> R[(Redis)]
  A1 & A2 --> PG[(Postgres<br/>products)]
  PG -- NOTIFY product_changed --> A1 & A2
```

### Database design

```sql
CREATE TABLE products (
  id           bigint PRIMARY KEY,
  sku          text NOT NULL UNIQUE,
  title        text NOT NULL,
  description  text NOT NULL,
  price_minor  bigint NOT NULL,
  stock        int NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION notify_product_change() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('product_changed', NEW.id::text);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER product_changed AFTER UPDATE ON products
FOR EACH ROW EXECUTE FUNCTION notify_product_change();
```

### Deliverable table

| Setup | p50 | p99 | DB QPS | Hit ratio | Max staleness observed |
|---|---|---|---|---|---|
| No cache | | | | | 0 |
| LRU only | | | | | |
| Redis | | | | | |
| Two tier | | | | | |

Stampede chart: DB QPS over time when the hot key expires, for each protection.

### Acceptance criteria

- [ ] Two tier p99 under 5 ms at 2,000 req/s; DB QPS reduced by more than 95%.
- [ ] With stampede protection, hot key expiry causes at most 1 DB query per instance (single flight) or 1 globally (lock).
- [ ] After a price update, max observed staleness under 1 s with NOTIFY invalidation (measure).
- [ ] 304 responses served for unchanged products with ETags.

### Stretch goals

- Hot key replication with suffixed keys and compare Redis CPU.
- Use Redis client side caching (RESP3 tracking) and compare with your LRU tier.

## Interview questions

1. Cache aside vs write through vs write back: trade-offs?
2. How do you keep a cache consistent with the database?
3. What is a cache stampede and how do you prevent it?
4. How do you handle a hot key in Redis?
5. What do `max-age`, `s-maxage`, and `stale-while-revalidate` do?
6. When would you not use a cache?

## Common mistakes

- Caching without TTLs.
- Setting the cache on write (race) instead of deleting.
- Same TTL for millions of keys (synchronized expiry).
- Caching user specific responses at the CDN (data leak!).

## Rabbit hole

**Core**
- AWS Builders' Library, Caching challenges and strategies: https://aws.amazon.com/builders-library/caching-challenges-and-strategies/
- MDN, HTTP caching: https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching
- Redis docs: https://redis.io/docs/latest/

**Go deeper**
- Facebook, Scaling Memcache at Facebook (paper): https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf
- Optimal Probabilistic Cache Stampede Prevention, XFetch (paper): https://cseweb.ucsd.edu/~avattani/papers/cache_stampede.pdf
- Redis Cluster specification: https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/
- Varnish documentation: https://varnish-cache.org/docs/
- RFC 5861, stale-while-revalidate: https://www.rfc-editor.org/rfc/rfc5861
- Next.js caching and revalidation: https://nextjs.org/docs/app/building-your-application/caching

**Watch**
- Facebook memcache paper explained, many good talks; search "Scaling Memcache at Facebook NSDI" (video).

## Done checklist

- [ ] Product page caching plan
- [ ] Cache lab with all experiments and charts
- [ ] Journal entry written
