# Week 27: HLD Fundamentals, Requirements, and Back of the Envelope Estimation

> Phase 2: High Level Design | Block F: Foundations | 12 to 15 hours

## Why this week matters

HLD is about making the right trade-offs under constraints: scale, latency, availability, consistency, cost, and team. Before any boxes and arrows, you need two skills: turning a vague prompt into precise requirements, and estimating numbers that decide the design. A design for 1,000 users and one for 100 million users are different systems. This week also sets your HLD interview framework.

![Typical scalable architecture](../assets/images/web-architecture-overview.png)

## Learning outcomes

- Separate functional and non functional requirements; turn adjectives ("fast", "reliable") into numbers.
- Define SLIs, SLOs, SLAs, and error budgets; compute availability across serial and parallel components.
- Explain latency vs throughput, percentiles, Little's Law, and the knee of the latency curve.
- Do back of the envelope estimates for QPS, storage, bandwidth, memory, and server count in under 5 minutes.
- Know the numbers every engineer should know.

## Concepts

### 1. Requirements

**Functional:** what the system does (users can post, follow, see a feed).
**Non functional (quality attributes):** how well it does it.

| Attribute | Question to ask | Example target |
|---|---|---|
| Scale | DAU? Peak vs average? Growth? | 50M DAU, peak 3x |
| Latency | Which path is user facing? Percentile? | Feed p99 < 300 ms |
| Availability | What is the cost of downtime? | 99.95% |
| Consistency | Is stale data acceptable? Where exactly? | Likes eventual, payments strong |
| Durability | Can we lose data? Ever? | Posts never lost after ack |
| Read/write ratio | Read heavy or write heavy? | 100:1 |
| Data size | Per item, total, retention? | 1 KB post, 5 years |
| Geography | Single region, multi region, data residency? | India + SEA, data stays in region |
| Security / compliance | PII, payments, regulations? | PCI scope minimized |
| Cost | Budget constraints? | Infra < 10% of revenue |

### 2. SLI, SLO, SLA, error budget

- **SLI** (indicator): a measured value, for example "fraction of requests served under 300 ms with 2xx/3xx".
- **SLO** (objective): target for an SLI over a window, for example "99.9% over 30 days".
- **SLA** (agreement): a contract with consequences (credits) if breached; always looser than the SLO.
- **Error budget** = 1 - SLO. At 99.9% monthly: about 43 minutes of "bad" per month. Spend it on deploys and experiments; when it is exhausted, freeze features and fix reliability.

### 3. Availability math

| Availability | Downtime per year | Per month | Per week |
|---|---|---|---|
| 99% | 3.65 days | 7.3 h | 1.68 h |
| 99.9% | 8.77 h | 43.8 min | 10.1 min |
| 99.95% | 4.38 h | 21.9 min | 5 min |
| 99.99% | 52.6 min | 4.38 min | 1 min |
| 99.999% | 5.26 min | 26 s | 6 s |

- **Serial** components (request needs A and B): A x B. Three 99.9% services in a chain: 0.999^3 = 99.7%.
- **Parallel** redundant components (either works): 1 - (1 - A)(1 - B). Two 99% replicas: 1 - 0.01^2 = 99.99%.

Lesson: every synchronous dependency lowers availability; redundancy raises it; async decoupling (queues) removes dependencies from the critical path.

### 4. Latency vs throughput

- **Latency:** time for one request. **Throughput:** requests per second completed.
- Use **percentiles** (p50, p95, p99, p99.9), never averages. With fan out (one page calls 100 services), the page's latency is dominated by the slowest call: if each call has a 1% chance of being slow, a 100 call page is slow 63% of the time (1 - 0.99^100). This is "the tail at scale".
- **Little's Law:** L = lambda x W. Concurrency in the system = arrival rate x time in system. 1,000 req/s at 200 ms average means 200 requests in flight. If each needs a DB connection, you need about 200 connections (or a faster query).
- **Queueing:** as utilization approaches 100%, latency explodes (for an M/M/1 queue, wait time scales with rho / (1 - rho)). Run services at 50 to 70% utilization at peak, not 95%.

```mermaid
xychart-beta
  title "Latency vs load: the knee"
  x-axis "utilization %" [10, 30, 50, 60, 70, 80, 90, 95]
  y-axis "p99 latency (ms)" 0 --> 1000
  line [20, 25, 35, 45, 70, 120, 300, 900]
```

### 5. Numbers every engineer should know

![Latency numbers](../assets/images/latency-numbers.png)

| Operation | Approx |
|---|---|
| L1 cache reference | 1 ns |
| Main memory reference | 100 ns |
| Read 1 MB sequentially from memory | 0.25 ms |
| SSD random read (4 KB) | 0.1 to 0.15 ms |
| Read 1 MB sequentially from SSD | 1 ms |
| Round trip within a data center | 0.5 ms |
| Redis GET over network (same DC) | 0.2 to 1 ms |
| Simple indexed Postgres query | 1 to 5 ms |
| Round trip Mumbai to Singapore | 60 to 70 ms |
| Round trip Mumbai to US East | 200 to 250 ms |
| TLS handshake (new connection) | 1 to 2 extra RTTs |
| LLM API first token | 300 ms to 2 s |

Throughput rules of thumb (per instance, order of magnitude):

| Component | Rough capacity |
|---|---|
| Node/Bun API server, simple JSON | 5k to 20k req/s per core-ish instance |
| Postgres simple indexed reads (good hardware) | 10k to 50k+ queries/s |
| Postgres writes | 5k to 20k/s (depends on indexes, fsync, batching) |
| Redis | 100k+ ops/s single instance |
| Kafka broker | 100s of MB/s |
| A 1 Gbps link | about 125 MB/s |

These are planning numbers, not promises. Your week 27 POC produces your own.

### 6. Back of the envelope method

Constants:
- 1 day = 86,400 s, roughly **10^5 s** for estimates.
- 1 million requests/day is roughly **12 req/s**.
- 1 billion/day is roughly **12k req/s**.
- Powers: KB 10^3, MB 10^6, GB 10^9, TB 10^12, PB 10^15.

Worked example: a Twitter-like service.

```
DAU                         = 200M
Tweets per user per day     = 2      -> 400M tweets/day
Write QPS avg               = 400M / 10^5 = 4,000/s; peak x3 = 12,000/s
Timeline reads per user/day = 50     -> 10B/day -> 100k/s avg, 300k/s peak
Tweet size                  = 300 B text + 200 B metadata = 500 B
Text storage/day            = 400M x 500 B = 200 GB/day -> 73 TB/year (x3 replication = 220 TB)
Media: 10% tweets with 1 MB -> 40M x 1 MB = 40 TB/day (object storage + CDN, not the DB)
Read bandwidth (text)       = 300k/s x 20 tweets x 500 B = 3 GB/s at peak -> caching + CDN mandatory
Cache: hot timelines for 20% of DAU x 800 tweet ids x 8 B = 40M x 6.4 KB = 256 GB -> a Redis cluster
```

Conclusions you state out loud: read heavy (25:1), timelines must be precomputed and cached, media goes to object storage and CDN, text storage needs sharding within a year or two.

### 7. The HLD answer framework

Use `templates/hld-answer-template.md`. Summary: requirements (5 min) -> estimates (5) -> API and entities (5) -> high level design (10) -> deep dives (15) -> bottlenecks and wrap up (5).

### 8. Building blocks map (what Phase 2 covers)

```mermaid
mindmap
  root((System design))
    Edge
      DNS
      CDN
      Load balancers
      API gateway
    Compute
      Stateless services
      Workers
      Serverless
    Data
      SQL
      NoSQL
      Cache
      Search
      Object storage
      Vector DB
    Async
      Queues
      Streams
      Schedulers
    Distributed
      Replication
      Sharding
      Consensus
      Transactions
    Operations
      Observability
      Deployment
      Security
    AI
      LLM gateway
      RAG
      Agents
      Recsys
```

## Drills

1. Do 10 estimates, 5 minutes each: WhatsApp messages/day storage, YouTube daily upload storage, Uber location updates/s, Instagram photo storage/year, URL shortener for 100M new URLs/month, Google search QPS, Zomato orders peak/s on a festival night, Gmail storage, a ChatGPT-like service tokens/s, Spotify streaming bandwidth.
2. Compute the availability of: LB (99.99) -> API (99.95, 3 replicas) -> DB primary (99.95) with failover replica.
3. Using Little's Law: API at 3,000 req/s, average DB time 15 ms, how many DB connections are busy on average? At p99 of 200 ms?

## POC: Capacity Calculator + Baseline Load Test

### Part A: `capcalc` CLI

- Input YAML: DAU, actions per user, read/write ratio, item sizes, retention, replication factor, peak factor, cache hot set %, per instance capacities.
- Output: QPS (avg, peak), storage per day/year/total, bandwidth, cache memory, number of app instances, DB shards needed (given per shard write capacity), monthly cost estimate (configurable unit prices).
- Ship 5 presets: twitter, whatsapp, url-shortener, youtube, uber.

### Part B: Find the knee of your own stack

- Hono on Bun, 3 endpoints: `/static` (returns JSON constant), `/db` (one indexed Postgres read), `/cpu` (hash a string 10k times).
- k6 ramping arrival rate from 100 to 20,000 req/s.
- Plot throughput vs p50/p99 latency for each endpoint; mark where p99 crosses 100 ms and where errors start.
- Repeat with 1, 2, and 4 instances behind a simple round robin (preview of week 29).
- Measure Postgres connection pool saturation using Little's Law predictions vs observed.

### Deliverables

- `capcalc` with presets and tests.
- README chart and table: max sustainable QPS per endpoint at p99 < 100 ms, per instance count.
- A one paragraph conclusion: what was the bottleneck at each step (CPU, event loop, DB connections, DB CPU)?

### Acceptance criteria

- [ ] `capcalc presets/twitter.yaml` reproduces the worked example above within 10%.
- [ ] Knee identified for all 3 endpoints with charts.
- [ ] Little's Law prediction for pool usage within 30% of observed.

## Interview questions

1. How do you clarify requirements for "design Instagram"?
2. What is the difference between SLI, SLO, and SLA? What is an error budget used for?
3. Why do we use p99 instead of average latency?
4. Estimate the storage needed for WhatsApp messages per year.
5. Explain Little's Law and how you would use it to size a connection pool.
6. Why should a service not run at 95% CPU at peak?

## Common mistakes

- Designing before asking scale questions.
- Precise arithmetic with wrong orders of magnitude (be roughly right, fast).
- Ignoring peak vs average.
- Estimating things that do not change the design.

## Rabbit hole

**Core**
- The System Design Primer: https://github.com/donnemartin/system-design-primer
- Latency numbers every programmer should know (interactive by year): https://colin-scott.github.io/personal_website/research/interactive_latency.html
- Google SRE book, Service Level Objectives: https://sre.google/sre-book/service-level-objectives/

**Go deeper**
- The Tail at Scale, Dean and Barroso (paper): https://research.google/pubs/the-tail-at-scale/
- Hello Interview, system design in a hurry: https://www.hellointerview.com/learn/system-design/in-a-hurry/introduction
- ByteByteGo blog: https://blog.bytebytego.com
- Little's Law: https://en.wikipedia.org/wiki/Little%27s_law
- k6 docs: https://grafana.com/docs/k6/latest/
- System Design Interview Vol 1, Alex Xu, chapters 1 to 3 (book)
- Understanding Distributed Systems, Roberto Vitillo (book): https://understandingdistributed.systems

**Watch**
- Jeff Dean, Building Software Systems at Google and Lessons Learned (Stanford talk) (video): https://www.youtube.com/watch?v=modXC5IWTJI

## Done checklist

- [ ] 10 estimates done and checked
- [ ] `capcalc` with presets
- [ ] Knee of the curve charts for 3 endpoints and 3 instance counts
- [ ] Journal entry written
