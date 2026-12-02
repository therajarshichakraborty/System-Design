# Week 09: Behavioral Patterns Part 2 (State, Chain of Responsibility, Iterator, Mediator, Memento, Visitor)

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

State is the pattern behind every machine coding favourite: vending machine, elevator, ATM, order lifecycle, traffic light. Chain of Responsibility is how every web framework's middleware and every validation pipeline works. Iterator, Mediator, Memento, and Visitor round out your toolbox and show up in compilers, chat rooms, editors, and async streams.

## Learning outcomes

- Implement explicit state machines with the State pattern and with transition tables, and know when to use each.
- Build a middleware chain like Koa/Hono with `next()`.
- Use iterators and async generators idiomatically in TS.
- Apply Mediator to tame many-to-many communication.
- Use Memento for snapshots and Visitor for operations over ASTs.

## Concepts

### 1. State

**Intent:** an object changes behaviour when its internal state changes; it appears to change its class.

Vending machine with the State pattern:

```ts
interface VendingState {
  insertCoin(m: VendingMachine, amount: number): void;
  selectItem(m: VendingMachine, code: string): void;
  dispense(m: VendingMachine): void;
  cancel(m: VendingMachine): void;
}

class Idle implements VendingState {
  insertCoin(m: VendingMachine, amt: number) { m.addBalance(amt); m.setState(new HasMoney()); }
  selectItem() { throw new Error('Insert money first'); }
  dispense() { throw new Error('Nothing to dispense'); }
  cancel() {}
}

class HasMoney implements VendingState {
  insertCoin(m: VendingMachine, amt: number) { m.addBalance(amt); }
  selectItem(m: VendingMachine, code: string) {
    const item = m.inventory.get(code);
    if (!item || item.qty === 0) throw new Error('Sold out');
    if (m.balance < item.price) throw new Error(`Insert ${item.price - m.balance} more`);
    m.select(code); m.setState(new Dispensing());
  }
  dispense() { throw new Error('Select an item'); }
  cancel(m: VendingMachine) { m.refundAll(); m.setState(new Idle()); }
}

class Dispensing implements VendingState { /* dispense -> give change -> Idle */ }
class OutOfService implements VendingState { /* everything throws except maintenance */ }
```

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> HasMoney: insertCoin
  HasMoney --> HasMoney: insertCoin
  HasMoney --> Dispensing: selectItem [balance >= price]
  HasMoney --> Idle: cancel / refund
  Dispensing --> Idle: dispense / give change
  Idle --> OutOfService: fault
  OutOfService --> Idle: repaired
```

Alternative: **transition table** (data driven), often better for backend entities:

```ts
type OrderStatus = 'created' | 'paid' | 'packed' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';
type OrderEvent = 'pay' | 'pack' | 'ship' | 'deliver' | 'cancel' | 'refund';

const transitions: Record<OrderStatus, Partial<Record<OrderEvent, OrderStatus>>> = {
  created:   { pay: 'paid', cancel: 'cancelled' },
  paid:      { pack: 'packed', cancel: 'cancelled', refund: 'refunded' },
  packed:    { ship: 'shipped' },
  shipped:   { deliver: 'delivered' },
  delivered: { refund: 'refunded' },
  cancelled: {}, refunded: {},
};

function next(s: OrderStatus, e: OrderEvent): Result<OrderStatus, string> {
  const to = transitions[s][e];
  return to ? Ok(to) : Err(`Cannot ${e} when ${s}`);
}
```

| Approach | Best when |
|---|---|
| State pattern (classes) | Behaviour per state differs a lot (many methods, side effects) |
| Transition table | Mostly "is this transition allowed" + hooks; easy to visualize and persist |
| Library (XState) | Complex nested/parallel states, UI flows |

In the database, enforce it too: `CHECK (status IN (...))`, and do transitions with a guarded update so concurrent requests cannot both succeed:

```sql
UPDATE orders SET status = 'shipped', version = version + 1
WHERE id = $1 AND status = 'packed'
RETURNING *;
-- 0 rows returned means invalid transition or someone else won the race
```

State vs Strategy: same structure. Strategy is chosen by the client and rarely changes; State changes itself as a result of operations.

### 2. Chain of Responsibility

**Intent:** pass a request along a chain of handlers; each handles it or passes it on.

Koa/Hono style middleware with `next()` (an "onion"):

```ts
type Ctx = { req: Request; state: Record<string, unknown>; res?: Response };
type Middleware = (ctx: Ctx, next: () => Promise<void>) => Promise<void>;

export function compose(mw: Middleware[]) {
  return (ctx: Ctx) => {
    let index = -1;
    const dispatch = (i: number): Promise<void> => {
      if (i <= index) return Promise.reject(new Error('next() called twice'));
      index = i;
      const fn = mw[i];
      return fn ? fn(ctx, () => dispatch(i + 1)) : Promise.resolve();
    };
    return dispatch(0);
  };
}

const timing: Middleware = async (ctx, next) => { const t = Date.now(); await next(); ctx.state.ms = Date.now() - t; };
const auth: Middleware = async (ctx, next) => {
  if (!ctx.req.headers.get('authorization')) { ctx.res = new Response('Unauthorized', { status: 401 }); return; } // short circuit
  await next();
};
```

```mermaid
flowchart LR
  R[Request] --> T1[timing before] --> A1[auth] --> RL[rate limit] --> H[handler]
  H --> RL2[rate limit after] --> A2[auth after] --> T2[timing after] --> S[Response]
```

Other uses: approval workflows (manager -> director -> CFO by amount), validation pipelines, support ticket escalation, logging levels, exception handlers.

### 3. Iterator

**Intent:** traverse a collection without exposing its representation. JS has it built in.

```ts
class Paginated<T> implements AsyncIterable<T> {
  constructor(private fetchPage: (cursor?: string) => Promise<{ items: T[]; next?: string }>) {}
  async *[Symbol.asyncIterator]() {
    let cursor: string | undefined;
    do {
      const page = await this.fetchPage(cursor);
      yield* page.items;
      cursor = page.next;
    } while (cursor);
  }
}

for await (const repo of new Paginated(fetchGithubReposPage)) {
  if (repo.archived) continue;
  console.log(repo.name);
}
```

Generators are lazy: they let you process a 10 GB file or an infinite stream with constant memory. Node streams are async iterables too (week 17).

### 4. Mediator

**Intent:** centralize complex communication between objects so they do not refer to each other directly.

```ts
interface ChatRoomMediator { send(from: User, msg: string): void; join(u: User): void }
class ChatRoom implements ChatRoomMediator {
  private users = new Set<User>();
  join(u: User) { this.users.add(u); }
  send(from: User, msg: string) { for (const u of this.users) if (u !== from) u.receive(from.name, msg); }
}
```

Without a mediator, N components talking to each other create N squared connections. Air traffic control, form field dependencies in UIs, and orchestrators in sagas (week 36) are mediators. Risk: the mediator becomes a god object.

### 5. Memento

**Intent:** capture and restore an object's internal state without violating encapsulation.

```ts
class Editor {
  #text = ''; #cursor = 0;
  type(s: string) { this.#text = this.#text.slice(0, this.#cursor) + s + this.#text.slice(this.#cursor); this.#cursor += s.length; }
  save(): EditorMemento { return Object.freeze({ text: this.#text, cursor: this.#cursor, at: Date.now() }); }
  restore(m: EditorMemento) { this.#text = m.text; this.#cursor = m.cursor; }
}
type EditorMemento = Readonly<{ text: string; cursor: number; at: number }>;
```

Snapshot undo is simpler than Command undo but costs memory. Real systems mix them: event sourcing stores events (commands) plus periodic snapshots (mementos) so replay is fast (week 38).

### 6. Visitor

**Intent:** add operations to a class hierarchy without modifying it, using double dispatch.

In TS, the idiomatic version is a discriminated union plus an exhaustive handler object:

```ts
type Expr =
  | { kind: 'num'; value: number }
  | { kind: 'add'; left: Expr; right: Expr }
  | { kind: 'mul'; left: Expr; right: Expr }
  | { kind: 'neg'; expr: Expr };

type Visitor<R> = { [K in Expr['kind']]: (e: Extract<Expr, { kind: K }>, visit: (e: Expr) => R) => R };

function visit<R>(e: Expr, v: Visitor<R>): R {
  const go = (x: Expr): R => (v[x.kind] as (x: Expr, g: typeof go) => R)(x, go);
  return go(e);
}

const evaluate: Visitor<number> = {
  num: (e) => e.value,
  add: (e, go) => go(e.left) + go(e.right),
  mul: (e, go) => go(e.left) * go(e.right),
  neg: (e, go) => -go(e.expr),
};
const print: Visitor<string> = {
  num: (e) => String(e.value),
  add: (e, go) => `(${go(e.left)} + ${go(e.right)})`,
  mul: (e, go) => `${go(e.left)} * ${go(e.right)}`,
  neg: (e, go) => `-${go(e.expr)}`,
};
```

Remember the expression problem (week 2): Visitor makes adding operations easy and adding node types hard. ESLint rules, Babel plugins, and TypeScript transformers are visitors over ASTs.

## Drills

1. Draw the state diagram and implement: ATM (idle, card inserted, PIN verified, transaction, out of cash), traffic light with pedestrian button.
2. Add an "approval chain" for expense claims (amount thresholds) using Chain of Responsibility.
3. Write a generator that reads a large file line by line and yields parsed JSON records.
4. Add a `simplify` visitor (`x * 1 -> x`, `x + 0 -> x`) to the expression example.

## POC: Vending Machine + Middleware Pipeline + Expression Engine

### Part A: Vending machine (State)

- States: Idle, HasMoney, Dispensing, OutOfService, Maintenance.
- Coins and notes of fixed denominations; give change with the fewest coins using available coin inventory (greedy, then discuss when greedy fails, and use DP for correctness with limited coin counts).
- Admin operations in Maintenance: restock items, collect cash, set prices.
- Persist transitions as an audit log.

### Part B: Middleware pipeline (Chain)

- Implement `compose()` above with tests: ordering, short circuit, error propagation, `next()` called twice detection.
- Middlewares: request id, timing, error handler (maps typed errors to HTTP problem details), auth, per IP rate limit (fixed window, in memory).
- Mount it on a raw `Bun.serve` or `node:http` server with no framework.

### Part C: Expression engine (Visitor + Iterator)

- Tokenizer as a generator, recursive descent parser to the `Expr` union, visitors: evaluate, print, simplify, collect variables.

### Database design (Part A audit)

```sql
CREATE TABLE vending_events (
  id          bigserial PRIMARY KEY,
  machine_id  text NOT NULL,
  from_state  text NOT NULL,
  event       text NOT NULL,
  to_state    text NOT NULL,
  payload     jsonb NOT NULL DEFAULT '{}',
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON vending_events (machine_id, at DESC);
```

### Milestones

1. Vending machine with all states and tests for every invalid transition.
2. Change making with limited coins (DP), including the "cannot make change, refund instead" path.
3. Middleware compose + 5 middlewares on a raw server.
4. Expression engine.

### Acceptance criteria

- [ ] Every invalid event in every state throws a clear typed error (test matrix: states x events).
- [ ] With coins {1: 0, 2: 3, 5: 0} the machine refuses an item needing change of 1.
- [ ] Error thrown in the handler is converted to a problem+json response by the error middleware.
- [ ] `simplify(parse("x * 1 + 0"))` prints `x`.

### Stretch goals

- Rebuild the vending machine with XState and compare readability.
- Visualize your transition table as a Mermaid diagram generated from code.

## Interview questions

1. Design a vending machine. Walk through states, transitions, and change making.
2. State pattern vs a status enum with switch statements: trade-offs?
3. How does Express/Koa/Hono middleware work internally?
4. How would you make an order state transition safe under concurrent requests?
5. When is Visitor a good idea in TypeScript, and what is the idiomatic alternative?

## Common mistakes

- Status checks scattered across services instead of one state machine.
- Forgetting terminal states and impossible transitions.
- Middlewares that forget `await next()` (handlers silently skipped).
- Mediator that knows business rules of every colleague.

## Rabbit hole

**Core**
- Refactoring Guru State, Chain of Responsibility, Mediator, Memento, Visitor, Iterator: https://refactoring.guru/design-patterns/state
- Koa compose source (about 50 lines, read it): https://github.com/koajs/compose
- MDN Iterators and generators: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Iterators_and_generators

**Go deeper**
- XState docs (state machines and statecharts): https://stately.ai/docs
- Statecharts (David Harel's formalism, approachable site): https://statecharts.dev
- Crafting Interpreters (free book, parsers and visitors): https://craftinginterpreters.com
- Game Programming Patterns, State chapter: https://gameprogrammingpatterns.com/state.html

## Done checklist

- [ ] Vending machine with DP change making
- [ ] Middleware compose on a raw server
- [ ] Expression engine with 4 visitors
- [ ] Journal entry written
