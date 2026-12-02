# HLD Interview Playbook

The framework, a component catalogue with when-to-use notes, the deep dive menu, and 40 problems with their key ideas. Pair with `templates/hld-answer-template.md`.

![Typical architecture](../assets/images/web-architecture-overview.png)

## 1. The framework (45 minutes)

| Minutes | Step | Output |
|---|---|---|
| 0 to 5 | Requirements | 3 to 5 functional, explicit non goals, NFR numbers |
| 5 to 10 | Estimates | QPS (avg, peak), storage, bandwidth, read:write; one line conclusion |
| 10 to 15 | API + entities | Endpoints/messages, core entities and owners |
| 15 to 25 | High level design | Diagram, numbered write path and read path |
| 25 to 40 | Deep dives | 2 to 3 hardest parts: options, choice, cost |
| 40 to 45 | Wrap up | Bottlenecks, failures, evolution, monitoring |

## 2. Questions to ask in the first 5 minutes

- Who are the users, and what are the top 3 actions?
- How many users (DAU), and how is usage distributed over the day? Peak events?
- Read heavy or write heavy?
- Latency expectations for the main path?
- Consistency: what must never be wrong? What can be stale?
- Data retention and size? Media involved?
- Global or regional? Compliance?
- Existing constraints (cloud, team, budget)?

## 3. Component catalogue

| Component | Use for | Key trade-offs to mention |
|---|---|---|
| DNS + GeoDNS | Region routing, failover | TTL vs failover speed |
| CDN | Static assets, media, cacheable GETs, edge compute | Invalidation, private content via signed URLs |
| L4/L7 load balancer | Spread traffic, health checks, TLS termination | Algorithm choice, sticky sessions avoidance |
| API gateway / BFF | Auth, rate limits, routing, aggregation | Do not put business logic in it |
| Stateless app services | Business logic | Horizontal scale, graceful shutdown |
| WebSocket/SSE gateways | Realtime push | Stateful, connection registry, drain on deploy |
| Relational DB (Postgres) | Source of truth, transactions | Vertical first, replicas, partitioning, sharding later |
| Wide column (Cassandra/Scylla) | Huge write volume, time ordered per key | Query first modeling, no joins |
| Key value (Redis/DynamoDB) | Sessions, counters, caches, idempotency, rate limits | Memory cost, persistence settings |
| Document DB | Flexible aggregates read together | Joins weak |
| Search engine | Full text, facets, typeahead | Not source of truth, eventual |
| Vector DB / pgvector | Semantic search, RAG, recommendations | Recall vs latency vs memory, filtering |
| Columnar / OLAP (ClickHouse, BigQuery) | Analytics, event aggregation | Slow point updates |
| Object storage (S3) | Media, files, backups, data lake | Latency, egress cost, presigned URLs |
| Cache (Redis, in-process) | Hot reads | Invalidation, stampedes, hot keys |
| Queue (SQS, RabbitMQ, BullMQ) | Background jobs, load leveling | Visibility timeout, DLQ, idempotent consumers |
| Log/stream (Kafka/Redpanda) | Events, fanout to many consumers, CDC, replay | Partition count, ordering per key, lag |
| Workflow engine (Temporal, Inngest) | Long running multi step processes, sagas, agents | Vendor/ops, determinism rules |
| Scheduler | Cron, delayed jobs | Exactly once is impossible; idempotency |
| Coordination (etcd, ZooKeeper) | Leader election, config, locks with fencing | Keep small, not a database |
| Observability stack | Metrics, logs, traces, alerts | Cardinality, sampling, SLOs |
| LLM gateway | Routing, budgets, caching, fallbacks for AI | Token based limits, streaming |

## 4. Deep dive menu (pick by problem type)

| If the problem is about | Go deep on |
|---|---|
| Read heavy content | Cache layers, CDN, fanout, hot keys, pagination |
| Write heavy ingestion | Partitioning, LSM stores, batching, backpressure, queues |
| Realtime | Connection gateways, routing, ordering, presence, reconnection/sync |
| Money / inventory | Idempotency, transactions, locking, ledgers, sagas, reconciliation |
| Search | Inverted index, ranking, freshness via CDC, typeahead |
| Geo | Geohash/H3/quadtree, moving objects in memory, matching |
| Media | Upload pipeline, transcoding DAG, ABR, storage tiers, egress cost |
| Coordination | Consensus, leader election, distributed locks with fencing |
| AI | Latency budget (TTFT), cost per request, retrieval quality, evals, guardrails, async jobs |
| Multi tenant SaaS | Isolation model, noisy neighbours, quotas, per tenant routing |

## 5. Standard numbers (see `numbers-and-estimation.md`)

- 1 day is about 10^5 seconds; 1M/day is about 12/s.
- Redis about 100k ops/s per node; Postgres 10k+ simple reads/s on good hardware; app server 1k to 10k req/s per instance.
- Same DC round trip 0.5 ms; cross continent 100 to 250 ms.

## 6. Forty problems with key ideas

| # | Problem | Key ideas |
|---|---|---|
| 1 | URL shortener | Code generation (KGS/random), 302 vs 301, cache, async analytics |
| 2 | Pastebin | Content in object storage, expiry, burn after read |
| 3 | Unique ID generator | Snowflake layout, worker ids, clock skew, UUIDv7 |
| 4 | Rate limiter service | Algorithms, Redis Lua, distributed accuracy vs latency, fail open/closed |
| 5 | Distributed cache | Consistent hashing, replication, eviction, hot keys |
| 6 | Key value store (Dynamo) | Partitioning, replication, quorums, vector clocks, hinted handoff, Merkle trees |
| 7 | Chat (WhatsApp) | Gateways, registry, per conversation seq, offline sync, receipts |
| 8 | Slack/Discord | Channels at scale, fanout on read for large channels, presence |
| 9 | Notification system | Priority queues, providers, preferences, dedupe, tracking |
| 10 | News feed (Twitter/Instagram) | Hybrid fanout, celebrities, ranking, hydration, counters |
| 11 | Typeahead | Trie with top K, offline build + realtime trending, edge caching |
| 12 | Web crawler | URL frontier with politeness per host, dedupe (Bloom filters, content hashes), robots.txt, distributed workers |
| 13 | Search engine | Inverted index, sharding, ranking, freshness |
| 14 | YouTube/Netflix | Upload, chunked transcoding DAG, ABR, CDN, costs |
| 15 | Dropbox/Google Drive | Chunking, content addressing, delta sync, metadata, conflicts |
| 16 | Google Docs | OT vs CRDT, central sequencing per doc, presence cursors, snapshots |
| 17 | Uber | Location ingestion, geo index, matching, trip state, surge |
| 18 | Proximity (Yelp) | Static geo index (PostGIS/geohash), read heavy caching |
| 19 | Food delivery | Order parallel states, assignment with offers, ETAs |
| 20 | Ticketmaster/BookMyShow | Seat holds, virtual waiting room, contention, idempotent payments |
| 21 | Hotel/Airbnb booking | Per night inventory, search with availability, double booking prevention |
| 22 | Payment system | Intents, idempotency, ledger, webhooks, reconciliation |
| 23 | Digital wallet | Ledger, balance consistency, transfers, limits, fraud checks |
| 24 | Stock exchange | Order book per symbol, single threaded matching engine, sequencer, market data fanout |
| 25 | Metrics/monitoring system | Time series ingestion, downsampling, retention, alert evaluation |
| 26 | Log aggregation | Agents, Kafka, indexing vs columnar, retention tiers |
| 27 | Distributed job scheduler | Claiming with leases, SKIP LOCKED / partitions, retries, idempotency |
| 28 | Leaderboard | Redis sorted sets, sharded leaderboards, approximate ranks at scale |
| 29 | Ad click aggregation | Streaming aggregation, exactly once effects, late events, reconciliation with batch |
| 30 | Top K / trending | Count-min sketch, heavy hitters, sliding windows |
| 31 | Email service (Gmail) | Storage per mailbox, search, spam filtering pipeline, attachments |
| 32 | Collaborative whiteboard (Figma) | Multiplayer server per document, CRDT-like properties, fractional indexing |
| 33 | Code deployment system | Artifacts, rollouts, canaries, rollback, audit |
| 34 | API gateway | Routing, auth, rate limits, plugins, config distribution |
| 35 | Online judge (LeetCode) | Sandboxed execution, queues, autoscaling workers, contest spikes |
| 36 | LLM platform / ChatGPT | Gateway, streaming, conversation storage, quotas, GPU serving, safety |
| 37 | RAG for enterprise docs | Ingestion, permissions, hybrid retrieval, rerank, evals |
| 38 | AI agent platform | Durable execution, tools, approvals, guardrails, evals |
| 39 | Recommendation system | Candidate gen + ranking + re-ranking, feature store, A/B |
| 40 | Fraud detection | Streaming features, low latency scoring, rules + ML, feedback delay |

## 7. Failure modes to mention (pick relevant)

- Region or AZ outage -> multi AZ replicas, failover, multi region for critical paths.
- Primary DB failure -> automatic failover, possible data loss window with async replication.
- Cache failure -> stampede protection, degrade to DB with load shedding.
- Queue backlog -> autoscale consumers on lag, shed low priority work.
- Hot partition -> key salting, caching, splitting.
- Dependency slow -> timeouts, circuit breakers, fallbacks.
- Bad deploy -> canary, automated rollback, feature flags.
- Thundering herd on recovery -> jittered retries, gradual ramp.

## 8. Phrases that signal seniority

- "Before choosing a database, here are the access patterns."
- "This path needs read your writes; everything else can be eventually consistent."
- "Every write path is idempotent because retries will happen."
- "The bottleneck at 10x will be X; at 100x it will be Y; here is how we evolve."
- "We would know this is working by these SLIs, and alert on SLO burn."
- "I am choosing the simpler option now; here is the signal that would make me revisit."

## Resources

- System Design Primer: https://github.com/donnemartin/system-design-primer
- Hello Interview, system design learning: https://www.hellointerview.com/learn/system-design/in-a-hurry/introduction
- ByteByteGo system-design-101: https://github.com/ByteByteGoHq/system-design-101
- awesome-system-design-resources: https://github.com/ashishps1/awesome-system-design-resources
- System Design Interview Vol 1 and 2, Alex Xu (books)
