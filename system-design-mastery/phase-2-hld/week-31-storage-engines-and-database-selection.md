# Week 31: Storage Engines and Choosing a Database

> Phase 2: High Level Design | Block F: Foundations | 12 to 15 hours

## Why this week matters

"Which database would you use and why?" is in every HLD interview. A good answer comes from understanding how databases store data on disk (B-trees vs LSM trees), what data model fits the access patterns, and what consistency and scaling properties each family offers. This week you build a tiny LSM storage engine to make it concrete.

## Learning outcomes

- Explain B-tree and LSM-tree storage engines, write ahead logs, compaction, and Bloom filters.
- Explain read, write, and space amplification and which engine optimizes which.
- Compare database families: relational, key value, document, wide column, graph, time series, search, vector, analytical (columnar).
- Explain ACID vs BASE and OLTP vs OLAP.
- Choose a database for a given problem with a defensible argument.

## Concepts

### 1. Storage engine basics

![B-tree vs LSM](../assets/images/btree-vs-lsm.png)

**Write ahead log (WAL):** before changing data pages, append the change to a sequential log and fsync. On crash, replay the log. Sequential writes are fast; random writes are slow. Every durable database has some form of WAL.

**B-tree engines** (Postgres, MySQL InnoDB, SQLite):
- Data in fixed size pages organized as a balanced tree; updates modify pages in place (Postgres actually writes new tuple versions due to MVCC, but indexes are B-trees).
- Reads: O(log n), predictable.
- Writes: random I/O for page updates (plus WAL), write amplification from full page writes.

**LSM-tree engines** (RocksDB, LevelDB, Cassandra, ScyllaDB, HBase, many time series DBs):
1. Write goes to WAL + in-memory sorted **memtable**.
2. When the memtable is full, flush it to disk as an immutable sorted file (**SSTable**).
3. Reads check memtable, then SSTables from newest to oldest; **Bloom filters** skip files that definitely do not contain the key; sparse indexes locate the block.
4. **Compaction** merges SSTables in the background, dropping overwritten and deleted (tombstoned) keys.

| | B-tree | LSM |
|---|---|---|
| Write throughput | Good | Excellent (sequential) |
| Read latency | Excellent, predictable | Good, can vary (multiple files, compaction) |
| Write amplification | Moderate | Can be high (rewrites during compaction) |
| Space amplification | Fragmentation | Obsolete versions until compaction |
| Range scans | Excellent | Good (merge iterators) |
| Best for | OLTP mixed workloads | Write heavy: logs, metrics, messages, events |

Compaction strategies: **size tiered** (better write amplification, more space) vs **leveled** (better read and space, more write amplification).

### 2. Bloom filters

A bit array + k hash functions. Add: set k bits. Query: if any bit is 0, definitely absent; if all 1, probably present. No false negatives; tunable false positive rate. 10 bits per key gives about 1% false positives. Used in LSM engines, CDNs, Chrome Safe Browsing (formerly), and as a quick "username taken?" pre-check.

### 3. Data models and database families

| Family | Model | Examples | Strengths | Weaknesses | Typical uses |
|---|---|---|---|---|---|
| Relational | Tables, joins, SQL | Postgres, MySQL, SQL Server | ACID, joins, constraints, flexible queries, mature | Horizontal write scaling needs work (sharding, Citus, distributed SQL) | Default for business data |
| Distributed SQL | Relational, sharded with consensus | CockroachDB, YugabyteDB, Spanner, TiDB | SQL + horizontal scale + strong consistency | Latency of consensus, cost, complexity | Global apps needing SQL at scale |
| Key value | Key -> blob | Redis, DynamoDB, etcd, RocksDB | Simple, fast, scales | No ad hoc queries | Sessions, caches, carts, config |
| Document | JSON documents | MongoDB, Firestore, Couchbase | Flexible schema, nested data, good for aggregates read together | Joins weak, schema drift | Content, catalogs, user profiles |
| Wide column | Partition key + clustering key -> columns | Cassandra, ScyllaDB, HBase, Bigtable | Massive write throughput, linear scale, multi DC | Query-first modeling, no joins, limited secondary indexes | Messages, time series, activity feeds, IoT |
| Graph | Nodes + edges | Neo4j, Neptune, (TAO-like systems) | Multi hop traversals | Scaling, niche | Social graph queries, fraud rings, recommendations |
| Time series | Timestamped points | TimescaleDB, InfluxDB, Prometheus, ClickHouse | Compression, downsampling, time windows | Not general purpose | Metrics, IoT, monitoring |
| Search | Inverted index | Elasticsearch, OpenSearch, Meilisearch, Typesense | Full text, relevance, facets | Not a source of truth, eventual consistency | Product search, logs |
| Analytical (columnar) | Columns stored together | ClickHouse, BigQuery, Snowflake, DuckDB | Aggregations over billions of rows | Slow point updates | Analytics, dashboards, event analytics |
| Vector | Embeddings + ANN index | pgvector, Pinecone, Qdrant, Weaviate, Milvus | Similarity search | Approximate, cost at scale | RAG, recommendations, dedupe (week 49) |
| Object storage | Blobs by key | S3, GCS, R2, MinIO | Cheap, durable, infinite | High latency, no queries | Media, backups, data lakes |

### 4. Row vs column storage (OLTP vs OLAP)

- **Row store** (OLTP): all columns of a row together. Great for "get order 42 with all fields", inserts, updates.
- **Column store** (OLAP): each column stored separately, heavily compressed. Great for "sum revenue by country over 1B rows" (reads only 2 columns). Terrible for single row updates.

Pattern: OLTP database as source of truth -> CDC/ETL -> analytical store for dashboards. Never run heavy analytics on your primary OLTP database.

### 5. ACID vs BASE

- **ACID** (week 18): strong guarantees per transaction.
- **BASE**: Basically Available, Soft state, Eventually consistent. Many NoSQL systems trade consistency for availability and partition tolerance (week 34).
- In reality, it is a spectrum: DynamoDB offers strongly consistent reads and transactions; Cassandra offers tunable consistency (QUORUM); Postgres replicas are eventually consistent.

### 6. How to choose (the interview answer)

1. **Access patterns first:** what are the queries? Point lookups by key? Range scans by time? Ad hoc filters? Joins? Full text? Aggregations?
2. **Consistency needs:** money and inventory need transactions; likes and views do not.
3. **Scale:** read QPS, write QPS, data size, growth. Does it fit one big node for 2 to 3 years?
4. **Data shape:** relational, nested documents, graph, time series, blobs?
5. **Operational reality:** team expertise, managed offerings, cost, ecosystem.

Default: **start with Postgres** (it does relational, JSON, full text, geo with PostGIS, vectors with pgvector, time series with Timescale, queues with SKIP LOCKED). Add specialized stores when a specific access pattern outgrows it, and keep Postgres as the source of truth.

Examples:

| Problem | Choice | Why |
|---|---|---|
| Payments, orders | Postgres | Transactions, constraints, audit |
| Chat messages at WhatsApp scale | Cassandra/ScyllaDB (partition by chat, cluster by time) | Massive write throughput, time ordered per conversation |
| Product search | Postgres + OpenSearch/Meilisearch | Relevance, facets; Postgres stays source of truth |
| Metrics | Prometheus + long term store, or ClickHouse | Time series compression, downsampling |
| Sessions, rate limits | Redis | Speed, TTL |
| Event analytics | ClickHouse | Columnar aggregations |
| RAG corpus | pgvector (start), Pinecone/Qdrant (scale) | ANN search with metadata filters |
| Social graph (friends of friends) | Postgres adjacency + caching, or a graph DB for deep traversals | Depends on traversal depth |

## Drills

1. For each of 10 systems (Uber trips, Netflix viewing history, GitHub repos, Zomato menus, Discord messages, Google Docs, Stripe ledger, LinkedIn connections, a weather station network, ChatGPT conversations), pick a primary database and justify in 3 lines.
2. Calculate Bloom filter size for 100M keys at 1% false positive rate (formula: m = -n ln p / (ln 2)^2).
3. Explain why deletes in an LSM engine are writes (tombstones) and what can go wrong (tombstone accumulation slowing reads in Cassandra).

## POC: `tiny-lsm`

### Problem

Build a persistent key value store with an LSM tree in TypeScript.

### Requirements

- API: `put(key, value)`, `get(key)`, `delete(key)` (tombstone), `scan(start, end)`.
- WAL: append each write (length prefixed binary records with CRC32), fsync policy configurable (every write vs every 100 ms).
- Memtable: sorted structure (skip list or a sorted array with binary search; red black tree via a library is fine).
- Flush: memtable over 4 MB becomes an immutable SSTable file: data blocks (sorted key/value pairs), a sparse index (first key of each 4 KB block), a Bloom filter, a footer with offsets.
- Reads: memtable, then SSTables newest to oldest, Bloom filter check, sparse index, read one block.
- Compaction: size tiered (merge N similar sized tables into one, drop overwritten values and tombstones that are fully compacted).
- Recovery: on start, replay WAL into memtable, load SSTable metadata.
- Benchmark vs SQLite (`bun:sqlite`) for: 1M random writes, 1M random reads, range scans.

### Architecture

```mermaid
flowchart TB
  PUT[put / delete] --> WAL[(wal.log)]
  PUT --> MEM[Memtable<br/>sorted, in RAM]
  MEM -- size > 4MB --> IMM[Immutable memtable]
  IMM -- flush --> SST0[(sst-000123.db<br/>blocks + index + bloom)]
  SST0 & SST1[(sst-000122.db)] & SST2[(sst-000121.db)] -- compaction --> SSTM[(sst-000124.db)]
  GET[get] --> MEM --> IMM --> BF{Bloom filter<br/>maybe present?} -->|yes| IDX[Sparse index] --> BLK[Read block]
```

### SSTable file format (example)

```
[data block 0][data block 1]...[data block N]
[index block: (firstKey, offset, length) per data block]
[bloom filter block]
[footer: indexOffset(u64) indexLen(u32) bloomOffset(u64) bloomLen(u32) magic(u32)]
```

### Milestones

1. WAL + memtable + crash recovery tests (kill -9 during writes, verify all acknowledged writes survive).
2. Flush to SSTable + reads across tables.
3. Bloom filter + sparse index; measure read I/O before and after.
4. Compaction + tombstone handling.
5. Benchmarks vs SQLite with charts; explain the results with read/write amplification.

### Acceptance criteria

- [ ] No acknowledged write lost after kill -9 with fsync-per-write mode (test 100 times).
- [ ] Deleted keys stay deleted after compaction and restart.
- [ ] Bloom filter reduces SSTable reads for missing keys by more than 90%.
- [ ] Benchmark table: your LSM should beat SQLite on random writes; explain why it loses (if it does) on reads.

### Stretch goals

- Leveled compaction and compare write amplification.
- Block cache (LRU from week 23) and measure hit ratio.

## Interview questions

1. B-tree vs LSM tree: which would you pick for a write heavy logging system and why?
2. What is a WAL and why does every database have one?
3. How does a Bloom filter work? Where is it used?
4. SQL vs NoSQL: how do you decide?
5. Why should analytics not run on the OLTP database?
6. Design the storage for chat messages at 1B messages per day.

## Common mistakes

- "NoSQL scales, SQL does not" (both scale with the right design; the trade-offs differ).
- Choosing MongoDB for relational data with many joins.
- Picking a database by popularity, not access patterns.
- Using a search engine as the source of truth.

## Rabbit hole

**Core**
- Designing Data-Intensive Applications, chapter 3 Storage and Retrieval (book): https://dataintensive.net
- RocksDB wiki, overview and compaction: https://github.com/facebook/rocksdb/wiki
- Bloom filters by example (interactive): https://llimllib.github.io/bloomfilter-tutorial/

**Go deeper**
- The Log-Structured Merge-Tree, O'Neil et al. (paper): https://www.cs.umb.edu/~poneil/lsmtree.pdf
- Bigtable (paper): https://static.googleusercontent.com/media/research.google.com/en//archive/bigtable-osdi06.pdf
- Cassandra, a decentralized structured storage system (paper): https://www.cs.cornell.edu/projects/ladis2009/papers/lakshman-ladis2009.pdf
- Bitcask (simple log structured hash table, great first read) (paper): https://riak.com/assets/bitcask-intro.pdf
- Database Internals, Alex Petrov (book)
- Discord, How Discord Stores Trillions of Messages: https://discord.com/blog/how-discord-stores-trillions-of-messages
- ClickHouse, why it is fast: https://clickhouse.com/docs/en/concepts/why-clickhouse-is-so-fast

**Watch**
- CMU 15-445 lectures on storage and LSM (video): https://15445.courses.cs.cmu.edu

## Done checklist

- [ ] 10 database choices justified
- [ ] `tiny-lsm` with WAL, SSTables, Bloom filters, compaction, benchmarks
- [ ] Journal entry written
