# Trade-offs Catalog

Forty trade-offs that come up in design discussions. For each: when to choose which, and the hidden cost. Learn to say "it depends on X; here is how I would decide."

## Code and LLD

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 1 | Inheritance vs composition | True is-a, framework designed for extension | Behaviour varies independently, runtime swapping | Inheritance: fragile base class. Composition: more objects and wiring |
| 2 | Classes vs discriminated unions | New types added often | New operations added often | Expression problem either way |
| 3 | Exceptions vs Result types | Programmer errors, infrastructure failures | Expected business failures | Results: verbosity. Exceptions: invisible control flow |
| 4 | Abstraction now vs later (OCP vs YAGNI) | Variation already happened twice or is required | Speculative | Wrong abstraction is costlier than duplication |
| 5 | Mocks vs fakes | Verifying calls to true external boundaries | Your own ports | Mocks couple tests to implementation |
| 6 | Hexagonal vs simple layered/CRUD | Complex domain, long life, many integrations | Simple CRUD, prototypes | Mapping boilerplate |

## Data

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 7 | SQL vs NoSQL | Relationships, transactions, ad hoc queries | Massive scale on simple access patterns, flexible schema | NoSQL: app does joins and integrity. SQL: sharding effort at extreme scale |
| 8 | Normalize vs denormalize | Write heavy, integrity critical | Read heavy hot paths | Denormalized copies must be kept in sync |
| 9 | UUID vs sequential IDs | Distributed generation, unguessable | Compactness, join speed, internal tables | Random UUIDs fragment indexes (use UUIDv7) |
| 10 | B-tree vs LSM engine | Mixed OLTP, read latency | Write heavy, time series, logs | LSM: compaction, read amplification. B-tree: write amplification |
| 11 | Row store vs column store | OLTP point reads/writes | Analytics aggregations | Columnar: slow updates |
| 12 | Offset vs cursor pagination | Small datasets, page jumps | Large datasets, infinite scroll | Offset: slow deep pages, duplicates |
| 13 | Soft delete vs hard delete + archive | Undo, audit within the same table | Clean queries, GDPR | Soft delete leaks into every query and index |
| 14 | JSONB vs columns | Sparse, evolving attributes | Queried, constrained attributes | JSONB: weaker constraints and planner stats |

## Consistency and distribution

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 15 | Strong vs eventual consistency | Money, inventory, uniqueness | Counters, feeds, search | Strong: latency and availability. Eventual: anomalies and UX handling |
| 16 | Sync vs async replication | Zero data loss required | Low write latency | Sync: availability tied to replicas |
| 17 | Single leader vs multi leader vs leaderless | Simplicity, no conflicts | Multi region writes / extreme availability | Conflict resolution complexity |
| 18 | Optimistic vs pessimistic locking | Low contention, long think time | High contention, short critical sections | Optimistic: retries. Pessimistic: blocking, deadlocks |
| 19 | 2PC vs sagas | Inside one distributed database | Across services and third parties | Sagas: compensation logic, no isolation |
| 20 | Hash vs range partitioning | Even spread, point lookups | Range scans, time series | Hash: scatter gather ranges. Range: hot spots |
| 21 | Shard now vs scale up | Proven write/storage limit | Single node still has headroom | Sharding: permanent complexity |
| 22 | Consistent hashing vs fixed partitions | Dynamic cache node sets | Databases and brokers needing controlled moves | Rebalancing granularity |

## Communication and architecture

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 23 | Monolith vs microservices | Small team, evolving domain | Many teams, independent scaling and deploys | Microservices: distributed systems tax |
| 24 | Sync (REST/gRPC) vs async (events) | User waits for the answer | Side effects, fanout, load leveling | Async: eventual consistency, debugging |
| 25 | REST vs gRPC vs GraphQL | Public, cacheable APIs | Internal low latency / client driven data needs | gRPC: browser support. GraphQL: caching and cost control |
| 26 | Queue vs log (SQS vs Kafka) | Jobs, per message ack | Replay, many consumer groups, ordering per key | Kafka: ops, partition planning |
| 27 | Choreography vs orchestration | Few steps, loose coupling | Complex flows, timeouts, visibility | Choreography: implicit flow. Orchestration: central dependency |
| 28 | Polling vs push (SSE/WebSocket) | Infrequent updates, simplicity | Realtime UX | Push: stateful connections |
| 29 | Fanout on write vs on read | Most users with modest follower counts | Celebrities, inactive users | Write: amplification. Read: slow reads |
| 30 | Push vs pull CDN | Predictable static assets | Dynamic long tail | Push: management. Pull: first request misses |

## Reliability and operations

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 31 | Fail open vs fail closed | Availability matters more (rate limit for normal APIs) | Security/abuse sensitive paths | Open: abuse risk. Closed: outages |
| 32 | Retry vs fail fast | Transient, idempotent operations | Overloaded or non idempotent | Retry storms |
| 33 | Cache aside vs write through | General read heavy | Read after write freshness critical | Write through: write latency |
| 34 | Blue-green vs canary | Simple instant switch and rollback | Gradual risk reduction with metrics | Canary: needs good observability |
| 35 | Head vs tail trace sampling | Low cost, simple | Need all errors and slow traces | Tail: collector complexity |
| 36 | Managed service vs self hosted | Small team, speed | Cost at scale, control, compliance | Managed: lock in, cost. Self: ops burden |

## AI

| # | Trade-off | Choose A when | Choose B when | Hidden cost |
|---|---|---|---|---|
| 37 | Hosted LLM API vs self hosted | Quality, spiky traffic, small team | High steady volume, privacy, fine tuned small models | Self hosted: GPU ops and utilization risk |
| 38 | RAG vs fine tuning | Knowledge that changes, citations, permissions | Style/format/behaviour, narrow tasks | RAG: retrieval quality work. Fine tuning: stale knowledge, retraining |
| 39 | Workflow vs agent | Predictable steps | Open ended tasks | Agents: cost, latency, unpredictability |
| 40 | pgvector vs dedicated vector DB | Up to ~10M vectors, joins with app data | Very large scale, heavy filtering, managed scaling | Dedicated: another system to sync |

## How to present a trade-off in an interview

1. Name both options.
2. State the deciding factor ("this depends on how much contention we expect").
3. Pick one for this context with a number if possible.
4. Name the cost and how you will mitigate or monitor it.
5. State the signal that would make you switch.
