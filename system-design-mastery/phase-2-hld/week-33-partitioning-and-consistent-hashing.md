# Week 33: Partitioning (Sharding) and Consistent Hashing

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

Replication copies the same data; partitioning splits different data across machines so writes and storage scale beyond one node. Choosing the partition key is one of the most consequential and least reversible decisions in a large system. Consistent hashing is the standard technique for distributing keys with minimal movement when nodes change, and it shows up in caches, databases, load balancers, and WebSocket routing.

## Learning outcomes

- Compare range, hash, list/directory, and geographic partitioning.
- Implement consistent hashing with virtual nodes; know rendezvous and jump hashing as alternatives.
- Choose partition keys from access patterns; avoid hot partitions; handle celebrity keys.
- Handle secondary indexes (local vs global), cross shard queries, and cross shard transactions.
- Plan rebalancing and resharding without downtime.

## Concepts

### 1. When to shard

Shard when one node cannot handle **writes** or **data size** even after vertical scaling, read replicas, caching, and archiving. Sharding adds permanent complexity: cross shard queries, transactions, operations. Many companies postpone it for years with a big Postgres. When you do shard, prefer tools that do it for you (Citus, Vitess, DynamoDB, Cassandra, distributed SQL) over hand rolled routing, unless the domain makes it trivial (tenant per shard).

### 2. Partitioning strategies

| Strategy | How | Pros | Cons |
|---|---|---|---|
| Range | Key ranges per shard (A-F, G-M...; or time ranges) | Efficient range scans | Hot spots (all new writes go to the latest time range) |
| Hash | shard = hash(key) mod N or a hash ring | Even distribution | Range scans hit all shards; naive mod N reshuffles everything when N changes |
| Directory / lookup | A table maps key -> shard | Total flexibility, move tenants individually | Lookup service is a dependency (cache it) |
| Geographic | By user region | Latency, data residency | Uneven region sizes, cross region users |
| Compound | Hash on one part, range on another (Cassandra partition key + clustering key) | Even spread + ordered within partition | Must know the partition key for every query |

### 3. Why `hash(key) mod N` fails

With 4 shards, going to 5 moves about 80% of keys (a key stays only if hash mod 4 equals hash mod 5). Massive data movement and cache misses.

### 4. Consistent hashing

![Consistent hashing ring](../assets/images/consistent-hashing-ring.png)

- Hash nodes and keys onto the same ring (0 to 2^32 - 1).
- A key belongs to the first node clockwise from its hash.
- Adding or removing a node moves only the keys in the affected arc: about K/N keys.
- **Virtual nodes:** each physical node gets many points on the ring (100 to 200), which evens out load and lets you weight bigger nodes with more vnodes. When a node leaves, its load spreads across many nodes, not just one neighbour.

```ts
import { createHash } from 'node:crypto';

const h32 = (s: string) => createHash('md5').update(s).digest().readUInt32BE(0);

export class HashRing {
  private ring: { point: number; node: string }[] = [];
  constructor(private vnodes = 150) {}

  add(node: string, weight = 1) {
    for (let i = 0; i < this.vnodes * weight; i++) this.ring.push({ point: h32(`${node}#${i}`), node });
    this.ring.sort((a, b) => a.point - b.point);
  }
  remove(node: string) { this.ring = this.ring.filter(v => v.node !== node); }

  get(key: string): string {
    if (!this.ring.length) throw new Error('empty ring');
    const p = h32(key);
    let lo = 0, hi = this.ring.length;                 // first point >= p (binary search)
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.ring[mid]!.point < p) lo = mid + 1; else hi = mid; }
    return this.ring[lo % this.ring.length]!.node;     // wrap around
  }

  getN(key: string, n: number): string[] {            // replicas: next n distinct nodes clockwise
    const out = new Set<string>(); const p = h32(key);
    let i = this.ring.findIndex(v => v.point >= p); if (i < 0) i = 0;
    while (out.size < n && out.size < new Set(this.ring.map(v => v.node)).size) { out.add(this.ring[i % this.ring.length]!.node); i++; }
    return [...out];
  }
}
```

Alternatives:
- **Rendezvous (highest random weight) hashing:** for each key, score every node with hash(key, node), pick the max. Simple, perfect balance, O(N) per lookup (fine for tens of nodes).
- **Jump consistent hash** (Google): O(log N), no memory, but nodes must be numbered 0..N-1 (good for shards, not arbitrary node removal).
- **Fixed number of partitions** (used by Kafka, Elasticsearch, Riak, Couchbase, Redis Cluster's 16,384 slots): create many more partitions than nodes upfront (for example 1,024), assign partitions to nodes, move whole partitions when rebalancing. Very common and operationally simple.

### 5. Choosing a partition key

Questions:
1. What key is in almost every query? (tenant_id, user_id, chat_id)
2. Does it spread load evenly? (cardinality, skew)
3. Does it keep data accessed together on one shard? (avoid cross shard joins)
4. Does it keep transactions within one shard?

| System | Good partition key | Why |
|---|---|---|
| Multi tenant SaaS | tenant_id | Every query is tenant scoped; transactions stay in a shard. Big tenants may need their own shard |
| Chat | conversation_id | Messages of a chat together, ordered by time within |
| Social posts | author_id | Profile pages are single shard; feeds handled separately (fanout) |
| Orders | customer_id or order_id | Depends: "my orders" vs order lookups by id (encode shard in the ID!) |
| Metrics | (metric, time bucket) | Avoid one hot partition for "now" |

**Encode the shard in the ID** (Instagram's approach): ID = timestamp bits + shard id bits + sequence. Any service can route a lookup by ID without a directory (week 43).

### 6. Hot partitions and celebrity problems

- A celebrity user's partition gets 1,000x the traffic.
- Fixes: add a random suffix to spread writes (`key#0..9`, reads must gather all), cache aggressively, special case large tenants (dedicated shard), split hot partitions (DynamoDB does adaptive capacity automatically), time bucketing for time series.

### 7. Secondary indexes in sharded systems

| | Local (document partitioned) index | Global (term partitioned) index |
|---|---|---|
| Where | Each shard indexes its own data | Index partitioned by the indexed value |
| Writes | Single shard | May update a different shard (async usually) |
| Reads by secondary key | Scatter gather to all shards | One shard |
| Examples | Elasticsearch, Cassandra secondary indexes, MongoDB | DynamoDB GSIs (eventually consistent) |

Scatter gather makes tail latency worse (week 27: the slowest shard decides).

### 8. Cross shard operations

- **Queries:** avoid via key choice; otherwise scatter gather, or maintain denormalized views keyed differently (CQRS, week 38), or ship data to an analytical store.
- **Transactions:** avoid; use sagas (week 36) or a distributed SQL database that does 2PC with consensus.
- **Joins:** co-locate related tables by the same shard key (Citus "distributed tables" co-located by tenant_id; reference tables replicated to every node).
- **Unique constraints across shards:** need a global lookup table or deterministic routing by the unique value.

### 9. Rebalancing and resharding without downtime

```mermaid
sequenceDiagram
  participant R as Router
  participant O as Old shard
  participant N as New shard
  Note over O,N: 1. Copy snapshot of moving partition to new shard
  O->>N: bulk copy
  Note over O,N: 2. Stream ongoing changes (logical replication / CDC)
  O->>N: change stream (catch up)
  Note over R: 3. Brief write pause for that partition (or dual write)
  R->>N: 4. Flip routing for the partition
  Note over O: 5. Verify, then delete old copy
```

Tools: Vitess (MySQL) resharding workflows, Citus shard rebalancer, DynamoDB automatic splits, Cassandra streaming when adding nodes.

## Drills

1. Partition keys for: Uber trips, Slack messages, Shopify stores, GitHub issues, Netflix viewing history. Identify the hot partition risk in each.
2. Simulate: 1M keys on 10 nodes with mod N vs consistent hashing (with 1, 10, 100, 200 vnodes). Add 1 node. Count moved keys and compute load standard deviation.
3. Explain how a "fixed 1,024 partitions" design rebalances when going from 4 to 5 nodes.

## POC: Consistent Hashing Library + Sharded KV Router

### Part A: Library

- `HashRing` with vnodes and weights, `getN` for replicas, rendezvous hashing, jump hash.
- Benchmark lookup speed and load distribution; chart std dev of keys per node vs vnode count.

### Part B: Sharded KV service

```mermaid
flowchart LR
  C[clients] --> RT[Router service<br/>hash ring, cached shard map]
  RT --> S1[(shard-1: Postgres)]
  RT --> S2[(shard-2: Postgres)]
  RT --> S3[(shard-3: Postgres)]
  ADM[Admin: add shard] --> RT
  ADM -.-> MIG[Migrator: copy + catch up + flip]
```

- A tiny multi tenant notes API: `PUT /tenants/:t/notes/:id`, `GET ...`, `GET /tenants/:t/notes?cursor=` (single shard query because shard key = tenant).
- Router uses a fixed partition design: 256 logical partitions mapped to physical shards by a shard map table; partition = jump_hash(tenant_id, 256).
- Add a 4th shard live: move a subset of partitions with copy + catch up (use an `updated_at` watermark for catch up, or logical replication for the stretch) + brief per partition write freeze + routing flip.
- During the move, run k6 load and count errors and stale reads.
- Hot tenant experiment: one tenant gets 50% of traffic; show its shard saturating; implement a fix (dedicated shard for that tenant via directory override).

### Database design (on each shard)

```sql
CREATE TABLE notes (
  tenant_id   text NOT NULL,
  id          text NOT NULL,
  partition   smallint NOT NULL,             -- logical partition, makes moving partitions easy
  body        text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX ON notes (partition, updated_at);
CREATE INDEX ON notes (tenant_id, updated_at DESC);
```

Router metadata (in its own small database or etcd):

```sql
CREATE TABLE shard_map (
  partition    smallint PRIMARY KEY,        -- 0..255
  shard        text NOT NULL,               -- 'shard-2'
  state        text NOT NULL CHECK (state IN ('active','moving','frozen')),
  version      int NOT NULL                 -- routers cache the map and refresh on version change
);
CREATE TABLE tenant_overrides (tenant_id text PRIMARY KEY, shard text NOT NULL);
```

### Acceptance criteria

- [ ] With 150 vnodes, keys per node std dev under 5% of the mean (chart).
- [ ] Adding a node moves about 1/N of keys (measured).
- [ ] Live partition move under load: zero lost writes, errors limited to the freeze window (measure the window).
- [ ] Hot tenant override relieves the hot shard (before/after p99).

### Stretch goals

- Use Citus in docker and compare effort with your hand rolled router.
- Replicate each partition to 2 shards using `getN` and serve reads from either.

## Interview questions

1. How do you choose a shard key? Give an example of a bad one.
2. Explain consistent hashing and why virtual nodes help.
3. How do you handle a celebrity or very large tenant?
4. How do you run a query that needs data from all shards?
5. How do you reshard a live system?
6. Local vs global secondary indexes?

## Common mistakes

- Sharding too early.
- `mod N` placement.
- Shard keys that do not appear in queries (everything becomes scatter gather).
- Auto increment IDs per shard that collide when merging or moving data.

## Rabbit hole

**Core**
- Designing Data-Intensive Applications, chapter 6 Partitioning (book)
- Toptal, A Guide to Consistent Hashing: https://www.toptal.com/big-data/consistent-hashing
- Instagram, Sharding and IDs at Instagram: https://instagram-engineering.com/sharding-ids-at-instagram-1cf5a71e5a5c

**Go deeper**
- Karger et al., Consistent Hashing and Random Trees (paper): https://www.cs.princeton.edu/courses/archive/fall09/cos518/papers/chash.pdf
- A Fast, Minimal Memory, Consistent Hash Algorithm (jump hash) (paper): https://arxiv.org/abs/1406.2294
- Notion, Sharding Postgres at Notion: https://www.notion.com/blog/sharding-postgres-at-notion
- Figma, How Figma's databases team lived to tell the scale: https://www.figma.com/blog/how-figmas-databases-team-lived-to-tell-the-scale/
- Vitess concepts: https://vitess.io/docs/concepts/
- Citus docs, multi tenant: https://docs.citusdata.com/en/stable/use_cases/multi_tenant.html
- DynamoDB partition key design: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html

**Watch**
- Gaurav Sen, Consistent Hashing (video): https://www.youtube.com/watch?v=zaRkONvyGr8

## Done checklist

- [ ] Partition key drills
- [ ] Ring simulation charts
- [ ] Sharded KV router with live partition move and hot tenant fix
- [ ] Journal entry written
