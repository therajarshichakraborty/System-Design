# The 52 Week Roadmap

![roadmap](../assets/images/roadmap-52-weeks.png)

## Phase 1: Low Level Design (Weeks 1 to 26)

Goal: write code whose structure makes change cheap. Model any domain into classes, interfaces, and tables. Solve machine coding rounds cleanly.

### Block A: Foundations (Weeks 1 to 4)

| Week | Topic | POC |
|---|---|---|
| [01](../phase-1-lld/week-01-typescript-for-design.md) | TypeScript as a design tool: type system, generics, discriminated unions, branded types, strict config | `ts-result-kit`: Result/Option, branded IDs, exhaustive matching, strict starter template |
| [02](../phase-1-lld/week-02-oop-and-uml.md) | OOP pillars, composition vs inheritance, UML class and sequence diagrams, object relationships | Library management domain model with UML and in-memory implementation |
| [03](../phase-1-lld/week-03-solid-part-1.md) | SRP, OCP, LSP with real refactors | Invoice engine: refactor a god class into SOLID parts |
| [04](../phase-1-lld/week-04-solid-part-2-and-principles.md) | ISP, DIP, dependency injection, IoC, coupling and cohesion, DRY, KISS, YAGNI, Law of Demeter | `tiny-di`: a DI container with lifetimes and decorators-free registration |

### Block B: Design Patterns (Weeks 5 to 11)

| Week | Topic | POC |
|---|---|---|
| [05](../phase-1-lld/week-05-creational-patterns.md) | Singleton, Factory Method, Abstract Factory, Builder, Prototype, Object Pool | `notify-kit`: multi channel notifications + message builder + connection pool |
| [06](../phase-1-lld/week-06-structural-patterns-1.md) | Adapter, Facade, Proxy, Decorator | `pay-bridge`: payment gateway adapters, checkout facade, caching proxy, retry/log decorators |
| [07](../phase-1-lld/week-07-structural-patterns-2.md) | Composite, Bridge, Flyweight | Virtual file system + renderer bridge + glyph flyweight memory benchmark |
| [08](../phase-1-lld/week-08-behavioral-patterns-1.md) | Strategy, Observer, Command, Template Method | Text editor core with undo/redo + pricing engine |
| [09](../phase-1-lld/week-09-behavioral-patterns-2.md) | State, Chain of Responsibility, Iterator, Mediator, Memento, Visitor | Vending machine + middleware pipeline + expression AST visitor |
| [10](../phase-1-lld/week-10-js-native-and-functional-patterns.md) | Module, mixins, HOFs, middleware, plugin systems, typed events, immutability | `plugin-cli`: a CLI with a hook based plugin system |
| [11](../phase-1-lld/week-11-refactoring-and-code-smells.md) | Code smells, refactoring catalog, legacy code, patterns review | Gilded Rose kata + refactor a module from your own past project |

### Block C: Code Architecture (Weeks 12 to 16)

| Week | Topic | POC |
|---|---|---|
| [12](../phase-1-lld/week-12-layered-clean-hexagonal.md) | Layered, clean, hexagonal, onion, vertical slices, enforcing boundaries | Tasks API in hexagonal style with swappable adapters + dependency rules in CI |
| [13](../phase-1-lld/week-13-ddd-tactical.md) | Entities, value objects, aggregates, repositories, domain events, bounded contexts | Ordering context: Order aggregate, Money value object, domain events |
| [14](../phase-1-lld/week-14-api-contracts-errors-validation.md) | Resource design, DTOs, validation, typed errors, problem details, idempotency, pagination, versioning | Production grade REST API with OpenAPI generated from zod |
| [15](../phase-1-lld/week-15-testing-as-design.md) | Test pyramid and trophy, doubles, TDD, property based testing, contract tests | TDD double entry ledger with property based invariants |
| [16](../phase-1-lld/week-16-database-modeling.md) | ER modeling, keys, constraints, normalization to BCNF, relationship patterns, migrations | Multi tenant SaaS schema (orgs, members, projects, tasks, comments, audit) |

### Block D: Runtime, Concurrency, Data Performance (Weeks 17 to 19)

| Week | Topic | POC |
|---|---|---|
| [17](../phase-1-lld/week-17-nodejs-runtime-internals.md) | Event loop, libuv, microtasks, streams, backpressure, worker threads, cluster | `stream-etl`: 2 GB CSV into Postgres with constant memory |
| [18](../phase-1-lld/week-18-concurrency-locking-transactions.md) | Races, async mutexes, isolation levels, optimistic vs pessimistic locking, deadlocks | `seat-lock`: zero double booking under 500 concurrent buyers |
| [19](../phase-1-lld/week-19-database-performance.md) | Index types, EXPLAIN ANALYZE, N+1, keyset pagination, partial and covering indexes, materialized views | `query-lab`: make 10 slow queries on 5M rows fast |

### Block E: Machine Coding (Weeks 20 to 26)

| Week | Topic | POC |
|---|---|---|
| [20](../phase-1-lld/week-20-lld-framework-parking-lot-elevator.md) | LLD interview framework, Parking Lot, Elevator | Both, fully tested |
| [21](../phase-1-lld/week-21-lld-games-and-splitwise.md) | Tic Tac Toe, Snake and Ladder, Chess, Splitwise | Splitwise with debt simplification + one game engine |
| [22](../phase-1-lld/week-22-lld-booking-systems.md) | BookMyShow, Hotel booking | Movie booking with seat holds, DB schema, concurrency |
| [23](../phase-1-lld/week-23-lld-infra-components.md) | LRU and LFU cache, rate limiter (4 algorithms), logger framework | All three as a small library |
| [24](../phase-1-lld/week-24-lld-marketplaces.md) | Food delivery, ride sharing | Food delivery core with order state machine and assignment strategy |
| [25](../phase-1-lld/week-25-lld-engines.md) | In-memory KV store with TTL, pub/sub broker, job scheduler | `mini-redis` + `mini-broker` + `mini-cron` |
| [26](../phase-1-lld/week-26-lld-capstone-issue-tracker.md) | Capstone: everything in Phase 1 | Mini Jira: workflows, RBAC, notifications, audit, plugins |

## Phase 2: High Level Design (Weeks 27 to 52)

Goal: design systems that serve millions of users, survive failures, and are cheap enough to run. Defend every box and arrow.

### Block F: HLD Foundations (Weeks 27 to 31)

| Week | Topic | POC |
|---|---|---|
| [27](../phase-2-hld/week-27-hld-fundamentals-and-estimation.md) | Requirements, SLIs and SLOs, latency vs throughput, availability math, back of the envelope | Capacity calculator CLI + baseline load test, find the knee of the curve |
| [28](../phase-2-hld/week-28-networking-and-api-protocols.md) | TCP, UDP, HTTP/1.1, 2, 3, TLS, DNS, CDN, REST vs gRPC vs GraphQL, WebSocket, SSE | Realtime transport lab: polling vs long polling vs SSE vs WebSocket |
| [29](../phase-2-hld/week-29-scaling-load-balancing-gateways.md) | Vertical vs horizontal, statelessness, L4 vs L7 LB, algorithms, reverse proxy, API gateway, autoscaling | Nginx in front of 3 app replicas, sessions in Redis, kill nodes live |
| [30](../phase-2-hld/week-30-caching.md) | Cache patterns, eviction, invalidation, stampede, hot keys, CDN and HTTP caching, Redis internals | Cache lab with stampede protection and hit ratio dashboards |
| [31](../phase-2-hld/week-31-storage-engines-and-database-selection.md) | B-tree vs LSM, WAL, SQL vs NoSQL families, ACID vs BASE, choosing a database | `tiny-lsm`: an LSM tree KV store in TS |

### Block G: Distributed Data (Weeks 32 to 37)

| Week | Topic | POC |
|---|---|---|
| [32](../phase-2-hld/week-32-replication.md) | Leader follower, multi leader, leaderless, lag, quorums, read your writes | Postgres primary + replica, lag measurement, consistency aware routing |
| [33](../phase-2-hld/week-33-partitioning-and-consistent-hashing.md) | Range vs hash partitioning, consistent hashing, vnodes, rebalancing, hotspots, global secondary indexes | Consistent hashing library + sharded KV router with rebalancing |
| [34](../phase-2-hld/week-34-consistency-cap-and-time.md) | Linearizability to eventual, CAP and PACELC, clocks, Lamport and vector clocks, CRDTs | Clock and CRDT simulator |
| [35](../phase-2-hld/week-35-consensus-and-coordination.md) | Raft, leader election, distributed locks, fencing tokens, etcd and ZooKeeper | `raft-lite`: leader election + log replication simulation |
| [36](../phase-2-hld/week-36-distributed-transactions-sagas-outbox.md) | 2PC, sagas, outbox, inbox, idempotency, CDC, exactly once myths | Order saga with outbox + Redpanda + failure injection |
| [37](../phase-2-hld/week-37-messaging-queues-and-streams.md) | Queues vs logs, delivery semantics, ordering, DLQ, backpressure, Kafka internals, BullMQ, Inngest | Job system with retries and DLQ + event stream with consumer groups |

### Block H: Architecture and Operations (Weeks 38 to 42)

| Week | Topic | POC |
|---|---|---|
| [38](../phase-2-hld/week-38-microservices-eda-cqrs-event-sourcing.md) | Monolith vs modular monolith vs microservices, boundaries, EDA, CQRS, event sourcing, strangler fig | Extract a service from a modular monolith, CQRS read model, event sourced aggregate |
| [39](../phase-2-hld/week-39-reliability-and-rate-limiting.md) | Timeouts, retries with jitter, circuit breakers, bulkheads, load shedding, distributed rate limiting | Resilience kit + Redis Lua sliding window rate limiter |
| [40](../phase-2-hld/week-40-observability-deployment-infra.md) | Logs, metrics, traces, OTel, RED/USE, SLOs and error budgets, CI/CD, canary, feature flags, containers, Kubernetes concepts | Instrument 3 services end to end with an SLO dashboard |
| [41](../phase-2-hld/week-41-security-auth-multitenancy.md) | AuthN vs AuthZ, sessions vs JWT, OAuth2/OIDC, RBAC/ABAC/ReBAC, secrets, encryption, tenant isolation, RLS | Multi tenant API with OIDC, RBAC, Postgres RLS, hashed API keys |
| [42](../phase-2-hld/week-42-search-geo-object-storage.md) | Inverted index, BM25, Elasticsearch/OpenSearch, typeahead, geohash, quadtree, H3, S3 design, presigned URLs | Search + nearby + upload service trio |

### Block I: Classic Case Studies (Weeks 43 to 47)

| Week | Topic | POC |
|---|---|---|
| [43](../phase-2-hld/week-43-case-url-shortener-and-id-generation.md) | URL shortener, Pastebin, unique ID generation | Full URL shortener with click analytics |
| [44](../phase-2-hld/week-44-case-chat-notifications-presence.md) | Chat (WhatsApp, Slack), notifications, presence | Multi gateway WebSocket chat with Redis routing and persistence |
| [45](../phase-2-hld/week-45-case-news-feed-and-typeahead.md) | News feed, Twitter timeline, Instagram, typeahead | Hybrid fanout feed service + typeahead |
| [46](../phase-2-hld/week-46-case-video-streaming-and-file-sync.md) | YouTube/Netflix, Dropbox/Google Drive | Resumable uploads + HLS transcoding worker + chunk dedupe |
| [47](../phase-2-hld/week-47-case-ride-hailing-and-payments.md) | Uber, proximity service, payment system, ledger | Nearby driver matching + idempotent payment ledger |

### Block J: AI Systems and Capstone (Weeks 48 to 52)

| Week | Topic | POC |
|---|---|---|
| [48](../phase-2-hld/week-48-ai-llm-fundamentals-and-gateway.md) | LLM internals for designers, tokens, latency, cost, serving, LLM gateway design | Your own LLM gateway: routing, fallback, streaming, caching, quotas, cost |
| [49](../phase-2-hld/week-49-ai-rag-and-vector-search.md) | Embeddings, chunking, vector indexes (HNSW, IVF), hybrid search, reranking, RAG evaluation | Production style RAG with hybrid search, rerank, and an eval harness |
| [50](../phase-2-hld/week-50-ai-agents-evals-guardrails.md) | Agents, tool use, MCP, memory, durable workflows, guardrails, prompt injection, evals, LLMOps | Tool using agent on durable workflows with guardrails and evals |
| [51](../phase-2-hld/week-51-ai-ml-systems-recsys-serving.md) | ML system design, feature stores, training vs serving, recsys funnel, model serving, A/B tests | Two stage recommender + feature store + online experiment harness |
| [52](../phase-2-hld/week-52-hld-capstone-and-mock-interviews.md) | Capstone: ReviewRay at scale + mock interviews + portfolio | Design doc + core implementation + 6 mocks |

## Milestones

| By end of week | You can |
|---|---|
| 4 | Read and write strict, well typed TS. Spot SOLID violations instantly. |
| 11 | Name, implement, and argue for or against all 23 GoF patterns. |
| 16 | Structure a backend with clean boundaries and design a normalized schema with real constraints. |
| 19 | Explain the Node event loop and Postgres locking and indexing at the level of internals. |
| 26 | Solve any common LLD round in 90 minutes. Have a capstone in your portfolio. |
| 31 | Estimate capacity and pick infrastructure components with justification. |
| 37 | Explain replication, sharding, consensus, sagas, and streaming from first principles. |
| 42 | Design for failure, observability, and security by default. |
| 47 | Drive a 45 minute HLD interview for 10+ classic problems. |
| 52 | Design and build AI systems (gateway, RAG, agents, recsys) and have an HLD capstone. |
