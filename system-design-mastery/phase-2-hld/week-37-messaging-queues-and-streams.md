# Week 37: Messaging, Queues, and Event Streams

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

Asynchronous messaging is how large systems decouple, absorb spikes, and do slow work without making users wait. Queues power background jobs (emails, video processing, webhooks, AI calls); logs like Kafka power event driven architectures, analytics, and data pipelines. Interviews ask: which one, what ordering, what delivery guarantees, how do you handle poison messages and backpressure?

## Learning outcomes

- Distinguish message queues, pub/sub, and distributed logs, and pick one for a use case.
- Explain Kafka internals: topics, partitions, offsets, replication (ISR), consumer groups, rebalancing, retention, compaction.
- Design for ordering, delivery semantics, retries, DLQs, poison messages, and backpressure.
- Use BullMQ (Redis) and compare with Inngest (durable functions), SQS, RabbitMQ.
- Size partitions and consumers for a throughput target.

## Concepts

### 1. Why async

```mermaid
flowchart LR
  subgraph Sync
    A1[API] --> B1[Email svc] --> C1[PDF svc] --> D1[Analytics]
  end
  subgraph Async
    A2[API] --> Q[(Queue / log)]
    Q --> B2[Email worker]
    Q --> C2[PDF worker]
    Q --> D2[Analytics consumer]
  end
```

Benefits: lower user facing latency, load leveling (queue absorbs spikes; workers drain at their pace), failure isolation (email provider down does not fail checkout), independent scaling, fanout to many consumers.
Costs: eventual consistency, harder debugging, duplicate handling, operational overhead, and new failure modes (backlogs).

### 2. Three models

| Model | Semantics | Examples | Use for |
|---|---|---|---|
| Work queue | Each message processed by one worker, deleted on ack | SQS, RabbitMQ queues, BullMQ, pg-boss | Jobs, tasks |
| Pub/sub (fanout) | Each subscriber gets a copy | SNS, Redis Pub/Sub (no persistence), RabbitMQ fanout exchanges, Google Pub/Sub | Notifications to multiple services |
| Distributed log | Append only, retained, consumers track offsets, replayable | Kafka, Redpanda, Kinesis, Pulsar, Redis Streams | Event streaming, event sourcing, CDC, analytics |

### 3. Kafka internals (works the same in Redpanda)

![Kafka partitions](../assets/images/kafka-partitions.png)

- **Topic** split into **partitions**; each partition is an ordered, append only log on disk; messages have **offsets**.
- **Ordering** is guaranteed only within a partition. Producers choose the partition by key hash, so all events for one key (order id, user id) are ordered.
- **Replication:** each partition has a leader and followers; the **ISR** (in-sync replicas) set. With `acks=all` and `min.insync.replicas=2` (replication factor 3), an acknowledged write survives one broker loss.
- **Consumer groups:** partitions are divided among consumers in a group; max parallelism = number of partitions. Each group has its own committed offsets, so many independent consumers read the same topic.
- **Rebalancing:** when consumers join or leave, partitions move (cooperative sticky assignment reduces pauses). Long processing without polling can trigger rebalances (`max.poll.interval.ms`).
- **Retention:** by time or size; or **log compaction** (keep only the latest value per key: great for "current state" topics and CDC).
- **Why fast:** sequential disk I/O, OS page cache, zero copy transfer (sendfile), batching, compression.
- **Idempotent producer** (dedupes producer retries) and **transactions** (atomic writes across partitions + consumer offsets, for read-process-write within Kafka).
- Metadata: ZooKeeper historically, now **KRaft** (Raft inside Kafka).

### 4. Ordering strategies

- Need global order? Single partition (throughput ceiling). Usually you need **per entity order**: key by entity id.
- Retries can break ordering: a failed message retried later lands after newer ones. Options: block the partition (stop and retry in place), per key retry queues, or design handlers to be order tolerant (version checks: ignore older versions).

### 5. Failure handling

- **Retries** with exponential backoff and jitter; distinguish transient (timeouts, 503) from permanent (validation) errors.
- **Dead letter queue (DLQ):** after N attempts, park the message with error metadata; alert; provide a redrive tool.
- **Poison message:** one message that always crashes the consumer and blocks a partition. Always catch, count attempts, and DLQ.
- **Visibility timeout** (SQS) / **lock duration** (BullMQ): a message is invisible to others while one worker processes it; if the worker dies, it reappears. Set it longer than max processing time or extend it with heartbeats.
- **Backpressure:** bounded queues; when consumers fall behind, either scale consumers, shed load at producers (429), or degrade (sample analytics). Monitor **consumer lag** (messages or seconds behind) as the key metric.

### 6. Choosing a technology

| Need | Pick |
|---|---|
| Background jobs in a TS app with retries, delays, cron, priorities, rate limits | BullMQ (Redis) or Inngest/Trigger.dev (managed durable functions) or pg-boss (Postgres only) |
| Multi step workflows with sleeps, waits for events, human approval | Inngest, Temporal, Step Functions (durable execution) |
| Event streaming, replay, many consumer groups, high throughput, CDC | Kafka / Redpanda / Kinesis |
| Complex routing (topic exchanges, headers), per message ack, RPC style | RabbitMQ |
| Fully managed simple queue at any scale | SQS (+ SNS for fanout) |
| Lightweight streams inside Redis | Redis Streams |

BullMQ vs Inngest (your stack question): BullMQ gives you full control and runs on your Redis (you operate workers, retries, cron); Inngest runs durable step functions triggered by events with built in retries per step, sleeps, concurrency, throttling, and observability, with less infra to operate but a vendor dependency and per step pricing. For a solo builder shipping product, Inngest saves time; for high throughput, latency sensitive, or cost sensitive pipelines, BullMQ or Kafka.

### 7. Sizing example

Target: 50k events/s, each consumer handles 2k events/s.
- Consumers needed: 25. Partitions: at least 25, choose about 2x for growth = 48 or 64.
- Throughput per partition: 50k / 48 is about 1k events/s, fine.
- Storage: 50k/s x 1 KB x 86,400 s x 7 days retention x RF 3 is about 90 TB. Retention and compression matter.
- Too many partitions: more open files, longer leader elections, more memory; keep it reasonable.

### 8. Event design

```json
{
  "id": "evt_01JA...",
  "type": "order.created",
  "version": 2,
  "source": "orders-service",
  "occurred_at": "2026-12-02T10:15:00Z",
  "trace_id": "4bf92f35...",
  "subject": "ord_01JA...",
  "data": { "customer_id": "...", "total_minor": 125000, "currency": "INR" }
}
```

- Events are facts in past tense; include an id (dedupe), version (schema evolution), timestamps, trace id (week 40).
- **Event notification** (thin: "order 42 changed, fetch it") vs **event carried state transfer** (fat: full data). Fat events reduce coupling at read time but leak schemas.
- Schema registry (Avro/Protobuf/JSON Schema) with compatibility rules for long lived topics. CloudEvents is a standard envelope.

## Drills

1. For each, pick queue vs log vs pub/sub and justify: password reset emails, clickstream analytics, order events consumed by 6 teams, video transcoding jobs, cache invalidation across 50 app servers, webhook delivery to customers.
2. Size a Kafka topic for 200k events/s with 1 KB events and 3 days retention.
3. Design the retry policy (attempts, backoff, DLQ) for webhook delivery to customer endpoints.

## POC: Job System + Event Stream

### Part A: Job system with BullMQ

- Queues: `emails` (priority), `webhooks` (rate limited per customer endpoint, 10/s), `reports` (CPU heavy, concurrency 2), `cron` (repeatable jobs).
- Retries with exponential backoff and jitter; DLQ queue with a redrive CLI; job idempotency by `jobId`.
- Bull Board (or your own) dashboard; metrics: waiting, active, failed, completed, processing time percentiles, lag.
- Load: enqueue 100k jobs; kill workers mid run; verify every job is processed or in the DLQ, none lost; duplicates handled by idempotent handlers.
- Build the same webhook delivery flow on Inngest (local dev server) and compare: code size, retries, observability, local dev experience.

### Part B: Event stream with Redpanda

- Topic `page_views` with 12 partitions; a producer emitting 20k events/s (keyed by user id).
- Consumer group A: realtime counts per page per minute (in memory windows, flush to Postgres).
- Consumer group B: sessionizer (group events by user with 30 min inactivity windows).
- Consumer group C: archives raw events to MinIO as hourly newline-delimited JSON files.
- Experiments: scale group A from 1 to 12 consumers and chart throughput; add a 13th consumer (idle, explain why); kill consumers and observe rebalances and lag; replay from offset 0 into a new group.
- Compacted topic `user_profiles` (key = user id) and show that only the latest value per key survives compaction.

### Database design

```sql
CREATE TABLE page_view_counts (
  page        text NOT NULL,
  minute      timestamptz NOT NULL,
  views       bigint NOT NULL,
  PRIMARY KEY (page, minute)
);
-- consumers upsert: idempotent if each minute window is flushed with absolute values from a deterministic source,
-- otherwise use (page, minute, partition) rows and sum at read time

CREATE TABLE webhook_endpoints (
  id            uuid PRIMARY KEY,
  tenant_id     uuid NOT NULL,
  url           text NOT NULL,
  secret_hash   text NOT NULL,
  rate_per_sec  int NOT NULL DEFAULT 10,
  disabled_at   timestamptz                       -- auto disable after repeated failures
);
CREATE TABLE webhook_attempts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  endpoint_id   uuid NOT NULL REFERENCES webhook_endpoints(id),
  event_id      text NOT NULL,
  attempt       int NOT NULL,
  status_code   int,
  duration_ms   int,
  error         text,
  at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (endpoint_id, event_id, attempt)
);
```

### Acceptance criteria

- [ ] 100k jobs with random worker kills: completed + DLQ = 100k exactly.
- [ ] Per endpoint webhook rate limit respected (measure with a receiver logging timestamps).
- [ ] Throughput vs consumers chart, flat after 12 consumers.
- [ ] Replay into a new consumer group rebuilds the same counts.
- [ ] Inngest vs BullMQ comparison table in README.

### Stretch goals

- Schema registry with Protobuf for `page_views` and a breaking change rejected by compatibility rules.
- Exactly once within Redpanda using transactions for a read-process-write pipeline.

## Interview questions

1. Queue vs log: when do you use Kafka vs SQS/RabbitMQ?
2. How does Kafka guarantee ordering? What breaks it?
3. How do consumer groups scale? Why can't you have more active consumers than partitions?
4. What happens when a consumer is slower than the producer?
5. How do you handle poison messages?
6. Design a webhook delivery system for a SaaS with 10k customers.

## Common mistakes

- Global ordering requirements that are actually per entity.
- No DLQ, so one bad message blocks everything.
- Unbounded retries that hammer a dead dependency.
- Using Redis Pub/Sub for important messages (no persistence: subscribers offline lose messages).

## Rabbit hole

**Core**
- Kafka documentation, Design: https://kafka.apache.org/documentation/#design
- Jay Kreps, The Log: What every software engineer should know about real-time data's unifying abstraction: https://engineering.linkedin.com/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying
- BullMQ docs: https://docs.bullmq.io

**Go deeper**
- Kafka paper (paper): https://notes.stephenholiday.com/Kafka.pdf
- Redpanda docs: https://docs.redpanda.com
- KafkaJS (Node client): https://kafka.js.org
- RabbitMQ tutorials: https://www.rabbitmq.com/tutorials
- AWS SQS developer guide (visibility timeout, DLQ): https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html
- Enterprise Integration Patterns (the classic catalog): https://www.enterpriseintegrationpatterns.com
- CloudEvents spec: https://cloudevents.io
- Inngest docs: https://www.inngest.com/docs
- Kafka: The Definitive Guide (book)

**Watch**
- Tim Berglund, Apache Kafka fundamentals (Confluent developer courses): https://developer.confluent.io/courses/

## Done checklist

- [ ] Queue vs log decisions and sizing drills
- [ ] BullMQ job system + Inngest comparison
- [ ] Redpanda stream with 3 consumer groups and replay
- [ ] Journal entry written
