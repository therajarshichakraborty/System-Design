# Week 13: Domain-Driven Design (Tactical and Strategic Basics)

> Phase 1: Low Level Design | Block C: Code Architecture | 12 to 15 hours

## Why this week matters

DDD gives you the vocabulary for modeling complex business logic: entities, value objects, aggregates, repositories, domain events. Aggregates are also the bridge to HLD: an aggregate is a **consistency boundary**, which becomes a transaction boundary, which becomes a partition key, which becomes a service boundary. Getting aggregates right is how you avoid distributed transaction nightmares later.

## Learning outcomes

- Distinguish entities from value objects and implement both in TS.
- Design aggregates with clear invariants and small boundaries.
- Implement repositories per aggregate and domain events.
- Use ubiquitous language and identify bounded contexts with a context map.
- Know when DDD is worth it and when it is ceremony.

## Concepts

### 1. Ubiquitous language

Use the same words in code, conversations, tickets, and docs. If the business says "a booking is confirmed", the code says `booking.confirm()`, not `updateStatus(2)`. Keep a glossary per project. Mismatched language is where bugs hide.

### 2. Entities vs value objects

| | Entity | Value object |
|---|---|---|
| Identity | Has an ID that persists through changes | Defined only by its values |
| Equality | Same ID = same entity | Same values = equal |
| Mutability | State changes over time | Immutable (replace, do not mutate) |
| Examples | User, Order, Ride | Money, Email, Address, DateRange, Coordinates |

```ts
// Value object
export class DateRange {
  private constructor(readonly start: Date, readonly end: Date) {}
  static of(start: Date, end: Date): Result<DateRange, 'INVALID_RANGE'> {
    return end > start ? Ok(new DateRange(start, end)) : Err('INVALID_RANGE');
  }
  overlaps(o: DateRange) { return this.start < o.end && o.start < this.end; }
  nights() { return Math.round((+this.end - +this.start) / 86_400_000); }
  equals(o: DateRange) { return +this.start === +o.start && +this.end === +o.end; }
}
```

Push logic into value objects aggressively. `DateRange.overlaps` written once is used by hotel bookings, meeting rooms, and rentals.

### 3. Aggregates

An **aggregate** is a cluster of entities and value objects treated as one unit for data changes, with one **aggregate root** that is the only entry point.

Rules (Vaughn Vernon's guidance):
1. Model **true invariants** in consistency boundaries. Things that must be consistent **immediately** go in the same aggregate.
2. Design **small** aggregates.
3. Reference other aggregates **by ID only**, not object references.
4. Use **eventual consistency** between aggregates (domain events).
5. One transaction modifies **one aggregate**.

```ts
export class Order {                                    // aggregate root
  private constructor(
    readonly id: OrderId,
    readonly customerId: CustomerId,                    // reference by ID
    private lines: OrderLine[],                         // internal entities
    private status: OrderStatus,
    private _version: number,
    private events: DomainEvent[] = [],
  ) {}

  static place(id: OrderId, customerId: CustomerId, lines: OrderLine[]): Result<Order, OrderError> {
    if (lines.length === 0) return Err({ type: 'EMPTY_ORDER' });
    if (lines.length > 50) return Err({ type: 'TOO_MANY_LINES' });
    const o = new Order(id, customerId, lines, 'placed', 0);
    o.events.push({ type: 'OrderPlaced', orderId: id, total: o.total(), at: new Date() });
    return Ok(o);
  }

  addLine(line: OrderLine): Result<void, OrderError> {
    if (this.status !== 'placed') return Err({ type: 'ORDER_LOCKED', status: this.status });
    const existing = this.lines.find(l => l.sku === line.sku);
    if (existing) existing.increase(line.qty); else this.lines.push(line);
    return Ok(undefined);
  }

  cancel(reason: string): Result<void, OrderError> {
    if (this.status === 'shipped' || this.status === 'delivered') return Err({ type: 'CANNOT_CANCEL', status: this.status });
    this.status = 'cancelled';
    this.events.push({ type: 'OrderCancelled', orderId: this.id, reason, at: new Date() });
    return Ok(undefined);
  }

  total(): Money { return this.lines.reduce((s, l) => s.add(l.subtotal()), Money.zero('INR')); }
  pullEvents(): DomainEvent[] { const e = this.events; this.events = []; return e; }
  get version() { return this._version; }
}
```

How big should an aggregate be? Ask: "if these two things are temporarily inconsistent for 1 second, does the business break?" If no, separate aggregates.

Classic mistake: `Customer` aggregate containing all their `Orders`. Loading a customer loads 10,000 orders, and two concurrent orders conflict. Orders are their own aggregate referencing `customerId`.

### 4. Repositories

One repository per aggregate root, with a collection-like interface, persisting the whole aggregate atomically.

```ts
export interface OrderRepository {
  get(id: OrderId): Promise<Order | null>;
  save(order: Order): Promise<void>;   // insert or update with optimistic concurrency (version)
}
```

No `updateStatus()`, no `findByStatusAndDate()` on the domain repository for reporting; queries for screens go through a separate read side (CQRS lite, week 38).

Optimistic concurrency inside `save`:

```sql
UPDATE orders SET status = $2, data = $3, version = version + 1
WHERE id = $1 AND version = $4;
-- 0 rows updated -> throw ConcurrencyError, caller retries or reports conflict
```

### 5. Domain events

Something that happened that domain experts care about, named in past tense: `OrderPlaced`, `PaymentCaptured`, `SeatReleased`.

```mermaid
sequenceDiagram
  participant UC as PlaceOrder use case
  participant O as Order aggregate
  participant R as OrderRepository
  participant D as Event dispatcher
  participant H1 as SendConfirmation handler
  participant H2 as ReserveInventory handler
  UC->>O: Order.place(...)
  O-->>UC: order (with OrderPlaced recorded)
  UC->>R: save(order) + outbox rows in same tx
  UC->>D: dispatch(order.pullEvents())
  D->>H1: OrderPlaced
  D->>H2: OrderPlaced
```

In process dispatch after commit is fine for now. If the process crashes between commit and dispatch, events are lost; the **transactional outbox** (week 36) fixes this.

### 6. Domain services and application services

- **Domain service:** domain logic that does not belong to one entity (for example `TransferService.transfer(from, to, amount)` across two accounts, or a pricing policy needing multiple aggregates). Pure, no infrastructure.
- **Application service (use case):** orchestrates: load aggregates, call domain methods, save, publish events, handle transactions and auth. No business rules.

### 7. Strategic DDD: bounded contexts

The same word means different things in different parts of the business. "Product" in Catalog (title, images, SEO), in Inventory (SKU, stock, warehouse), in Shipping (weight, dimensions). Forcing one `Product` model for everyone creates a monster.

A **bounded context** is a boundary within which a model and its language are consistent.

```mermaid
flowchart LR
  subgraph Catalog
    P1[Product: title, images, price]
  end
  subgraph Ordering
    O[Order, OrderLine: sku, qty, unit price snapshot]
  end
  subgraph Inventory
    S[StockItem: sku, warehouse, on hand, reserved]
  end
  subgraph Billing
    I[Invoice, Payment]
  end
  Catalog -- "published language: ProductPublished" --> Ordering
  Ordering -- "OrderPlaced" --> Inventory
  Ordering -- "OrderPlaced" --> Billing
  Billing -- "anti corruption layer" --> PSP[(Payment provider)]
```

Context map relationships: partnership, shared kernel, customer/supplier, conformist, **anti corruption layer** (translate a foreign model, as in week 6 adapters), open host service, published language.

Bounded contexts are the best starting candidates for microservice boundaries (week 38), and for module boundaries in a modular monolith.

### 8. When DDD is worth it

Worth it: complex rules, money, compliance, many states and policies, long lived core domains. Not worth it: CRUD admin panels, simple content sites, generic subdomains (auth, email) that you should buy, not build.

## Drills

1. Event storming (solo version): for a food delivery app, write 30 domain events on sticky notes (past tense), order them on a timeline, group them into bounded contexts.
2. For each context, list aggregates and their invariants.
3. Find a place in your code where one transaction updates 3 different aggregates. Redesign with events.

## POC: Ordering Bounded Context

### Problem

Implement the Ordering context of an e-commerce system with proper aggregates, value objects, repository, and domain events. Inventory and Billing are stubbed as event handlers.

### Requirements

Functional:
- Place order (lines with SKU, quantity, unit price snapshot), add/remove line while `placed`, apply coupon, cancel (rules by status), mark paid (from Billing event), ship, deliver.
- Invariants: max 50 lines, quantity 1 to 99 per line, total must be > 0, coupon applies once, cannot modify after paid.
- Value objects: `Money`, `Sku`, `Quantity`, `Address`, `CouponCode`.
- Domain events: `OrderPlaced`, `OrderLineAdded`, `OrderCancelled`, `OrderPaid`, `OrderShipped`.
- Handlers: Inventory reserve/release (in memory), Notifications (log).

Non functional:
- Optimistic concurrency with a `version` column; concurrent `addLine` calls conflict cleanly.
- Aggregate saved as rows (orders + order_lines) atomically.

### Database design

```sql
CREATE TABLE orders (
  id            text PRIMARY KEY,
  customer_id   text NOT NULL,
  status        text NOT NULL CHECK (status IN ('placed','paid','shipped','delivered','cancelled')),
  coupon_code   text,
  currency      char(3) NOT NULL,
  ship_to       jsonb NOT NULL,                 -- Address value object, validated in app
  version       int NOT NULL DEFAULT 0,
  placed_at     timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON orders (customer_id, placed_at DESC);

CREATE TABLE order_lines (
  order_id          text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  line_no           int  NOT NULL,
  sku               text NOT NULL,
  qty               int  NOT NULL CHECK (qty BETWEEN 1 AND 99),
  unit_price_minor  bigint NOT NULL CHECK (unit_price_minor >= 0),
  PRIMARY KEY (order_id, line_no),
  UNIQUE (order_id, sku)
);

CREATE TABLE domain_events (                    -- becomes the outbox in week 36
  id            bigserial PRIMARY KEY,
  aggregate_id  text NOT NULL,
  type          text NOT NULL,
  payload       jsonb NOT NULL,
  occurred_at   timestamptz NOT NULL,
  dispatched_at timestamptz
);
CREATE INDEX ON domain_events (dispatched_at) WHERE dispatched_at IS NULL;
```

Note `unit_price_minor` is a **snapshot**: the order keeps the price at purchase time even if the catalog price changes. This is a classic data modeling interview point.

### Milestones

1. Value objects with exhaustive tests.
2. Order aggregate with invariants and events, in memory repo.
3. Drizzle repository saving orders and lines in one transaction + optimistic concurrency.
4. Event dispatch after commit, inventory and notification handlers.
5. Concurrency test: two parallel `addLine` on version 3, exactly one wins.

### Acceptance criteria

- [ ] No public setter or public mutable array on `Order`.
- [ ] `Order` imports nothing outside `domain/`.
- [ ] Concurrency test passes reliably (run 100 times).
- [ ] Cancelling a shipped order returns a typed domain error.

### Stretch goals

- Write a context map for your whole e-commerce example in Mermaid.
- Replace in-process dispatch with an outbox table + polling worker (preview of week 36).

## Interview questions

1. Entity vs value object: give three of each from a ride hailing app.
2. What is an aggregate and how do you decide its boundaries?
3. Why reference other aggregates by ID?
4. What is a bounded context? How do bounded contexts relate to microservices?
5. What is an anti corruption layer?
6. Why snapshot the unit price on the order line?

## Common mistakes

- Giant aggregates that load half the database.
- Repositories with dozens of query methods for UI screens.
- Domain events named as commands (`SendEmail`) instead of facts (`OrderPlaced`).
- Using DDD vocabulary on a CRUD app.

## Rabbit hole

**Core**
- Martin Fowler, DDD Aggregate: https://martinfowler.com/bliki/DDD_Aggregate.html
- Martin Fowler, Bounded Context: https://martinfowler.com/bliki/BoundedContext.html
- Vaughn Vernon, Effective Aggregate Design (PDF, part 1): https://www.dddcommunity.org/wp-content/uploads/files/pdf_articles/Vernon_2011_1.pdf

**Go deeper**
- Domain-Driven Design Distilled, Vaughn Vernon (book, short, start here)
- Implementing Domain-Driven Design, Vaughn Vernon (book)
- Learning Domain-Driven Design, Vlad Khononov (book, modern and practical)
- Khalil Stemmler, DDD with TypeScript articles: https://khalilstemmler.com/articles/categories/domain-driven-design/
- Event Storming: https://www.eventstorming.com
- DDD Crew, context mapping: https://github.com/ddd-crew/context-mapping

**Watch**
- Eric Evans, What is DDD (video): https://www.youtube.com/watch?v=pMuiVlnGqjk

## Done checklist

- [ ] Solo event storming for food delivery
- [ ] Ordering context with aggregates, VOs, events, optimistic concurrency
- [ ] Context map drawn
- [ ] Quarter 1 self assessment in the progress tracker
- [ ] Journal entry written
