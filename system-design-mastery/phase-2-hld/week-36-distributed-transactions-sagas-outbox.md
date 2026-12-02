# Week 36: Distributed Transactions, Sagas, Outbox, and Idempotency

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

The moment a business operation spans two systems (your DB and Stripe, the orders service and the inventory service, Postgres and Kafka), ACID transactions no longer cover you. The "dual write problem" causes lost events, double charges, and inconsistent states in almost every startup. This week gives you the standard toolbox: 2PC (and why it is rarely used), sagas, the transactional outbox and inbox, CDC, and idempotent consumers.

## Learning outcomes

- Explain the dual write problem and why "write DB then publish to Kafka" is broken.
- Explain 2PC, its blocking problem, and where it is still used.
- Design sagas (choreography vs orchestration) with compensating actions and failure handling.
- Implement the transactional outbox (polling and CDC) and inbox (idempotent consumer) patterns.
- Explain why exactly once delivery is a myth, and how "effectively once" processing is achieved.

## Concepts

### 1. The dual write problem

```ts
// BROKEN
await db.insert(orders).values(order);        // 1. commit to Postgres
await kafka.send('order.created', order);      // 2. crash here -> event lost forever
// or reversed: event published, DB insert fails -> phantom order downstream
```

There is no atomic commit across two independent systems without a protocol. Every "save and notify" in a distributed system must be designed.

### 2. Two phase commit (2PC)

![Two phase commit](../assets/images/two-phase-commit.png)

- Phase 1 (prepare): the coordinator asks each participant to prepare; participants persist the change and lock resources, then vote yes or no.
- Phase 2 (commit/abort): if all voted yes, commit; else abort.
- Problem: if the coordinator crashes after participants voted yes, they are **blocked** holding locks until it recovers. Also: latency (multiple round trips), throughput (locks held), and many systems (SaaS APIs, Kafka, Redis) do not support XA.
- Where it lives: inside distributed databases (Spanner, CockroachDB use 2PC over consensus groups so the coordinator is itself replicated), XA transactions in legacy enterprise stacks, Postgres `PREPARE TRANSACTION`.

### 3. Sagas

A saga is a sequence of **local transactions**, each in one service, where each step publishes an event or command triggering the next. If a step fails, **compensating transactions** undo the previous steps semantically (refund, release stock, cancel shipment).

![Saga with outbox](../assets/images/saga-outbox.png)

| | Choreography | Orchestration |
|---|---|---|
| Control | Each service reacts to events | A central orchestrator sends commands and tracks state |
| Coupling | Services know event types | Orchestrator knows all steps |
| Visibility | Flow is implicit, spread out | Flow explicit in one place |
| Good for | 2 to 4 steps, simple flows | Complex flows, timeouts, human steps |
| Tools | Kafka/Redpanda + consumers | Temporal, Inngest, AWS Step Functions, custom state machine |

Orchestrated order saga as a state machine:

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> PAYMENT_AUTHORIZED: AuthorizePayment ok
  PENDING --> FAILED: payment declined
  PAYMENT_AUTHORIZED --> STOCK_RESERVED: ReserveStock ok
  PAYMENT_AUTHORIZED --> COMPENSATING: stock unavailable
  STOCK_RESERVED --> SHIPMENT_CREATED: CreateShipment ok
  STOCK_RESERVED --> COMPENSATING: shipping failed
  SHIPMENT_CREATED --> COMPLETED: CapturePayment ok
  COMPENSATING --> FAILED: ReleaseStock + VoidPayment done
  COMPLETED --> [*]
  FAILED --> [*]
```

Saga design rules:
- Compensations must be **idempotent** and **retryable**; they must eventually succeed (retry forever with alerts).
- Order steps to minimize compensation: do reversible or cheap things first, irreversible things (send email, capture money) last. "Authorize then capture" exists for exactly this reason.
- Sagas give **ACD without I**: other transactions can see intermediate states. Countermeasures: semantic locks (status PENDING), commutative updates, reread values before compensating.
- Every step needs a timeout and a decision for "unknown outcome" (did the payment API time out after charging?). Query the provider by idempotency key before retrying.

### 4. Transactional outbox

Write the business change **and** the event into the same database in one local transaction. A separate relay publishes outbox rows to the broker.

```sql
BEGIN;
INSERT INTO orders (id, customer_id, status, total_minor) VALUES ($1, $2, 'PENDING', $3);
INSERT INTO outbox (id, aggregate_type, aggregate_id, event_type, payload)
VALUES (gen_random_uuid(), 'order', $1, 'OrderCreated', $4::jsonb);
COMMIT;
```

Relay options:
- **Polling publisher:** `SELECT ... FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`, publish, mark published. Simple; adds DB load; ordering per aggregate needs care (partition by aggregate id).
- **Change Data Capture (CDC):** Debezium reads the WAL (logical replication) and streams outbox inserts to Kafka. Low latency, no polling, preserves commit order.

The relay is **at least once**: it can crash after publishing and before marking. So consumers must deduplicate.

### 5. Inbox / idempotent consumer

```sql
CREATE TABLE inbox (
  consumer     text NOT NULL,
  message_id   uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, message_id)
);
```

```ts
async function handle(msg: Message) {
  await db.transaction(async (tx) => {
    const inserted = await tx.execute(sql`
      INSERT INTO inbox (consumer, message_id) VALUES ('inventory', ${msg.id})
      ON CONFLICT DO NOTHING RETURNING message_id`);
    if (inserted.rows.length === 0) return;      // duplicate: already processed
    await reserveStock(tx, msg.payload);         // side effect in the SAME transaction
  });
  await consumer.commitOffset(msg);              // after the DB commit
}
```

This gives **effectively once processing**: delivery is at least once, but the effect happens once. If the side effect is external (calling an API), pass an idempotency key derived from the message id.

### 6. Delivery semantics

| Semantics | How | Risk |
|---|---|---|
| At most once | Ack/commit before processing | Message loss on crash |
| At least once | Process, then ack | Duplicates on crash or redelivery |
| Exactly once | Not achievable end to end across arbitrary systems | Kafka's "exactly once" is within Kafka (idempotent producer + transactions for read-process-write within Kafka) |

Rule: **design for at least once + idempotency**.

### 7. Idempotency patterns catalog

- Idempotency keys stored with a unique constraint (week 14).
- Natural idempotency: `SET status = 'paid' WHERE id = ? AND status = 'pending'` (conditional updates).
- Upserts with deterministic IDs (`id = hash(source_event_id)`).
- Version or sequence checks: ignore messages with `version <= current`.
- Dedup windows in Redis (`SET msg:<id> 1 NX EX 86400`) when a DB transaction is not available (weaker).

### 8. CDC beyond outbox

CDC streams every row change from the database: power search indexing, cache invalidation (week 30), analytics pipelines, and migrations between databases. Tools: Debezium, Postgres logical replication, AWS DMS, Supabase Realtime, Neon logical replication.

## Drills

1. List every dual write in your past projects (ReviewRay webhook handling, notification sending, payments). Redesign each with outbox or idempotent operations.
2. Write compensations for: create user account + create Stripe customer + send welcome email + provision workspace. Which step goes last?
3. Explain why Kafka's exactly once does not save you when the consumer writes to Postgres.

## POC: Order Saga with Outbox, Inbox, and Failure Injection

### Architecture

```mermaid
flowchart LR
  API[Order API] -->|tx: order + outbox| ODB[(orders DB)]
  ODB --> RELAY[Outbox relay<br/>polling, then Debezium]
  RELAY --> RP[(Redpanda)]
  RP --> PAY[Payment svc<br/>inbox + own DB]
  RP --> INV[Inventory svc<br/>inbox + own DB]
  RP --> SHIP[Shipping svc]
  PAY & INV & SHIP -->|own outbox| RP
  RP --> ORCH[Saga orchestrator<br/>state machine in DB]
  ORCH -->|commands via outbox| RP
  CHAOS[Chaos: kill containers,<br/>drop messages, duplicate,<br/>slow responses] -.-> PAY & INV & RELAY
```

### Requirements

- Four services (Bun + Hono), each with its own Postgres schema (or database) and its own outbox + inbox tables.
- Implement the saga twice: (1) choreography with events, (2) orchestration with a saga state machine table.
- Outbox relay: polling version first; stretch: Debezium with the Postgres connector to Redpanda.
- Payment service calls a mock PSP with authorize/capture/void and idempotency keys; the mock PSP has configurable timeouts that sometimes succeed server side (unknown outcome scenario).
- Chaos script: random container kills (`docker kill`), message duplication (republish random offsets), consumer lag spikes, PSP timeouts.
- Invariant checker job (runs after each chaos run):
  - Every order is COMPLETED or FAILED eventually (no stuck PENDING after 2 minutes).
  - For FAILED orders: payment voided or refunded, stock released.
  - For COMPLETED orders: exactly one capture, stock reserved exactly once.
  - Sum of reserved stock equals completed order quantities.

### Database design (per service)

```sql
-- orders service
CREATE TABLE orders (
  id           uuid PRIMARY KEY,
  customer_id  uuid NOT NULL,
  status       text NOT NULL CHECK (status IN ('PENDING','COMPLETED','FAILED')),
  total_minor  bigint NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saga_instances (                 -- orchestration version
  id            uuid PRIMARY KEY,             -- = order id
  type          text NOT NULL,                -- 'place_order'
  state         text NOT NULL,
  data          jsonb NOT NULL,
  step_deadline timestamptz,                  -- timeout handling
  version       int NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON saga_instances (state, step_deadline);

-- every service
CREATE TABLE outbox (
  id              uuid PRIMARY KEY,
  seq             bigint GENERATED ALWAYS AS IDENTITY,
  aggregate_type  text NOT NULL,
  aggregate_id    uuid NOT NULL,
  event_type      text NOT NULL,
  payload         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz
);
CREATE INDEX outbox_unpublished ON outbox (seq) WHERE published_at IS NULL;

CREATE TABLE inbox (
  consumer      text NOT NULL,
  message_id    uuid NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, message_id)
);

-- payment service
CREATE TABLE payments (
  order_id        uuid PRIMARY KEY,
  psp_ref         text,
  status          text NOT NULL CHECK (status IN ('AUTHORIZING','AUTHORIZED','CAPTURED','VOIDED','FAILED','UNKNOWN')),
  idempotency_key text NOT NULL UNIQUE,
  amount_minor    bigint NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
```

Publish to the topic with key = aggregate id so all events for an order stay ordered in one partition.

### Milestones

1. Services + schemas + outbox polling relay + inbox consumers.
2. Choreographed saga happy path and failure paths.
3. Orchestrated saga with timeouts and the unknown outcome reconciliation (query PSP by idempotency key).
4. Chaos script + invariant checker; run 20 chaos rounds.
5. Stretch: Debezium relay; compare latency (event created -> consumed) vs polling.

### Acceptance criteria

- [ ] 20 chaos runs, 1,000 orders each: invariant checker reports 0 violations.
- [ ] Duplicate messages never cause double capture or double reservation (count by PSP calls and stock movements).
- [ ] Killing the relay mid run loses no events.
- [ ] README compares choreography vs orchestration: lines of code, debuggability, how you traced a failed order.

### Stretch goals

- Rewrite the orchestrator on Inngest or Temporal (durable execution) and compare.
- Add a "manual intervention" state for compensations that keep failing, with an admin endpoint.

## Interview questions

1. What is the dual write problem? How do you solve it?
2. Why is 2PC rarely used across microservices?
3. Choreography vs orchestration sagas?
4. Design the checkout flow across orders, payments, and inventory services. What happens if inventory fails after payment?
5. Exactly once delivery: is it possible? How do you get exactly once effects?
6. What is CDC and what can you build with it?

## Common mistakes

- Publishing events after commit without an outbox.
- Non idempotent consumers.
- Compensations that can fail permanently with no alerting.
- Calling external APIs inside DB transactions.

## Rabbit hole

**Core**
- microservices.io, Saga pattern: https://microservices.io/patterns/data/saga.html
- microservices.io, Transactional outbox: https://microservices.io/patterns/data/transactional-outbox.html
- Sagas, Garcia-Molina and Salem 1987 (paper): https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf

**Go deeper**
- Debezium docs, outbox event router: https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html
- Confluent, Exactly once semantics in Kafka: https://www.confluent.io/blog/exactly-once-semantics-are-possible-heres-how-apache-kafka-does-it/
- Pat Helland, Life beyond Distributed Transactions (paper): https://queue.acm.org/detail.cfm?id=3025012
- AWS Builders' Library, Making retries safe with idempotent APIs: https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/
- Temporal docs (durable execution): https://docs.temporal.io
- Inngest docs (durable functions in TS): https://www.inngest.com/docs
- Microservices Patterns, Chris Richardson (book)

**Watch**
- Caitie McCaffrey, Distributed Sagas: A Protocol for Coordinating Microservices (video): https://www.youtube.com/watch?v=0UTOLRTwOX0

## Done checklist

- [ ] Dual write audit of past projects
- [ ] Saga POC with chaos runs and invariant checker
- [ ] Journal entry written
