# Glossary

Short definitions for the vocabulary used across the program. Week numbers point to where each term is taught in depth.

| Term | Definition |
|---|---|
| ABAC | Attribute based access control: policies over attributes of user, resource, and environment (w41) |
| ABR | Adaptive bitrate streaming: player switches video quality per segment based on bandwidth (w46) |
| ACID | Atomicity, consistency, isolation, durability guarantees of transactions (w18) |
| Actor model | Concurrency model where actors own state and communicate only by messages (w20) |
| Adapter | Pattern converting one interface into another (w6) |
| ADR | Architecture decision record: short document capturing a decision and its context |
| Aggregate | DDD cluster of objects with one root, a consistency and transaction boundary (w13) |
| Anti corruption layer | Translation layer protecting your model from a foreign model (w13) |
| ANN | Approximate nearest neighbour search over vectors (w49) |
| Anycast | Same IP announced from many locations, routing users to the nearest (w28) |
| API gateway | Entry point handling auth, routing, rate limiting for APIs (w29) |
| At least once | Delivery guarantee where messages may be duplicated but not lost (w36) |
| At most once | Delivery guarantee where messages may be lost but not duplicated (w36) |
| Availability | Fraction of time a system serves requests successfully (w27) |
| Backpressure | Mechanism slowing producers when consumers fall behind (w17, w37) |
| Base62 | Encoding with 0-9, a-z, A-Z, used for short codes (w43) |
| BASE | Basically available, soft state, eventually consistent (w31) |
| BFF | Backend for frontend: API layer tailored to one client type (w29) |
| Bloom filter | Probabilistic set membership with false positives but no false negatives (w31) |
| BM25 | Standard lexical relevance ranking function in search (w42) |
| Bounded context | DDD boundary within which a model and language are consistent (w13) |
| Branded type | TS technique adding nominal identity to structural types (w1) |
| BRIN index | Block range index, tiny index for naturally ordered huge tables (w19) |
| B-tree | Balanced tree index structure used by most relational databases (w19, w31) |
| Builder | Pattern for step by step construction with final validation (w5) |
| Bulkhead | Isolating resources so one failure cannot exhaust everything (w39) |
| Burn rate | Speed at which an error budget is consumed (w40) |
| Cache aside | App reads cache, loads from DB on miss, populates cache (w30) |
| Cache stampede | Many requests missing the same expired key and hitting the DB at once (w30) |
| CAP theorem | Under a partition, choose consistency or availability (w34) |
| Cardinality | Number of distinct values; in metrics, number of label combinations (w40) |
| CDC | Change data capture: streaming database changes from the log (w36) |
| CDN | Content delivery network caching content at edges near users (w28) |
| Chain of responsibility | Pattern passing a request along handlers (w9) |
| Characterization test | Test capturing current behaviour before refactoring (w3) |
| Circuit breaker | Stops calls to a failing dependency, fails fast, probes recovery (w39) |
| Clean architecture | Concentric layers with dependencies pointing inward (w12) |
| Cold start | Delay starting new instances, or lack of data for new users/items (w29, w51) |
| Command | Pattern encapsulating a request as an object (w8) |
| Compaction | Merging LSM files to drop obsolete data (w31) |
| Composite | Pattern treating trees of objects uniformly (w7) |
| Composition root | Single place where the object graph is wired (w4) |
| Consensus | Agreement among nodes on values despite failures (w35) |
| Consistent hashing | Hashing nodes and keys to a ring for minimal key movement (w33) |
| Consumer group | Set of consumers sharing a topic's partitions (w37) |
| Consumer lag | How far a consumer is behind the head of a log (w37) |
| Continuous batching | LLM serving technique adding requests to running batches each step (w48) |
| Covering index | Index containing all columns a query needs, enabling index only scans (w19) |
| CQRS | Separate models for commands (writes) and queries (reads) (w38) |
| CRDT | Data type whose replicas merge automatically without conflicts (w34) |
| Cursor pagination | Pagination by a position marker instead of offsets (w14) |
| Dead letter queue | Queue for messages that failed processing repeatedly (w37) |
| Deadlock | Transactions waiting on each other's locks in a cycle (w18) |
| Decorator | Pattern adding behaviour while keeping the same interface (w6) |
| Denormalization | Duplicating data to speed reads (w16) |
| Dependency injection | Passing dependencies in rather than creating them inside (w4) |
| DIP | Dependency inversion principle: depend on abstractions owned by high level code (w4) |
| Discriminated union | TS union of object types distinguished by a literal field (w1) |
| Distributed lock | Lock coordinated across machines, really a lease (w35) |
| DNS | System mapping names to IP addresses (w28) |
| Domain event | Fact that happened in the domain, named in past tense (w13) |
| Double entry | Accounting method where each entry's debits equal credits (w15) |
| Dual write | Writing to two systems without atomicity, a source of inconsistency (w36) |
| Durability | Committed data survives crashes (w18) |
| Durable execution | Workflow engine persisting progress so steps resume after crashes (w36, w50) |
| Embedding | Vector representation of content capturing semantic similarity (w49) |
| Error budget | Allowed unreliability, 1 minus the SLO (w27, w40) |
| Event loop | Mechanism running callbacks on Node's single JS thread (w17) |
| Event sourcing | Storing events as the source of truth and deriving state (w38) |
| Eventual consistency | Replicas converge if no new updates occur (w34) |
| Exactly once | Effect happens once; achieved via at least once plus idempotency (w36) |
| Exclusion constraint | Postgres constraint forbidding overlapping values like ranges (w16) |
| Expand and contract | Zero downtime migration technique (w16) |
| Facade | Pattern offering a simple interface to a subsystem (w6) |
| Factory | Pattern deciding which concrete class to create (w5) |
| Failover | Promoting a replica when the primary fails (w32) |
| Fanout | Distributing one event to many recipients (w45) |
| Feature flag | Runtime toggle decoupling deploy from release (w40) |
| Feature store | System managing ML features for training and serving consistently (w51) |
| Fencing token | Monotonic number guarding resources against stale lock holders (w35) |
| Flyweight | Pattern sharing intrinsic state among many objects (w7) |
| Fractional indexing | Ordering with string keys between neighbours to avoid renumbering (w12) |
| Geohash | Encoding lat/lng into a string where shared prefixes indicate proximity (w42) |
| GIN index | Generalized inverted index for jsonb, arrays, and full text (w19) |
| GiST index | Generalized search tree for ranges, geometry, exclusion (w19) |
| Gossip protocol | Peers exchanging state randomly to spread information (w34) |
| Graceful degradation | Reduced functionality instead of total failure (w39) |
| Guardrails | Controls around LLM inputs, tools, and outputs (w50) |
| H3 | Uber's hexagonal hierarchical geospatial index (w42) |
| Head of line blocking | One delayed item blocking those behind it (w28) |
| Health check | Probe determining whether an instance should receive traffic (w29) |
| Hexagonal architecture | Ports and adapters around an application core (w12) |
| HLC | Hybrid logical clock combining physical time and logical counters (w34) |
| HNSW | Graph based ANN index with high recall and speed (w49) |
| Hot key / hot partition | Key or partition receiving disproportionate traffic (w30, w33) |
| HTTP/2 | HTTP with multiplexed streams over one TCP connection (w28) |
| HTTP/3 | HTTP over QUIC (UDP) avoiding TCP head of line blocking (w28) |
| Idempotency | Repeating an operation has the same effect as doing it once (w14) |
| Idempotency key | Client supplied key used to deduplicate retried requests (w14) |
| Inbox pattern | Table recording processed message ids for dedupe (w36) |
| Index only scan | Answering a query from the index without reading the table (w19) |
| Inverted index | Map from terms to documents containing them (w42) |
| ISP | Interface segregation principle: small client specific interfaces (w4) |
| ISR | In sync replicas in Kafka (w37) |
| Isolation level | Degree to which concurrent transactions see each other (w18) |
| Jitter | Randomness added to retries and TTLs to avoid synchronization (w39) |
| JWT | Signed self contained token carrying claims (w41) |
| Keyset pagination | Cursor pagination using indexed key comparisons (w19) |
| KV cache | Cached attention keys and values for generated tokens in LLMs (w48) |
| L4 / L7 load balancing | Transport level vs application level load balancing (w29) |
| Lamport clock | Logical counter preserving happens-before ordering (w34) |
| Law of Demeter | Talk only to immediate collaborators (w4) |
| Lease | Time limited grant of a resource or role (w35) |
| Leader election | Choosing a single coordinator among nodes (w35) |
| Linearizability | Strongest single object consistency: real time order, single copy illusion (w34) |
| Little's Law | Concurrency equals arrival rate times latency (w27) |
| LLM gateway | Central service for routing, limits, caching, observability of LLM calls (w48) |
| Load shedding | Rejecting excess work early to protect the system (w39) |
| Log compaction | Kafka retention keeping only the latest value per key (w37) |
| Long polling | Server holds a request open until data is available (w28) |
| LRU / LFU | Least recently / least frequently used eviction (w23) |
| LSM tree | Log structured merge tree storage engine optimized for writes (w31) |
| LSP | Liskov substitution principle: subtypes must honour the contract (w3) |
| Materialized view | Stored query result refreshed on demand (w19) |
| MCP | Model Context Protocol for connecting models to tools and data (w50) |
| Mediator | Pattern centralizing communication among objects (w9) |
| Memento | Pattern capturing and restoring object state (w9) |
| Merkle tree | Hash tree enabling efficient comparison of large datasets (w32) |
| Microservices | Independently deployable services owning their data (w38) |
| Modular monolith | Single deployable with enforced internal module boundaries (w38) |
| Multi leader replication | Multiple nodes accept writes and replicate to each other (w32) |
| Multi tenancy | Serving many customers from shared infrastructure (w41) |
| MVCC | Multi version concurrency control: readers see snapshots (w18) |
| N+1 queries | One query for a list plus one per item (w19) |
| Normalization | Organizing tables to remove redundancy and anomalies (w16) |
| OAuth 2.0 | Delegated authorization framework (w41) |
| Observability | Ability to understand internal state from outputs: metrics, logs, traces (w40) |
| Observer | Pattern notifying subscribers of changes (w8) |
| OCP | Open/closed principle: extend without modifying (w3) |
| OIDC | OpenID Connect: authentication layer on OAuth 2.0 (w41) |
| OLTP / OLAP | Transactional vs analytical workloads (w31) |
| Optimistic concurrency | Detect conflicts at write time using versions (w18) |
| OT | Operational transformation for collaborative editing (w34) |
| Outbox pattern | Writing events to a table in the same transaction as data (w36) |
| PACELC | If partition: A or C; else: latency or consistency (w34) |
| Partition (data) | Subset of data placed on a node, also called shard (w33) |
| Partition (network) | Nodes unable to communicate (w34) |
| Percentile (p99) | Value below which 99% of observations fall (w27) |
| Pessimistic locking | Locking data before modifying it (w18) |
| PKCE | Proof key for code exchange protecting OAuth code flows (w41) |
| Plugin architecture | Core with hooks that extensions register into (w10) |
| Port (hexagonal) | Interface owned by the application core (w12) |
| Presigned URL | Time limited signed URL for direct object storage access (w42) |
| Prompt caching | Reusing processed prompt prefixes to cut cost and latency (w48) |
| Prompt injection | Untrusted text manipulating an LLM's behaviour (w50) |
| Property based testing | Tests asserting invariants over generated inputs (w15) |
| Proxy | Pattern controlling access with the same interface (w6) |
| Pub/sub | Publishers send to topics, subscribers receive copies (w37) |
| Quadtree | Tree recursively splitting 2D space into quadrants (w42) |
| Quorum | Minimum number of nodes that must agree, often a majority (w32, w35) |
| Raft | Understandable consensus algorithm with leaders and logs (w35) |
| RAG | Retrieval augmented generation: grounding LLMs on retrieved data (w49) |
| Rate limiting | Restricting request rates per key (w23, w39) |
| RBAC | Role based access control (w41) |
| Read repair | Fixing stale replicas during reads (w32) |
| Read your writes | Guarantee a user sees their own updates (w32) |
| ReBAC | Relationship based access control (w41) |
| Reconciliation | Comparing records across systems to find discrepancies (w47) |
| RED method | Rate, errors, duration metrics for services (w40) |
| Replication lag | Delay between leader and follower state (w32) |
| Reranker | Model re-scoring retrieved candidates for relevance (w49) |
| Retry budget | Cap on retries as a fraction of traffic (w39) |
| Reverse proxy | Server forwarding client requests to backends (w29) |
| RLS | Row level security policies in Postgres (w41) |
| RRF | Reciprocal rank fusion for combining ranked lists (w49) |
| Saga | Sequence of local transactions with compensations (w36) |
| Scatter gather | Querying all shards and merging results (w33) |
| Semantic cache | Cache keyed by meaning similarity of queries (w48) |
| Serializable | Strongest isolation: equivalent to some serial order (w18) |
| Service discovery | Finding network locations of service instances (w29) |
| Service mesh | Infrastructure layer of sidecar proxies for service traffic (w38) |
| Sharding | Splitting data across nodes by key (w33) |
| Sidecar | Helper process deployed alongside a service (w38) |
| Single flight | Coalescing concurrent identical requests into one (w18, w30) |
| SKIP LOCKED | Postgres option skipping rows locked by others (w18, w25) |
| SLI / SLO / SLA | Indicator, objective, agreement for service levels (w27) |
| Snapshot isolation | Each transaction sees a consistent snapshot (w18) |
| Snowflake ID | 64 bit time ordered ID with worker and sequence bits (w43) |
| SOLID | Five OO design principles: SRP, OCP, LSP, ISP, DIP (w3, w4) |
| Split brain | Two nodes acting as leader simultaneously (w32) |
| SRP | Single responsibility principle: one reason (actor) to change (w3) |
| SSE | Server sent events: one way streaming over HTTP (w28) |
| SSTable | Sorted string table, immutable sorted file in LSM engines (w31) |
| State pattern | Behaviour changes with internal state objects (w9) |
| Stateless service | Any instance can serve any request (w29) |
| Sticky session | Routing a client consistently to one server (w29) |
| Strangler fig | Incremental replacement of a legacy system (w38) |
| Strategy | Pattern encapsulating interchangeable algorithms (w8) |
| Tail latency | High percentile latency, dominated by outliers (w27) |
| Template method | Pattern with algorithm skeleton and overridable steps (w8) |
| Thundering herd | Many clients acting simultaneously after an event (w30) |
| Token bucket | Rate limiting allowing bursts up to bucket capacity (w23) |
| Tombstone | Marker recording a deletion in append only stores (w31) |
| TPOT / ITL | Time per output token / inter token latency in LLMs (w48) |
| Trace / span | Request path across services / one timed operation in it (w40) |
| Transactional outbox | See outbox pattern (w36) |
| Trie | Prefix tree used for autocomplete (w45) |
| TTFT | Time to first token for LLM responses (w48) |
| Two phase commit | Prepare then commit protocol across participants (w36) |
| Two tower model | Separate user and item encoders producing comparable embeddings (w51) |
| USE method | Utilization, saturation, errors metrics for resources (w40) |
| UUIDv7 | Time ordered UUID version (w16, w43) |
| Value object | Immutable object defined by its values (w13) |
| Vector clock | Per node counters detecting causality and concurrency (w34) |
| Vertical slice | Organizing code by feature end to end (w12) |
| Virtual node | Multiple ring positions per physical node in consistent hashing (w33) |
| Visibility timeout | Period a received message is hidden from other consumers (w37) |
| Visitor | Pattern adding operations over a structure (w9) |
| WAL | Write ahead log for durability and replication (w31) |
| WebSocket | Full duplex persistent connection over TCP (w28) |
| Write amplification | Physical writes per logical write (w19, w31) |
| Write skew | Anomaly where concurrent transactions violate a multi row invariant (w18) |
| Zanzibar | Google's global authorization system based on relation tuples (w41) |
| Zero downtime deploy | Release without user visible interruption (w29, w40) |
