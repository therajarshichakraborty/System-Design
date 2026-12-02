# Week 15: Testing as a Design Tool

> Phase 1: Low Level Design | Block C: Code Architecture | 12 to 15 hours

## Why this week matters

Hard to test code is badly designed code: too coupled, too much hidden state, too many responsibilities. Tests are the first client of your design. This week you learn the testing strategies that let you refactor fearlessly and that interviewers expect from senior engineers: test doubles used correctly, TDD, property based testing for invariants, contract tests for boundaries, and integration tests against real databases.

## Learning outcomes

- Pick the right test type and level for a piece of code (unit, integration, contract, end to end).
- Use test doubles correctly: dummy, stub, spy, mock, fake, and know when mocks hurt.
- Practice TDD (red, green, refactor) and feel how it shapes design.
- Write property based tests for invariants with fast-check.
- Run integration tests against real Postgres with Testcontainers, fast.

## Concepts

### 1. Test shapes: pyramid vs trophy

```mermaid
flowchart TB
  subgraph Pyramid
    E1[few E2E] --- I1[some integration] --- U1[many unit]
  end
  subgraph Trophy
    E2[few E2E] --- I2[MOST integration] --- U2[some unit] --- S2[static: TS + lint]
  end
```

- **Pyramid** (Mike Cohn): many fast unit tests, fewer integration, few E2E.
- **Trophy** (Kent C. Dodds): static types as the base, most value from integration tests.

The real rule: **test at the boundary where behaviour is observable and stable**. Pure domain logic: unit tests. Use cases with adapters: integration tests with fakes or real DB. HTTP contracts: a few API tests. Critical user journeys: a few E2E.

### 2. Test doubles (Gerard Meszaros' taxonomy)

| Double | What it does | Example |
|---|---|---|
| Dummy | Passed but never used | `null as unknown as Logger` to satisfy a signature |
| Stub | Returns canned answers | `clock.now = () => fixedDate` |
| Spy | Records calls for later assertions | Capture sent emails |
| Mock | Pre-programmed expectations, fails if not met | `expect(gateway.charge).toHaveBeenCalledWith(...)` |
| Fake | Working lightweight implementation | `InMemoryOrderRepository` |

Prefer **fakes** for your own ports (week 12): they behave like the real thing, survive refactors, and can be contract tested against the real adapter. Use **mocks** sparingly, mostly at true external boundaries (did we call the payment provider exactly once?). Over-mocking tests implementation, not behaviour, so every refactor breaks tests.

**Classicist vs mockist** TDD: classicists use real objects and fakes, verify state. Mockists mock every collaborator, verify interactions. Most modern TS codebases do best classicist-first.

### 3. TDD loop

```mermaid
flowchart LR
  R[RED: write a failing test for the next tiny behaviour] --> G[GREEN: simplest code to pass]
  G --> F[REFACTOR: clean up with tests green]
  F --> R
```

What TDD does to design:
- Forces small interfaces (you feel pain constructing big objects in tests).
- Forces dependency injection (you need to pass fakes).
- Forces pure functions (easiest to test).
- Gives a regression suite for free.

Example micro cycle for a ledger:

```ts
test('new account has zero balance', () => {
  const ledger = new Ledger();
  const acc = ledger.open('cash');
  expect(ledger.balance(acc)).toEqual(Money.zero('INR'));
});
// GREEN: open() returns id, balance() returns zero
test('posting a transfer moves money between accounts', () => { /* ... */ });
test('rejects an unbalanced journal entry', () => { /* ... */ });
```

### 4. Property based testing

Instead of examples, state **properties that must always hold**, and let the library generate hundreds of random inputs and **shrink** failures to the smallest counterexample.

```ts
import fc from 'fast-check';

const money = fc.bigInt({ min: 0n, max: 10_000_000n }).map(n => Money.of(n, 'INR'));

test('allocate never loses or creates money', () => {
  fc.assert(fc.property(money, fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 1, maxLength: 10 }), (m, ratios) => {
    const parts = m.allocate(ratios);
    const sum = parts.reduce((a, b) => a.add(b), Money.zero('INR'));
    return sum.equals(m);
  }));
});

test('encode then decode cursor is identity', () => {
  fc.assert(fc.property(fc.date(), fc.uuid(), (d, id) => {
    const c = decodeCursor(encodeCursor({ c: d.toISOString(), i: id }));
    return c.c === d.toISOString() && c.i === id;
  }));
});
```

Great properties: round trips (encode/decode, serialize/parse), invariants (sum of ledger is zero, balance never negative), idempotence (`f(f(x)) == f(x)`), equivalence with a simple model (your LRU cache vs a naive array implementation), commutativity.

**Model based testing** (fast-check `commands`): generate random sequences of operations against your system and a simple reference model, compare after each step. This finds bugs in state machines, caches, and concurrent structures that example tests miss.

### 5. Contract tests

Two kinds:
- **Port contract tests** (week 12): one test suite, run against every adapter of a port (in-memory fake and Postgres). Guarantees your fake does not lie.
- **Consumer driven contracts** (Pact): service A records what it expects from service B's API; B's CI verifies it. Important in microservices (week 38).

### 6. Integration tests with real infrastructure

```ts
import { PostgreSqlContainer } from '@testcontainers/postgresql';

let container: StartedPostgreSqlContainer;
beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16').start();
  await migrate(container.getConnectionUri());
}, 60_000);
afterAll(() => container.stop());

beforeEach(async () => { await truncateAll(); }); // or wrap each test in a transaction and roll back
```

Speed tricks: one container per test run (not per test), transaction rollback per test, template databases (`CREATE DATABASE test_x TEMPLATE migrated`), run files in parallel with separate schemas.

### 7. What to test in each layer

| Layer | Test type | Doubles |
|---|---|---|
| Domain (entities, VOs, policies) | Unit + property | None |
| Use cases | Unit or integration | Fakes for ports |
| Adapters (repos, gateways) | Integration (real DB, sandbox APIs, or recorded HTTP) | Real infra in containers |
| HTTP API | API tests (supertest or `app.request()`) | Fakes or real DB |
| Critical journeys | E2E (Playwright) | Staging env |

### 8. Test quality

- Name tests as behaviour specs: `rejects booking when room already booked for overlapping dates`.
- Arrange, Act, Assert with one reason to fail.
- Deterministic: inject clocks, random seeds, IDs. No `sleep()`.
- Mutation testing (Stryker) measures whether tests catch injected bugs, a better signal than coverage %.

## Drills

1. Classify 10 tests from an old project by type and double used. Rewrite 2 mock heavy tests with fakes.
2. Write 5 properties for code you already wrote (Money from week 1, LRU from your head, cursor encoding).
3. Do a 45 minute TDD kata: String Calculator or Bowling Game, committing on every green.

## POC: TDD Double Entry Ledger

### Problem

Build a ledger service, the core of any payments, wallet, or accounting system, with TDD from the first line and property tests for its invariants.

### Double entry in one paragraph

Every money movement is a **journal entry** with two or more **postings**. Each posting debits or credits an **account**. For every entry, total debits equal total credits. Therefore the sum of all account balances (with sign) is always zero. Money is never created or destroyed, only moved. Balances are derived from postings, never edited directly.

### Requirements

Functional:
- Open accounts with type (asset, liability, revenue, expense, equity) and currency.
- Post journal entries (atomic, balanced, same currency per entry, idempotent by external reference).
- Get balance of an account at any point in time (as of timestamp).
- Account statement with cursor pagination.
- Reverse an entry (never delete: post a compensating entry).
- Optional per account rule: cannot go negative (for wallet accounts).

Non functional:
- Invariant tests with fast-check: random sequences of transfers never break "sum of all balances = 0" and never make a no-overdraft account negative.
- Port contract tests: in-memory and Postgres adapters pass the same suite.
- Concurrency: 1,000 parallel transfers from the same wallet never overdraw it (Postgres row locks or a conditional update).

### Database design

```sql
CREATE TABLE ledger_accounts (
  id              text PRIMARY KEY,
  code            text NOT NULL UNIQUE,                 -- e.g. "user:usr_123:wallet"
  type            text NOT NULL CHECK (type IN ('asset','liability','revenue','expense','equity')),
  currency        char(3) NOT NULL,
  allow_negative  boolean NOT NULL DEFAULT true,
  balance_minor   bigint NOT NULL DEFAULT 0,            -- cached running balance, updated in the same tx
  version         bigint NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE journal_entries (
  id            text PRIMARY KEY,
  external_ref  text UNIQUE,                            -- idempotency
  description   text NOT NULL,
  reverses_id   text REFERENCES journal_entries(id),
  posted_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE postings (
  id            bigserial PRIMARY KEY,
  entry_id      text NOT NULL REFERENCES journal_entries(id),
  account_id    text NOT NULL REFERENCES ledger_accounts(id),
  amount_minor  bigint NOT NULL CHECK (amount_minor <> 0),  -- positive = debit, negative = credit
  currency      char(3) NOT NULL
);
CREATE INDEX ON postings (account_id, id);
CREATE INDEX ON postings (entry_id);
```

Balance check for an entry happens in the application inside the transaction (sum of `amount_minor` = 0). For extra safety, a deferred constraint trigger can verify it at commit. Discuss both in your README.

```mermaid
erDiagram
  LEDGER_ACCOUNTS ||--o{ POSTINGS : "has"
  JOURNAL_ENTRIES ||--|{ POSTINGS : "contains (>= 2)"
  JOURNAL_ENTRIES ||--o| JOURNAL_ENTRIES : "reverses"
```

### Milestones

1. TDD the domain: `JournalEntry` validation, `Ledger` with in-memory store.
2. Property tests: conservation of money, no-overdraft, reversal restores balances.
3. Postgres adapter with Testcontainers + contract tests.
4. Concurrency test with 1,000 parallel transfers (`SELECT ... FOR UPDATE` on account rows, locked in a consistent order to avoid deadlocks).
5. Statement API with cursor pagination.

### Acceptance criteria

- [ ] Every commit in the git log was made with green tests (TDD discipline, check via CI history).
- [ ] fast-check runs 1,000 random command sequences without violating invariants.
- [ ] Parallel transfer test: final wallet balance is never negative and equals the expected value.
- [ ] Posting the same `external_ref` twice creates one entry.

### Stretch goals

- Mutation test the domain with Stryker, aim for 85%+ mutation score.
- Add multi currency with explicit FX accounts.

## Interview questions

1. Mocks vs fakes: when do you use each? What goes wrong with too many mocks?
2. What is property based testing? Give three good properties for a real system.
3. How does TDD influence design?
4. How do you run integration tests against a real database without making the suite slow?
5. Explain double entry bookkeeping and why ledgers are append only.

## Common mistakes

- Tests coupled to implementation (asserting private calls).
- Shared mutable fixtures between tests causing order dependency.
- Mocking the database in tests for code whose correctness depends on the database (constraints, locks).
- Coverage as a goal.

## Rabbit hole

**Core**
- Martin Fowler, Mocks Aren't Stubs: https://martinfowler.com/articles/mocksArentStubs.html
- Kent C. Dodds, The Testing Trophy: https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications
- fast-check docs: https://fast-check.dev

**Go deeper**
- Martin Fowler, The Practical Test Pyramid: https://martinfowler.com/articles/practical-test-pyramid.html
- Testcontainers for Node: https://node.testcontainers.org
- Pact contract testing: https://docs.pact.io
- Modern Treasury, Accounting for developers: https://www.moderntreasury.com/journal/accounting-for-developers-part-i
- Square, Books: an immutable double-entry accounting database service: https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/
- Test Driven Development: By Example, Kent Beck (book)

**Watch**
- Ian Cooper, TDD, Where Did It All Go Wrong (video): https://www.youtube.com/watch?v=EZ05e7EMOLM

## Done checklist

- [ ] Test inventory of an old project
- [ ] Ledger built test first with property and contract tests
- [ ] Concurrency test green
- [ ] Journal entry written
