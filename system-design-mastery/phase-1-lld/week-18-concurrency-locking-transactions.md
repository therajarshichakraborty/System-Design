# Week 18: Concurrency, Locking, and Transactions

> Phase 1: Low Level Design | Block D: Runtime and Concurrency | 12 to 15 hours

## Why this week matters

"What happens if two users do this at the same time?" is the single most common follow up in LLD and HLD interviews, and the source of the nastiest production bugs: double bookings, overselling inventory, negative balances, lost updates. Even in single threaded JS, concurrency bugs are everywhere because every `await` is an interleaving point, and you run many processes against one database.

## Learning outcomes

- Identify race conditions in async JS (check then act, read modify write) across awaits and across processes.
- Use in process primitives (async mutex, semaphore, single flight) and know they do not work across instances.
- Explain ACID and every SQL isolation level with the anomalies each allows.
- Choose between pessimistic locking (`SELECT ... FOR UPDATE`, `SKIP LOCKED`), optimistic concurrency (version columns), atomic conditional updates, and constraints.
- Detect, avoid, and handle deadlocks and serialization failures with retries.

## Concepts

### 1. Races in single threaded JS

```ts
// check-then-act race: both requests see stock = 1 and both sell
async function buy(sku: string) {
  const item = await db.getItem(sku);          // await = other requests can run here
  if (item.stock < 1) throw new Error('sold out');
  await db.setStock(sku, item.stock - 1);      // lost update
}
```

Two requests interleave at each `await`. With multiple app instances, they also run truly in parallel. **In process locks do not help across instances**, so the real fix lives in the database (or a distributed lock).

### 2. In process primitives (still useful)

```ts
export class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>(r => (release = r));
    await prev;
    try { return await fn(); } finally { release(); }
  }
}

// Single flight: coalesce concurrent identical requests into one (cache stampede protection, week 30)
const inflight = new Map<string, Promise<unknown>>();
export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
```

Semaphore (N permits) is a generalization of mutex, used for bounding concurrency (week 17 `mapLimit`).

### 3. ACID

| Property | Meaning | Mechanism in Postgres |
|---|---|---|
| Atomicity | All or nothing | WAL + transaction commit/abort |
| Consistency | Constraints hold before and after | Constraints, triggers (the app owns business consistency) |
| Isolation | Concurrent transactions do not see each other's partial work, to a degree | MVCC + locks, isolation levels |
| Durability | Committed means survives crashes | WAL fsync, replication |

### 4. Isolation levels and anomalies

| Anomaly | Description |
|---|---|
| Dirty read | Read uncommitted data of another tx |
| Non repeatable read | Same row read twice gives different values |
| Phantom read | Same query returns different set of rows |
| Lost update | Two read-modify-write cycles, one overwrites the other |
| Write skew | Two txs read overlapping data, write disjoint rows, together violate an invariant (classic: two doctors both go off call) |

| Level (Postgres) | Dirty | Non repeatable | Phantom | Lost update | Write skew |
|---|---|---|---|---|---|
| Read Committed (default) | no | possible | possible | possible | possible |
| Repeatable Read (snapshot isolation) | no | no | no (in PG) | prevented (errors with serialization failure) | possible |
| Serializable (SSI) | no | no | no | no | no (aborts one tx) |

Postgres uses **MVCC**: readers never block writers and writers never block readers; each transaction sees a snapshot. Under Repeatable Read and Serializable you must **retry on serialization failure (SQLSTATE 40001)**.

```ts
async function withSerializableRetry<T>(fn: (tx: Tx) => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await db.transaction(fn, { isolationLevel: 'serializable' }); }
    catch (e: any) {
      if (e?.code === '40001' && i < attempts - 1) { await sleep(10 * 2 ** i * Math.random()); continue; }
      throw e;
    }
  }
}
```

### 5. Toolbox for correctness under concurrency (prefer top to bottom)

**a) Constraints** (unique, check, exclusion): the database rejects the second writer. Simplest and strongest.

**b) Atomic conditional update** (compare and set in one statement):

```sql
UPDATE inventory SET stock = stock - $2
WHERE sku = $1 AND stock >= $2
RETURNING stock;
-- 0 rows -> sold out. No race: the row lock is taken by the UPDATE itself.
```

**c) Optimistic concurrency** (version column), good for low contention, long user think time:

```sql
UPDATE documents SET body = $2, version = version + 1
WHERE id = $1 AND version = $3;
-- 0 rows -> someone else updated; reload and retry or show conflict
```

**d) Pessimistic locking** for high contention or multi step logic:

```sql
BEGIN;
SELECT * FROM seats WHERE show_id = $1 AND seat_no = ANY($2) FOR UPDATE;  -- lock rows
-- validate all are available, then
UPDATE seats SET status = 'held', held_by = $3, hold_expires = now() + interval '10 minutes'
WHERE show_id = $1 AND seat_no = ANY($2);
COMMIT;
```

Variants: `FOR UPDATE NOWAIT` (fail immediately), `FOR UPDATE SKIP LOCKED` (skip rows locked by others: perfect for job queues in Postgres and for "give me any available seat").

**e) Advisory locks:** app defined locks keyed by an integer (`pg_advisory_xact_lock(hashtext('report:org_42'))`). Useful for "only one job per tenant at a time".

**f) Serializable isolation:** let the database detect write skew; retry on 40001.

**g) Distributed locks (Redis):** for coordinating non database resources; requires TTLs and fencing tokens (week 35). Not a substitute for database constraints.

### 6. Deadlocks

Tx A locks row 1 then wants row 2; Tx B locks row 2 then wants row 1. Postgres detects the cycle and aborts one (SQLSTATE 40P01).

Prevention:
- Lock rows in a **consistent order** (for example `ORDER BY id` in `FOR UPDATE` selects; transfer between accounts always locks the smaller ID first).
- Keep transactions short; never call external APIs inside a transaction.
- Set `lock_timeout` and `statement_timeout`.
- Retry on 40P01.

### 7. Transaction design rules

- One business operation = one transaction, as short as possible.
- No network calls (payment provider, email) inside a DB transaction. Use the outbox (week 36).
- Read with `FOR UPDATE` only what you will update.
- Idempotency + retries for any operation that can fail midway.

```mermaid
sequenceDiagram
  participant A as Request A
  participant B as Request B
  participant DB as Postgres
  A->>DB: BEGIN, SELECT seat 12 FOR UPDATE
  B->>DB: BEGIN, SELECT seat 12 FOR UPDATE
  Note over B,DB: B waits for A's row lock
  A->>DB: UPDATE seat 12 held_by=A, COMMIT
  DB-->>B: lock granted, B sees status=held
  B->>DB: ROLLBACK (seat taken)
```

## Drills

1. Reproduce each anomaly (dirty read is impossible in PG, show that; non repeatable read, phantom, lost update, write skew) with two `psql` sessions side by side. Record the exact commands in your journal.
2. Write the "doctors on call" write skew and fix it three ways: serializable, `FOR UPDATE` on the group, and a materialized conflict row.
3. Draw the deadlock for a bank transfer A to B and B to A, then fix with ordered locking.

## POC: `seat-lock`

### Problem

Concert ticketing: a show has 5,000 seats. At sale start, 500 to 2,000 concurrent buyers try to hold and buy seats. Guarantee no seat is ever sold twice, holds expire after 10 minutes, and throughput stays high.

### Requirements

Functional:
- `POST /shows/:id/holds { seats: ["A1","A2"] }` holds specific seats atomically (all or nothing) for 10 minutes.
- `POST /shows/:id/holds/best { count: 4 }` holds the best N available adjacent seats (use `SKIP LOCKED`).
- `POST /holds/:id/confirm` (after mock payment) converts hold to booking, idempotent.
- Expired holds are released automatically (lazy check on read + periodic sweeper).
- `GET /shows/:id/seats` returns a seat map.

Non functional:
- Zero double bookings under load (assert with a SQL invariant query after each run).
- Implement holds three ways and compare under k6 load: (1) optimistic with version, (2) pessimistic `FOR UPDATE`, (3) atomic conditional `UPDATE ... WHERE status = 'available'`.
- Record throughput, p99 latency, conflict rate, deadlock count for each.

### Database design

```sql
CREATE TABLE shows (
  id          uuid PRIMARY KEY,
  name        text NOT NULL,
  starts_at   timestamptz NOT NULL
);

CREATE TABLE seats (
  show_id       uuid NOT NULL REFERENCES shows(id),
  seat_no       text NOT NULL,                 -- 'A1'
  row_label     text NOT NULL,
  col           int  NOT NULL,
  tier          text NOT NULL,
  price_minor   bigint NOT NULL,
  status        text NOT NULL DEFAULT 'available' CHECK (status IN ('available','held','booked')),
  hold_id       uuid,
  hold_expires  timestamptz,
  version       int NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, seat_no),
  CHECK ((status = 'held') = (hold_id IS NOT NULL AND hold_expires IS NOT NULL) OR status = 'booked')
);
CREATE INDEX ON seats (show_id, status, row_label, col);

CREATE TABLE holds (
  id          uuid PRIMARY KEY,
  show_id     uuid NOT NULL REFERENCES shows(id),
  user_id     uuid NOT NULL,
  expires_at  timestamptz NOT NULL,
  status      text NOT NULL CHECK (status IN ('active','confirmed','expired','released'))
);

CREATE TABLE bookings (
  id          uuid PRIMARY KEY,
  hold_id     uuid NOT NULL UNIQUE REFERENCES holds(id),   -- confirm is idempotent
  user_id     uuid NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

Atomic hold of specific seats (approach 3):

```sql
WITH target AS (
  SELECT seat_no FROM seats
  WHERE show_id = $1 AND seat_no = ANY($2)
    AND (status = 'available' OR (status = 'held' AND hold_expires < now()))
  ORDER BY seat_no
  FOR UPDATE
)
UPDATE seats s SET status = 'held', hold_id = $3, hold_expires = now() + interval '10 minutes'
FROM target t
WHERE s.show_id = $1 AND s.seat_no = t.seat_no
RETURNING s.seat_no;
-- if returned count < requested count -> ROLLBACK (all or nothing)
```

Invariant check after load test:

```sql
SELECT seat_no, count(*) FROM bookings b JOIN holds h ON h.id = b.hold_id
JOIN seats s ON s.hold_id = h.id GROUP BY seat_no HAVING count(*) > 1;  -- must return 0 rows
```

### Milestones

1. Schema + seed a 5,000 seat show.
2. Naive implementation (read then write) + k6 test that proves double booking happens.
3. Three correct implementations behind a strategy interface (week 8!).
4. Best N adjacent seats with `SKIP LOCKED`.
5. Expiry sweeper + idempotent confirm.
6. Benchmark table and analysis in README.

### Acceptance criteria

- [ ] Naive version shows double bookings (screenshot the invariant query).
- [ ] All three correct versions: 0 double bookings across 5 runs at 1,000 concurrent users.
- [ ] Deadlocks: 0 (because of ordered locking) or handled with retries; documented.
- [ ] Confirm called 3 times concurrently creates 1 booking.

### Stretch goals

- Add a Redis based hold layer in front (SET NX with TTL per seat) and discuss consistency between Redis and Postgres.
- Add a virtual waiting room (queue) that admits N users per second.

## Interview questions

1. How do you prevent two users from booking the same seat?
2. Optimistic vs pessimistic locking: when do you choose each?
3. Explain write skew with an example and how to prevent it.
4. What is `SKIP LOCKED` and where is it useful?
5. How do you avoid deadlocks?
6. Why is a mutex in your Node process not enough?

## Common mistakes

- Check then act across two queries without locks.
- Long transactions holding locks while calling external services.
- Ignoring serialization failures instead of retrying.
- Using Redis locks without TTL or fencing for correctness critical data.

## Rabbit hole

**Core**
- PostgreSQL, Transaction Isolation: https://www.postgresql.org/docs/current/transaction-iso.html
- PostgreSQL, Explicit Locking: https://www.postgresql.org/docs/current/explicit-locking.html
- Designing Data-Intensive Applications, chapter 7 Transactions (book): https://dataintensive.net

**Go deeper**
- Hermitage, testing isolation levels across databases (Martin Kleppmann): https://github.com/ept/hermitage
- PostgreSQL MVCC: https://www.postgresql.org/docs/current/mvcc.html
- A Critique of ANSI SQL Isolation Levels (paper): https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/tr-95-51.pdf
- Serializable Snapshot Isolation in PostgreSQL (paper): https://drkp.net/papers/ssi-vldb12.pdf
- Jepsen consistency models map: https://jepsen.io/consistency
- async-mutex library: https://github.com/DirtyHairy/async-mutex

**Watch**
- Martin Kleppmann, Transactions: myths, surprises and opportunities (video): https://www.youtube.com/watch?v=5ZjhNTM8XU8

## Done checklist

- [ ] All anomalies reproduced in two psql sessions
- [ ] `seat-lock` with naive failure + 3 correct strategies benchmarked
- [ ] Invariant queries return 0 rows
- [ ] Journal entry written
