# Week 38: Microservices, Event Driven Architecture, CQRS, and Event Sourcing

> Phase 2: High Level Design | Block H: Architecture and Operations | 12 to 15 hours

## Why this week matters

Architecture style questions ("monolith or microservices?", "how would you split this system?") are about trade-offs, not fashion. Microservices solve organizational scaling problems and create distributed systems problems. Event driven architecture, CQRS, and event sourcing are powerful tools with real costs. This week you learn to argue for the right amount of distribution.

## Learning outcomes

- Compare monolith, modular monolith, and microservices; know when each fits.
- Identify service boundaries using bounded contexts (week 13) and data ownership.
- Choose communication styles (sync REST/gRPC vs async events) and understand their coupling.
- Explain API gateways, service discovery, service mesh, and sidecars.
- Apply CQRS and event sourcing correctly, including projections, snapshots, and schema evolution.
- Migrate with the strangler fig pattern.

## Concepts

### 1. The spectrum

```mermaid
flowchart LR
  M[Monolith<br/>one deployable,<br/>one DB] --> MM[Modular monolith<br/>one deployable,<br/>enforced module boundaries,<br/>schema per module] --> MS[Microservices<br/>many deployables,<br/>DB per service]
```

| | Monolith | Modular monolith | Microservices |
|---|---|---|---|
| Deploy | One unit | One unit | Independent per service |
| Team scaling | Hard beyond ~20 to 30 devs on one codebase | Better (module ownership) | Best (team per service) |
| Transactions | Local ACID | Local ACID | Sagas, eventual consistency |
| Latency | In process calls | In process | Network hops |
| Operational cost | Low | Low | High (observability, CI/CD, infra per service) |
| Failure modes | Whole app | Whole app | Partial failures, cascades |
| Refactoring boundaries | Easy | Easy-ish | Hard (APIs and data are split) |

Default advice: **start with a modular monolith** (Shopify, Basecamp, many unicorns run this). Extract services when there is a clear reason: independent scaling needs (a CPU heavy transcoding component), independent deploy cadence for a team, different technology needs (Python ML), isolation of a risky or regulated component (payments, PCI scope), or a team boundary.

### 2. Finding boundaries

- Bounded contexts (week 13) and the business capabilities they serve.
- **Data ownership:** each service owns its data; no other service reads its tables directly. Shared databases between services create a distributed monolith.
- High cohesion inside, low coupling between: if two services must always deploy together or call each other for every request, they are one service.
- Avoid entity services (`UserService`, `ProductService` as CRUD wrappers): they create chatty, coupled graphs. Prefer capability services (Checkout, Catalog, Fulfillment).

### 3. Communication styles

| Style | Coupling | Pros | Cons |
|---|---|---|---|
| Sync request/response (REST, gRPC) | Temporal coupling (both must be up) | Simple, immediate answer | Latency chains, cascading failures, availability multiplies down |
| Async events | Decoupled in time | Resilient, scalable, fanout | Eventual consistency, harder to trace |
| Async commands / queues | Decoupled in time, directed | Load leveling | Need correlation and replies |

Rule of thumb: synchronous for queries a user is waiting on; asynchronous for side effects and cross context updates. Keep synchronous call chains short (depth 1 to 2).

### 4. Infrastructure for microservices

- **API gateway / BFF** (week 29).
- **Service discovery** and load balancing (Kubernetes Services, Consul).
- **Service mesh** (Istio, Linkerd, Cilium): sidecar proxies or eBPF handle mTLS, retries, timeouts, circuit breaking, traffic splitting, and telemetry, without app code changes. Cost: complexity and latency per hop.
- **Distributed tracing** (week 40) is mandatory, not optional.
- **Contract testing** (week 15, Pact) to change APIs safely.
- **Platform engineering:** templates, CI/CD, paved roads; otherwise each service reinvents logging, auth, deploys.

### 5. Event driven architecture

Services publish domain events; others react. Patterns:
- **Event notification:** thin event, consumers call back for details.
- **Event carried state transfer:** fat events, consumers keep local copies of the data they need (no callbacks, but data duplication).
- **Event sourcing:** events are the source of truth (below).

Pitfalls: event spaghetti (nobody knows who reacts to what: keep an event catalog), ordering assumptions, schema evolution, debugging (trace ids in every event).

### 6. CQRS (Command Query Responsibility Segregation)

Separate the write model (commands, validation, aggregates, normalized) from the read model (queries, denormalized views optimized per screen).

```mermaid
flowchart LR
  UI -->|commands| CMD[Command side<br/>aggregates, invariants]
  CMD --> WDB[(Write DB<br/>normalized)]
  WDB -->|events / CDC| PROJ[Projectors]
  PROJ --> RDB[(Read models<br/>denormalized views,<br/>search index, cache)]
  UI -->|queries| QRY[Query side] --> RDB
```

Use CQRS when reads and writes have very different shapes or scale (dashboards, feeds, search, complex permission filtered lists). Costs: eventual consistency between write and read sides (UI must handle "just created, not yet in list"), more moving parts. CQRS does not require event sourcing.

### 7. Event sourcing

Store the sequence of events as the source of truth; current state is derived by replaying (folding) events.

```ts
type AccountEvent =
  | { type: 'Opened'; owner: string; at: string }
  | { type: 'Deposited'; amount: number; at: string }
  | { type: 'Withdrawn'; amount: number; at: string }
  | { type: 'Frozen'; reason: string; at: string };

type AccountState = { owner: string; balance: number; frozen: boolean; version: number };

const evolve = (s: AccountState, e: AccountEvent): AccountState => {
  switch (e.type) {
    case 'Opened': return { owner: e.owner, balance: 0, frozen: false, version: s.version + 1 };
    case 'Deposited': return { ...s, balance: s.balance + e.amount, version: s.version + 1 };
    case 'Withdrawn': return { ...s, balance: s.balance - e.amount, version: s.version + 1 };
    case 'Frozen': return { ...s, frozen: true, version: s.version + 1 };
  }
};

const rehydrate = (events: AccountEvent[]) => events.reduce(evolve, { owner: '', balance: 0, frozen: false, version: 0 });

// command handler: decide new events from current state
function withdraw(state: AccountState, amount: number): Result<AccountEvent[], string> {
  if (state.frozen) return Err('FROZEN');
  if (amount > state.balance) return Err('INSUFFICIENT_FUNDS');
  return Ok([{ type: 'Withdrawn', amount, at: new Date().toISOString() }]);
}
```

Event store essentials:

```sql
CREATE TABLE events (
  stream_id     text NOT NULL,                 -- 'account-123'
  version       int  NOT NULL,                 -- position within stream
  global_seq    bigint GENERATED ALWAYS AS IDENTITY,
  type          text NOT NULL,
  data          jsonb NOT NULL,
  metadata      jsonb NOT NULL DEFAULT '{}',   -- causation id, correlation id, user, trace id
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, version)             -- optimistic concurrency: append with expected version
);
CREATE INDEX ON events (global_seq);           -- projections read in global order

CREATE TABLE snapshots (
  stream_id   text PRIMARY KEY,
  version     int NOT NULL,
  state       jsonb NOT NULL
);
```

Appending with expected version: `INSERT ... (stream_id, version) VALUES ($1, $expected + 1)`; a unique violation means a concurrent writer won (retry the command).

Benefits: complete audit history, temporal queries ("balance on March 3"), debugging by replay, new read models built from history, natural fit with event driven systems.

Costs: complexity, event schema evolution forever (upcasting old events), GDPR deletion (crypto shredding: encrypt personal data per user and delete the key), replay time (snapshots), eventual consistency of projections, and a steep learning curve. Use it for domains where history is the product (ledgers, audit heavy workflows, collaborative editing), not for every CRUD table.

### 8. Strangler fig migration

Put a routing layer in front of the legacy system; move features one route at a time to the new system; when nothing routes to the legacy part, delete it. Combine with CDC to keep data in sync during the transition, and feature flags for gradual rollouts.

## Drills

1. Take ShipFlow AI or ReviewRay: draw it as a modular monolith with 4 to 6 modules, list the data each owns, and the events between them. Decide which (if any) deserves to be a separate service and why.
2. List 5 reasons companies moved back from microservices to monoliths (look up Amazon Prime Video's 2023 case and Segment's "goodbye microservices").
3. Design read models for a Jira-like board, a user's "my tasks" page, and a manager dashboard from one write model.

## POC: Modular Monolith to Extracted Service, with CQRS and Event Sourcing

### Requirements

- Start: the week 26 capstone (or a smaller e-commerce app) as a **modular monolith**: modules `catalog`, `ordering`, `billing`, `notifications`, each with its own schema in one Postgres, public interfaces only (enforced by dependency-cruiser), in-process event bus for cross module events.
- Step 1: replace the in-process bus with the outbox + Redpanda (week 36), still one deployable.
- Step 2: extract `notifications` into its own service (own DB, consumes events, no sync calls back). Use a strangler style route at the gateway for its admin API.
- Step 3: implement `billing` accounts with **event sourcing** (event store table above, snapshots every 50 events, optimistic concurrency).
- Step 4: build **CQRS read models** via projections: `account_balances` (current), `monthly_statements` (by month), and an OpenSearch or Postgres full text index for transactions search. Projections track their checkpoint (`global_seq`) and can be rebuilt from zero.
- Step 5: add OpenTelemetry tracing across the monolith and the extracted service so one request shows spans in both (preview of week 40).

### Architecture (end state)

```mermaid
flowchart LR
  GW[Gateway] --> MONO[Modular monolith<br/>catalog, ordering, billing]
  GW --> NOTIF[notifications service]
  MONO -->|outbox| RP[(Redpanda)]
  RP --> NOTIF
  MONO --> ES[(event store<br/>billing streams)]
  ES -->|projector| RM[(read models:<br/>balances, statements)]
  ES -->|projector| SRCH[(search index)]
  NOTIF --> NDB[(notifications DB)]
```

### Database design (projection checkpoints)

```sql
CREATE TABLE projection_checkpoints (
  projection  text PRIMARY KEY,
  last_seq    bigint NOT NULL DEFAULT 0,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE account_balances (           -- read model
  account_id  text PRIMARY KEY,
  owner       text NOT NULL,
  balance     bigint NOT NULL,
  frozen      boolean NOT NULL,
  version     int NOT NULL                 -- ignore events older than this (idempotent projection)
);
```

### Acceptance criteria

- [ ] Module boundary rules enforced in CI before extraction.
- [ ] Notifications service down for 10 minutes: no orders fail; notifications catch up afterwards.
- [ ] Dropping and rebuilding `account_balances` from the event store gives identical results.
- [ ] Concurrent commands on one account: one wins, the other retries with the new version; balance never negative.
- [ ] One trace spans gateway -> monolith -> Redpanda -> notifications.

### Stretch goals

- Upcaster: change `Deposited` event schema (add `currency`) and handle old events transparently.
- Crypto shredding for a "delete my data" request in the event store.

## Interview questions

1. Monolith vs microservices: how do you decide? When would you advise against microservices?
2. How do you define service boundaries?
3. Sync vs async communication between services: trade-offs?
4. What is CQRS? When is it worth it?
5. What is event sourcing? What are its hardest problems?
6. How do you migrate a legacy monolith to services without a big bang rewrite?

## Common mistakes

- Shared database across services.
- Microservices with a 5 person team.
- Long synchronous call chains.
- Event sourcing everything.
- No tracing, no event catalog.

## Rabbit hole

**Core**
- Martin Fowler, Microservices: https://martinfowler.com/articles/microservices.html
- Martin Fowler, Monolith First: https://martinfowler.com/bliki/MonolithFirst.html
- Martin Fowler, CQRS: https://martinfowler.com/bliki/CQRS.html
- Martin Fowler, Event Sourcing: https://martinfowler.com/eaaDev/EventSourcing.html

**Go deeper**
- microservices.io patterns catalog: https://microservices.io/patterns/index.html
- Martin Fowler, What do you mean by Event-Driven?: https://martinfowler.com/articles/201701-event-driven.html
- Martin Fowler, Strangler Fig Application: https://martinfowler.com/bliki/StranglerFigApplication.html
- Shopify, Deconstructing the monolith: https://shopify.engineering/deconstructing-monolith-designing-software-maximizes-developer-productivity
- Segment, Goodbye Microservices: https://www.twilio.com/en-us/blog/developers/best-practices/goodbye-microservices
- Building Microservices, 2nd edition, Sam Newman (book)
- Software Architecture: The Hard Parts, Ford et al. (book)
- EventStoreDB docs (event sourcing concepts): https://developers.eventstore.com
- Greg Young, Versioning in an Event Sourced System (free ebook): https://leanpub.com/esversioning/read

**Watch**
- Greg Young, CQRS and Event Sourcing (video): https://www.youtube.com/watch?v=JHGkaShoyNs

## Done checklist

- [ ] Own project drawn as a modular monolith with events
- [ ] POC through all 5 steps
- [ ] Projection rebuild verified
- [ ] Journal entry written
