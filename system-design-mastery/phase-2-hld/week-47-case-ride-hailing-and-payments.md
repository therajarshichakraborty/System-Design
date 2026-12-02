# Week 47: Case Study, Ride Hailing (Uber), Proximity Services, and Payment Systems

> Phase 2: High Level Design | Block I: Case Studies | 12 to 15 hours

## Why this week matters

Ride hailing combines high frequency location ingestion, geospatial matching, realtime dispatch, state machines, and payments. Payment systems are the canonical "correctness over everything" design: idempotency, ledgers, reconciliation, and third party integrations that fail in weird ways. Together they cover the hardest parts of real world backend design. You already did the LLD (week 24) and geo indexing (week 42); now you scale them.

## Case 1: Ride Hailing

### 1. Requirements

Functional: riders request rides with pickup/drop and vehicle type; see fare estimate and ETA; get matched to a nearby driver; both see each other's live location; trip lifecycle; pay at the end; ratings.
Non functional: matching within a few seconds; location updates near realtime (a few seconds stale is acceptable); no driver double booked; high availability in peak hours; per city scaling.

### 2. Estimates

```
Drivers online at peak:     2M globally (~100k in a big city)
Location updates:           every 4 s -> 2M / 4 = 500k updates/s globally
Ride requests:              ~20M rides/day -> ~230/s avg, ~2k/s peak (bursts at events, rain)
Location payload:           ~100 B -> 500k/s x 100 B = 50 MB/s ingest
Location history:           500k/s x 86,400 x 100 B = ~4.3 TB/day (stream to cheap storage, sample for analytics)
```

The location firehose dwarfs ride requests. It must never touch a relational row per update.

### 3. Architecture

![Ride hailing](../assets/images/ride-hailing.png)

Components:
- **WebSocket gateways** for drivers and riders (week 44 patterns).
- **Location service:** receives driver pings, updates an in-memory **geo index** (Redis GEO or H3 cell sets, sharded by city/region), keeps only the latest location with a TTL, and publishes to a location stream (Kafka) for trip tracking, ETA models, surge, and analytics.
- **Ride service:** owns the trip state machine (Postgres, sharded by city), idempotent ride requests.
- **Matching/dispatch service:** finds candidate drivers near pickup, ranks by ETA (routing engine), sends offers with timeouts, assigns atomically.
- **Pricing service:** fare estimate (distance, time, vehicle type) and **surge** per H3 cell from supply/demand computed on the location and request streams.
- **Payment service:** charge at trip end (Case 2).
- **Trip tracking:** riders subscribe to their trip; driver locations for that trip are forwarded via the gateway (only to the 1 rider, not broadcast).

### 4. Trip state machine

```mermaid
stateDiagram-v2
  [*] --> REQUESTED
  REQUESTED --> MATCHING
  MATCHING --> DRIVER_ASSIGNED: driver accepts (atomic)
  MATCHING --> NO_DRIVERS: timeout after N offers
  DRIVER_ASSIGNED --> DRIVER_ARRIVED
  DRIVER_ARRIVED --> IN_PROGRESS: OTP verified
  IN_PROGRESS --> COMPLETED
  COMPLETED --> PAID
  REQUESTED --> CANCELLED
  MATCHING --> CANCELLED
  DRIVER_ASSIGNED --> CANCELLED: rider or driver cancels (fee rules)
  NO_DRIVERS --> [*]
  PAID --> [*]
  CANCELLED --> [*]
```

### 5. Data model

```sql
CREATE TABLE trips (
  id               bigint PRIMARY KEY,                -- snowflake with city shard bits
  city_id          int NOT NULL,
  rider_id         bigint NOT NULL,
  driver_id        bigint,
  vehicle_type     text NOT NULL,
  status           text NOT NULL,
  pickup           geography(Point, 4326) NOT NULL,
  dropoff          geography(Point, 4326) NOT NULL,
  fare_estimate_minor bigint NOT NULL,
  surge_multiplier numeric(4,2) NOT NULL DEFAULT 1.0,
  final_fare_minor bigint,
  requested_at     timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  idempotency_key  text NOT NULL UNIQUE,
  version          int NOT NULL DEFAULT 0
);
CREATE INDEX ON trips (rider_id, requested_at DESC);
CREATE INDEX ON trips (driver_id, requested_at DESC);
-- one active trip per driver, enforced by the database
CREATE UNIQUE INDEX one_active_trip_per_driver ON trips (driver_id)
  WHERE status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_PROGRESS');
```

Driver availability lives in Redis (`driver:{id}` hash with status, cell, last ping; geo sets for available drivers only). Assignment is a compare and set: `available -> offered(trip)` via Lua, then the DB update with the partial unique index as the final guard.

### 6. Deep dives

- **Matching:** query 2 to 3 H3 rings around pickup for available drivers of the right type; filter stale pings (older than 15 s); compute road ETA for top 10 (routing service or precomputed estimates); offer to the best; timeout 10 to 15 s; next candidate. At high demand, **batched matching** every 1 to 2 s solves an assignment problem across many riders and drivers (better global efficiency than greedy).
- **Sharding by city/region:** most queries are local. Location, matching, and trips partitioned by city; a global service only for accounts and payments.
- **Surge:** per H3 cell, demand (requests in the last 5 min) vs supply (available drivers); smooth over time and neighbouring cells; cap; show the multiplier and lock it in the fare estimate (quote id with expiry).
- **Reliability:** if the matching service crashes mid offer, offers have expiry and the state is in Redis/DB; ride requests are idempotent; location ingestion can drop updates under load (next one arrives in 4 s), but trip state transitions cannot be dropped.
- **Hot spots:** stadium after a match: many requests in one cell. Matching per cell partition, queueing riders, surge to rebalance supply.

## Case 2: Payment System

### 1. Requirements

Charge customers (cards, UPI, wallets) via payment service providers (PSPs: Stripe, Razorpay, Adyen); pay out to drivers/merchants; refunds; never double charge; never lose money; full audit; reconcile with PSPs and banks daily; handle asynchronous outcomes (webhooks); comply with PCI DSS (do not store card numbers: use PSP tokenization).

### 2. Architecture

```mermaid
flowchart LR
  APP[Ride / order service] -->|PaymentRequested<br/>idempotency key| PS[Payment service]
  PS --> PDB[(Payments DB:<br/>payment intents, attempts)]
  PS -->|create charge w/ idempotency key| PSP[PSP: Stripe / Razorpay]
  PSP -.webhook: succeeded/failed.-> WH[Webhook handler<br/>verify signature, dedupe]
  WH --> PS
  PS -->|post entries| LED[(Ledger:<br/>double entry, append only)]
  PS -->|PaymentSucceeded via outbox| BUS[(Event bus)]
  REC[Daily reconciliation job] --> LED
  REC --> STMT[PSP settlement reports<br/>+ bank statements]
  REC --> EXC[(Exceptions queue<br/>for finance ops)]
  PAYOUT[Payout service<br/>batch to drivers] --> LED
```

### 3. Core concepts

- **Payment intent state machine:** `CREATED -> PROCESSING -> SUCCEEDED | FAILED | REQUIRES_ACTION (3DS/OTP) | UNKNOWN`. UNKNOWN happens on timeouts: resolve by querying the PSP with the idempotency key, never by blindly retrying a new charge.
- **Idempotency everywhere:** client -> payment service (idempotency key), payment service -> PSP (PSP idempotency key derived from the intent id), webhook processing (dedupe by event id), ledger postings (unique external reference).
- **Ledger** (week 15): every money movement is a balanced journal entry. Rider pays 300: debit `psp_receivable` 300, credit `rider_payable`... (design your chart of accounts); platform commission and driver earnings are separate accounts; payouts move from `driver_payable` to `bank_clearing`. Balances are derived, never edited.
- **Reconciliation:** compare three sources daily: internal ledger, PSP settlement reports, bank statements. Mismatches (missing webhook, amount differences, fees, chargebacks) go to an exceptions queue. This is how real systems catch the bugs that idempotency missed.
- **Async by default:** payment outcomes often arrive later (UPI, bank transfers, 3DS). The product flow must handle "pending" gracefully.
- **Security/compliance:** tokenize cards at the PSP (client side SDK sends card data directly to the PSP), restrict access, audit logs, encryption of sensitive fields, separate PCI scope.

### 4. Data model

```sql
CREATE TABLE payment_intents (
  id               text PRIMARY KEY,                  -- pi_...
  merchant_ref     text NOT NULL,                     -- trip id / order id
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         char(3) NOT NULL,
  status           text NOT NULL CHECK (status IN ('CREATED','PROCESSING','REQUIRES_ACTION','SUCCEEDED','FAILED','UNKNOWN','REFUNDED','PARTIALLY_REFUNDED')),
  psp              text NOT NULL,
  psp_payment_id   text,
  idempotency_key  text NOT NULL UNIQUE,
  version          int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_successful_payment_per_ref ON payment_intents (merchant_ref) WHERE status = 'SUCCEEDED';

CREATE TABLE payment_attempts (
  id            bigserial PRIMARY KEY,
  intent_id     text NOT NULL REFERENCES payment_intents(id),
  request       jsonb NOT NULL,
  response      jsonb,
  outcome       text,
  latency_ms    int,
  at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE psp_events (                            -- webhook inbox
  psp           text NOT NULL,
  event_id      text NOT NULL,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  PRIMARY KEY (psp, event_id)
);

CREATE TABLE reconciliation_items (
  id             bigserial PRIMARY KEY,
  run_date       date NOT NULL,
  source         text NOT NULL,                      -- 'psp_settlement', 'bank'
  external_ref   text NOT NULL,
  amount_minor   bigint NOT NULL,
  matched_entry  text,                               -- journal entry id
  status         text NOT NULL CHECK (status IN ('matched','missing_internal','missing_external','amount_mismatch','resolved'))
);
```

Ledger tables from week 15 (`ledger_accounts`, `journal_entries`, `postings`).

## Drills

1. Timed 45 minute mock: Uber.
2. Timed 45 minute mock: payment system for an e-commerce marketplace with split payouts to sellers.
3. Write the journal entries for: ride paid 300 with 20% commission, driver payout, partial refund of 50 to the rider.

## POC: Nearby Matching + Idempotent Payment Ledger

### Part A: Matching

- Simulate 20k drivers in one city moving along random paths (4 s pings over WebSockets or HTTP batches); location service updates H3 cell sets in Redis and publishes to Redpanda.
- Ride requests at 50/s; matching service finds candidates within 2 rings, ranks by haversine ETA, offers with 10 s timeout (simulated driver acceptance probability 70%), atomic assignment (Redis Lua + Postgres partial unique index).
- Surge per H3 cell computed by a stream consumer every 30 s; quotes with expiry.
- Metrics: match time p50/p99, unmatched rate, double assignment count (must be 0), location update throughput.

### Part B: Payments

- Payment service with intents, attempts, mock PSP with: random latency, timeouts that succeed server side, duplicate webhooks, out of order webhooks, and a daily settlement CSV that includes fees and one deliberately missing transaction.
- Ledger postings for charge, commission split, refund, payout.
- Reconciliation job that matches ledger vs settlement CSV and reports exceptions.
- Chaos: kill the payment service mid request; retry with the same idempotency key from the client.

### Acceptance criteria

- [ ] 0 drivers ever assigned two active trips across a 30 minute simulation.
- [ ] Match p99 under 3 s with 70% acceptance.
- [ ] 10,000 payments under chaos: 0 double charges at the mock PSP, ledger sum of all accounts = 0.
- [ ] Reconciliation finds exactly the injected discrepancies.

### Stretch goals

- Batched matching (Hungarian algorithm on 50 x 50 batches) vs greedy: compare average pickup ETA.
- Multi PSP routing with failover and success rate based routing.

## Interview questions

1. Design Uber. How do you store and query driver locations at 500k updates/s?
2. How does matching work? How do you prevent double assignment?
3. How do you compute surge pricing?
4. Design a payment system. How do you guarantee no double charges?
5. What do you do when the PSP times out?
6. What is reconciliation and why do you need it even with idempotency?

## Common mistakes

- Writing every location ping to Postgres.
- Global matching service without geographic partitioning.
- Retrying payments without the same idempotency key.
- Mutable balance columns without a ledger.
- Treating webhooks as reliable or ordered.

## Rabbit hole

**Core**
- Uber, H3 hexagonal index: https://www.uber.com/blog/h3/
- Hello Interview, Uber breakdown: https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber
- Stripe, Designing robust and predictable APIs with idempotency: https://stripe.com/blog/idempotency

**Go deeper**
- Uber engineering blog (dispatch, ringpop, marketplace): https://www.uber.com/blog/engineering/
- Airbnb, Avoiding Double Payments in a Distributed Payments System: https://medium.com/airbnb-engineering/avoiding-double-payments-in-a-distributed-payments-system-2981f6b070bb
- Modern Treasury, Accounting for developers: https://www.moderntreasury.com/journal/accounting-for-developers-part-i
- Square, Books, an immutable double-entry accounting database: https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/
- Stripe docs, payment intents lifecycle: https://docs.stripe.com/payments/paymentintents/lifecycle
- Razorpay docs, payment flow and webhooks: https://razorpay.com/docs/payments/
- PCI DSS overview: https://www.pcisecuritystandards.org
- System Design Interview Vol 2, proximity service, nearby friends, payment system chapters (book)

## Done checklist

- [ ] Two timed mocks scored
- [ ] Journal entries drill
- [ ] Matching + payments POC with chaos and reconciliation
- [ ] Journal entry written
