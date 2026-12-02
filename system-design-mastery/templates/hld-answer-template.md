# HLD Interview Answer Template (45 to 60 minutes)

## 0. Time plan (45 min round)

| Minutes | Step |
|---|---|
| 0 to 5 | Requirements and scope |
| 5 to 10 | Estimates (only those that change the design) |
| 10 to 15 | API and core entities |
| 15 to 25 | High level architecture, happy path |
| 25 to 40 | Deep dives (2 or 3), the interviewer usually picks |
| 40 to 45 | Bottlenecks, failure modes, evolution, wrap up |

## 1. Requirements

```
Functional (3 to 5, the core only):
  1.
  2.
  3.
Out of scope:
Non functional:
  - Scale: DAU, read:write ratio, data size
  - Latency: p99 targets for the key path
  - Availability vs consistency: which matters more for which data?
  - Durability: can we ever lose data?
  - Other: multi region, compliance, cost
```

## 2. Estimates

Only compute what drives decisions. Typical set:

```
QPS (avg)   = DAU x actions/user/day / 86,400  (~10^5 seconds per day)
QPS (peak)  = avg x 2 to 5
Storage     = items/day x bytes/item x 365 x years x replication factor
Bandwidth   = QPS x bytes per request
Cache       = 20% of daily read volume (80/20 rule) x item size
Servers     = peak QPS / per server QPS (assume 1k to 10k for simple stateless services)
```

Then say the conclusion: "This is read heavy at 100:1, 50k peak reads/s, so caching and read replicas are the core of the design."

## 3. API and entities

```http
POST /v1/posts            -> 201 { id }
GET  /v1/feed?cursor=...  -> 200 { items, nextCursor }
```

List entities with key fields and which store owns them.

## 4. High level design

Draw: clients, edge (DNS, CDN), load balancer, gateway, services, caches, databases, queues, workers, object storage. Walk through the write path and the read path with numbered arrows.

## 5. Deep dives (pick what the problem is really about)

| Problem type | Usual deep dives |
|---|---|
| Read heavy (feed, URL shortener) | Caching strategy, fanout, hot keys, CDN |
| Write heavy (metrics, logs, chat) | Partitioning, LSM stores, batching, queues |
| Realtime (chat, ride hailing, docs) | Connection management, routing, presence, ordering |
| Money (payments, booking) | Idempotency, consistency, ledgers, double booking, reconciliation |
| Search (typeahead, product search) | Inverted index, ranking, index freshness |
| Media (video, photos) | Upload pipeline, transcoding, storage tiers, CDN |
| AI (RAG, agents, LLM platform) | Retrieval quality, latency budget, cost, evals, guardrails |

For each deep dive: state the problem, give 2 to 3 options, pick one, name the cost.

## 6. Bottlenecks and failure modes

- Single points of failure? Add redundancy.
- Hot partitions? Better keys, salting, caching.
- Thundering herds? Request coalescing, jitter.
- Downstream outages? Timeouts, circuit breakers, queues, graceful degradation.
- Data loss? Replication factor, WAL, backups, multi region.

## 7. Wrap up

Summarize in 3 sentences. Mention what you would do with more time (monitoring, multi region, cost optimization).

## Scoring rubric (self review)

| Criterion | 1 | 3 | 5 |
|---|---|---|---|
| Scoping | Designed everything | Some scoping | Crisp core, explicit non goals |
| Estimation | None or wrong orders of magnitude | Numbers, not used | Numbers drive choices |
| Architecture | Boxes without reasons | Reasonable | Every box justified, flows numbered |
| Data | Vague | DB named | Schema, keys, partitioning, access patterns |
| Depth | Surface level | One good deep dive | Multiple deep dives with trade-offs |
| Failures | Ignored | Mentioned | Failure modes and mitigations designed in |
| Communication | Monologue | OK | Drives, checks in, adapts to hints |
