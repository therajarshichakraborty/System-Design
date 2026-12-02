# Week 08: Behavioral Patterns Part 1 (Strategy, Observer, Command, Template Method)

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

Behavioral patterns are about how objects distribute work and communicate. Strategy is the most used pattern in LLD interviews (pricing, assignment, routing). Observer is the seed of event driven architecture, pub/sub, and webhooks. Command gives you undo/redo, job queues, and audit logs. Template Method gives you frameworks with hook points.

## Learning outcomes

- Implement Strategy, Observer, Command, and Template Method in TS, both class based and function based.
- Build undo/redo with Command and know its limits.
- Build a type safe event emitter.
- Recognize these patterns in system design: strategies become config, observers become pub/sub, commands become queue messages.

## Concepts

### 1. Strategy

**Intent:** define a family of algorithms, encapsulate each, make them interchangeable at runtime.

```ts
interface SurgePricing { multiplier(ctx: { demand: number; supply: number; hour: number }): number }

const noSurge: SurgePricing = { multiplier: () => 1 };
const demandSupply: SurgePricing = {
  multiplier: ({ demand, supply }) => Math.min(3, Math.max(1, demand / Math.max(supply, 1))),
};
const peakHours: SurgePricing = { multiplier: ({ hour }) => (hour >= 8 && hour <= 10) || (hour >= 18 && hour <= 21) ? 1.5 : 1 };

class FareCalculator {
  constructor(private surge: SurgePricing) {}
  setSurge(s: SurgePricing) { this.surge = s; }
  fare(base: Money, ctx: SurgeContext) { return base.multiply(this.surge.multiplier(ctx), 'HALF_UP'); }
}
```

In TS, a strategy is often just a function type: `type Comparator<T> = (a: T, b: T) => number`. `Array.prototype.sort(comparator)` is the Strategy pattern.

Strategy replaces conditionals on "how". Combined with a registry (week 5 factory) it gives OCP. At system scale: strategies selected by feature flags or per tenant config.

### 2. Observer

**Intent:** one to many dependency; when the subject changes, observers are notified.

Type safe event emitter (you will reuse this):

```ts
type Listener<T> = (payload: T) => void | Promise<void>;

export class TypedEmitter<Events extends Record<string, unknown>> {
  private listeners: { [K in keyof Events]?: Set<Listener<Events[K]>> } = {};

  on<K extends keyof Events>(event: K, fn: Listener<Events[K]>): () => void {
    (this.listeners[event] ??= new Set()).add(fn);
    return () => this.listeners[event]?.delete(fn); // unsubscribe handle
  }

  async emit<K extends keyof Events>(event: K, payload: Events[K]): Promise<void> {
    const fns = [...(this.listeners[event] ?? [])];
    const results = await Promise.allSettled(fns.map(fn => fn(payload)));
    for (const r of results) if (r.status === 'rejected') console.error(`listener for ${String(event)} failed`, r.reason);
  }
}

type OrderEvents = {
  'order.placed': { orderId: string; total: number };
  'order.cancelled': { orderId: string; reason: string };
};
const bus = new TypedEmitter<OrderEvents>();
bus.on('order.placed', ({ orderId }) => console.log('send receipt', orderId));
```

Design decisions every observer implementation must make (and every pub/sub system in HLD):

| Decision | Options |
|---|---|
| Sync or async delivery? | Sync blocks the subject; async needs error handling |
| Does one failing observer affect others? | Isolate with `allSettled` |
| Ordering guarantees? | Registration order vs none |
| Push or pull? | Send full payload vs "something changed, come fetch" |
| Memory leaks | Always return an unsubscribe function |
| Delivery guarantee | In process: at most once (lost on crash). Need durability? Use an outbox + queue (week 36) |

Observer vs Pub/Sub: in Observer, the subject knows its observers directly. In Pub/Sub, a broker sits in between, and publishers and subscribers do not know each other. Node's `EventEmitter`, DOM events, RxJS, React state subscriptions, and webhooks are all variants.

### 3. Command

**Intent:** encapsulate a request as an object, enabling queuing, logging, undo, and redo.

```ts
interface Command {
  readonly label: string;
  execute(): void;
  undo(): void;
}

class InsertText implements Command {
  readonly label = 'insert';
  constructor(private doc: TextDocument, private pos: number, private text: string) {}
  execute() { this.doc.insert(this.pos, this.text); }
  undo() { this.doc.delete(this.pos, this.text.length); }
}

class DeleteText implements Command {
  readonly label = 'delete';
  private removed = '';
  constructor(private doc: TextDocument, private pos: number, private len: number) {}
  execute() { this.removed = this.doc.slice(this.pos, this.pos + this.len); this.doc.delete(this.pos, this.len); }
  undo() { this.doc.insert(this.pos, this.removed); }
}

class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  run(c: Command) { c.execute(); this.undoStack.push(c); this.redoStack = []; }
  undo() { const c = this.undoStack.pop(); if (c) { c.undo(); this.redoStack.push(c); } }
  redo() { const c = this.redoStack.pop(); if (c) { c.execute(); this.undoStack.push(c); } }
}
```

Variants and real uses:
- **Macro command:** a composite of commands (week 7 + this week).
- **Command queue:** commands serialized to JSON become **jobs** in a queue (BullMQ, week 37). That is Command at system scale.
- **Audit log / event sourcing:** store every command or resulting event; replay to rebuild state (week 38).
- **CQRS:** the "C" is literally commands.

Undo design alternatives: inverse operations (above), snapshots (Memento, week 9), or persistent data structures. Collaborative editors need operational transforms or CRDTs because two users' commands interleave (week 34).

### 4. Template Method

**Intent:** define the skeleton of an algorithm in a base class; subclasses override specific steps.

```ts
abstract class DataImporter<Row> {
  // the template method: final in spirit, do not override
  async run(source: string): Promise<ImportReport> {
    const raw = await this.read(source);
    const rows = this.parse(raw);
    const valid: Row[] = [], errors: string[] = [];
    for (const r of rows) { const v = this.validate(r); v.ok ? valid.push(v.value) : errors.push(v.error); }
    await this.beforeSave?.(valid);   // optional hook
    await this.save(valid);
    return { imported: valid.length, errors };
  }
  protected abstract read(source: string): Promise<string>;
  protected abstract parse(raw: string): unknown[];
  protected abstract validate(r: unknown): Result<Row, string>;
  protected abstract save(rows: Row[]): Promise<void>;
  protected beforeSave?(rows: Row[]): Promise<void>;
}

class CsvUserImporter extends DataImporter<User> { /* implement steps */ }
```

Template Method uses inheritance; Strategy uses composition. Modern preference: Strategy (pass the steps as an object of functions) unless the base class is a framework designed for extension. Frameworks everywhere use Template Method: React class lifecycle methods, test runners (`beforeEach`), Next.js conventions.

### 5. Pattern combos you will use

```mermaid
flowchart LR
  UI[User action] --> CMD[Command object]
  CMD --> H[History: undo/redo]
  CMD --> EXEC[execute]
  EXEC --> DOC[Document model]
  DOC -- emits change --> OBS[Observers: renderer, autosave, word count]
  EXEC --> STRAT[Strategy: spell check, formatting]
```

## Drills

1. Implement each of the four patterns twice: class based and function based.
2. Add `once()`, `off()`, and wildcard (`order.*`) support to the typed emitter.
3. Write a macro command and make undo of a macro atomic.
4. Find Template Method in a framework you use and explain the hooks.

## POC: Text Editor Core + Pricing Engine

### Part A: Text editor core

Requirements:
- `TextDocument` (piece table or simple string; start simple) with insert, delete, replace, and cursor/selection.
- Commands: insert, delete, replace, bold/italic ranges (style spans), find and replace all (macro).
- Unlimited undo/redo, with **coalescing**: typing "hello" quickly becomes one undo step (merge consecutive inserts within 500 ms).
- Observers: word count, autosave (debounced 1 s), and an "outline" observer for markdown headings.
- A CLI or tiny web UI to type and test.

### Part B: Pricing engine

Requirements:
- Strategy for base pricing: flat, tiered (volume tiers), per seat.
- Template Method for invoice generation: `collectUsage -> applyBasePrice -> applyDiscounts -> applyTax -> round`.
- Strategies are selected per plan from config (JSON): `{ "plan": "pro", "pricing": "per_seat", "discounts": ["annual_15"] }`.

### Database design (Part B)

```sql
CREATE TABLE plans (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  pricing_kind  text NOT NULL CHECK (pricing_kind IN ('flat','tiered','per_seat')),
  config        jsonb NOT NULL,              -- tiers, per seat price, etc.
  active        boolean NOT NULL DEFAULT true
);

CREATE TABLE subscriptions (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  plan_id     text NOT NULL REFERENCES plans(id),
  seats       int  NOT NULL CHECK (seats > 0),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz,
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX ON subscriptions (tenant_id);
```

Validate `config` against a zod schema per `pricing_kind` when loading (jsonb is flexible, so the app enforces shape).

### Milestones

1. Document model + insert/delete commands + undo/redo.
2. Coalescing + macro find/replace + style spans.
3. Observers with debounced autosave.
4. Pricing strategies + template method invoice + config driven selection.

### Acceptance criteria

- [ ] Typing "hello world" then undo removes it in 1 or 2 steps (coalesced), not 11.
- [ ] Undo after find and replace all restores every occurrence in one step.
- [ ] A crashing observer does not break typing.
- [ ] Adding a "usage based" pricing strategy needs no edit to the invoice template.

### Stretch goals

- Replace the string with a piece table and benchmark inserts in a 10 MB document.
- Persist command history to IndexedDB or SQLite and replay on reload.

## Interview questions

1. Strategy vs State (preview of week 9): structurally identical, so what is the difference?
2. Observer vs Pub/Sub. What changes when you go across processes?
3. How would you implement undo/redo? What changes for collaborative editing?
4. Template Method vs Strategy: when do you pick each?
5. How can observers cause memory leaks in long running Node processes?

## Common mistakes

- Strategy selected by a switch inside the context (defeats the point).
- Observers that throw and break the subject.
- Commands that capture mutable references, so undo restores the wrong state.
- Deep Template Method hierarchies.

## Rabbit hole

**Core**
- Refactoring Guru behavioral patterns: https://refactoring.guru/design-patterns/behavioral-patterns
- Game Programming Patterns, Command and Observer chapters: https://gameprogrammingpatterns.com/command.html and https://gameprogrammingpatterns.com/observer.html

**Go deeper**
- Node.js EventEmitter docs: https://nodejs.org/api/events.html
- Text editor data structures (piece table) explained: https://code.visualstudio.com/blogs/2018/03/23/text-buffer-reimplementation
- RxJS overview (Observer at scale): https://rxjs.dev/guide/overview

**Watch**
- Christopher Okhravi, Strategy and Observer episodes (video): https://www.youtube.com/@ChristopherOkhravi

## Done checklist

- [ ] All four patterns in class and function form
- [ ] Editor with coalesced undo, macros, observers
- [ ] Config driven pricing engine
- [ ] Journal entry written
