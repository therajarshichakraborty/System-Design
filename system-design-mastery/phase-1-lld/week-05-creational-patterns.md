# Week 05: Creational Patterns

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

Creational patterns control **how objects come into existence**. They decouple "what I need" from "how it is built", which is exactly what you need when the concrete class depends on config, environment, tenant, or input. They also show up in every LLD interview ("how would you create different vehicle types?").

![Design patterns map](../assets/images/design-patterns-map.png)

## Learning outcomes

- Implement Singleton, Factory Method, Abstract Factory, Builder, Prototype, and Object Pool in idiomatic TypeScript.
- Know the JS/TS specific versions (ES modules as singletons, factory functions, fluent builders with types that track required fields).
- Choose the right pattern from the problem shape, and know when a plain function is better.

## Concepts

### 1. Singleton

**Intent:** exactly one instance, globally accessible.

```ts
class Config {
  static #instance: Config | null = null;
  private constructor(readonly values: Readonly<Record<string, string>>) {}
  static get(): Config {
    return (this.#instance ??= new Config(Object.freeze({ ...process.env } as Record<string, string>)));
  }
}
```

**In Node/Bun, an ES module is already a singleton** (modules are cached after first import):

```ts
// db.ts
export const db = createPool(process.env.DATABASE_URL!); // one pool per process
```

**Why Singleton is often an anti pattern:**
- Hidden global state, hidden dependencies (callers do not declare they need it).
- Hard to test (cannot swap without module mocking).
- "One per process" is not "one per system": with 4 replicas you have 4 singletons. Never use it for things that must be globally unique (counters, locks).

**Correct uses:** connection pools, loggers, config, metrics registries. Even then, prefer creating once in the composition root and **injecting** it.

Next.js gotcha: in dev mode hot reload re-evaluates modules, creating many DB clients. The known fix stores the instance on `globalThis` in development.

### 2. Factory Method

**Intent:** let subclasses or a function decide which concrete class to instantiate.

```ts
interface Notifier { send(to: string, msg: string): Promise<void> }
class EmailNotifier implements Notifier { async send(to: string, msg: string) { /* ... */ } }
class SmsNotifier implements Notifier { async send(to: string, msg: string) { /* ... */ } }
class PushNotifier implements Notifier { async send(to: string, msg: string) { /* ... */ } }

// Simple factory with a registry (OCP friendly)
type Channel = 'email' | 'sms' | 'push';
const registry: Record<Channel, () => Notifier> = {
  email: () => new EmailNotifier(),
  sms: () => new SmsNotifier(),
  push: () => new PushNotifier(),
};
export const createNotifier = (c: Channel): Notifier => registry[c]();
```

The classic GoF version uses an abstract creator class with an abstract `createX()` method overridden by subclasses. In TS, a function or a registry map is usually cleaner.

### 3. Abstract Factory

**Intent:** create **families** of related objects that must be used together.

```ts
interface Button { render(): string }
interface Modal { render(): string }
interface UIKit { button(label: string): Button; modal(title: string): Modal }

class DarkKit implements UIKit { button(l: string) { return { render: () => `<btn class="dark">${l}</btn>` }; } modal(t: string) { return { render: () => `<modal class="dark">${t}</modal>` }; } }
class LightKit implements UIKit { /* ... */ }
```

Backend example: a `CloudProvider` factory that produces a matching `BlobStore`, `Queue`, and `SecretStore` (all AWS or all GCP or all local for tests). The point is consistency: you never mix an S3 store with a GCP Pub/Sub queue by accident.

### 4. Builder

**Intent:** construct a complex object step by step, especially with many optional parts, and validate at the end.

```ts
class EmailMessage {
  private constructor(
    readonly to: string[], readonly subject: string, readonly html: string,
    readonly cc: string[], readonly attachments: Attachment[], readonly tags: Record<string, string>,
  ) {}

  static builder() { return new EmailBuilder(); }
  /** @internal */ static create(b: EmailBuilderState) { return new EmailMessage(b.to, b.subject!, b.html!, b.cc, b.attachments, b.tags); }
}

class EmailBuilder {
  private s: EmailBuilderState = { to: [], cc: [], attachments: [], tags: {} };
  to(addr: string) { this.s.to.push(addr); return this; }
  cc(addr: string) { this.s.cc.push(addr); return this; }
  subject(v: string) { this.s.subject = v; return this; }
  html(v: string) { this.s.html = v; return this; }
  attach(a: Attachment) { this.s.attachments.push(a); return this; }
  tag(k: string, v: string) { this.s.tags[k] = v; return this; }
  build(): EmailMessage {
    if (!this.s.to.length) throw new Error('at least one recipient');
    if (!this.s.subject || !this.s.html) throw new Error('subject and html required');
    return EmailMessage.create(this.s);
  }
}
```

**Type-state builder** (advanced, shows off TS): track required fields in the type so `build()` only exists when they are set.

```ts
type Req = { to: boolean; subject: boolean };
class TypedBuilder<S extends Req = { to: false; subject: false }> {
  constructor(private data: Partial<{ to: string; subject: string; body: string }> = {}) {}
  to(v: string) { return new TypedBuilder<S & { to: true }>({ ...this.data, to: v }); }
  subject(v: string) { return new TypedBuilder<S & { subject: true }>({ ...this.data, subject: v }); }
  body(v: string) { return new TypedBuilder<S>({ ...this.data, body: v }); }
  build(this: TypedBuilder<{ to: true; subject: true }>) { return this.data as { to: string; subject: string; body?: string }; }
}
// new TypedBuilder().to('a').build() -> compile error: subject missing
```

Real world builders you already use: Drizzle and Knex query builders, Zod schemas, `new URL()` + `searchParams`, AI SDK message arrays.

### 5. Prototype

**Intent:** create new objects by cloning an existing configured instance.

```ts
interface Cloneable<T> { clone(): T }
class ReportTemplate implements Cloneable<ReportTemplate> {
  constructor(public sections: string[], public styles: Record<string, string>) {}
  clone() { return new ReportTemplate([...this.sections], { ...this.styles }); }
}
```

In JS: `structuredClone(obj)` performs a deep clone for plain data (not class instances with methods or functions). JS's own object model is prototype based (`Object.create(proto)`), which is worth understanding.

Deep vs shallow copy is the classic bug: a shallow clone shares nested arrays, so mutating the clone mutates the original.

### 6. Object Pool

**Intent:** reuse expensive objects (connections, workers, buffers) instead of creating and destroying them.

```ts
export class Pool<T> {
  private idle: T[] = [];
  private waiters: ((r: T) => void)[] = [];
  private size = 0;

  constructor(private create: () => Promise<T>, private max: number, private validate: (r: T) => boolean = () => true) {}

  async acquire(timeoutMs = 5_000): Promise<T> {
    while (this.idle.length) {
      const r = this.idle.pop()!;
      if (this.validate(r)) return r;
      this.size--; // drop broken resource
    }
    if (this.size < this.max) { this.size++; return this.create(); }
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter(w => w !== resolve);
        reject(new Error('pool acquire timeout'));
      }, timeoutMs);
      this.waiters.push((r) => { clearTimeout(t); resolve(r); });
    });
  }

  release(r: T) {
    const next = this.waiters.shift();
    if (next) next(r); else this.idle.push(r);
  }
}
```

This is exactly what `pg.Pool` does. HLD link: the pool size times the number of app instances must stay under the database's `max_connections`. That is why PgBouncer and Neon's pooler exist.

### 7. Choosing

| Problem shape | Pattern |
|---|---|
| Need one shared instance | Module export, injected (Singleton only if you must) |
| Concrete type chosen at runtime from input or config | Factory (function or registry) |
| Families of objects that must match | Abstract Factory |
| Many optional parameters, validation across fields | Builder |
| Copying a configured object is cheaper than building it | Prototype |
| Expensive resource, bounded concurrency | Object Pool |

## Drills

1. Implement each pattern from memory in under 10 minutes each.
2. Find each pattern in a library you use (Drizzle, Hono, Zod, pg, Next.js) and write one line per find.
3. Explain why `export const db = ...` behaves differently in serverless functions vs a long running server.

## POC: `notify-kit`

### Problem

A notification module for a SaaS: send transactional messages (OTP, invoice ready, PR review done) over email, SMS, push, and Slack, using per tenant provider configuration.

### Requirements

Functional:
- `NotificationBuilder` to compose a message: recipient(s), template id, variables, channel preferences in priority order, idempotency key, schedule time.
- `ChannelFactory` returns a `ChannelSender` for a channel and tenant config (for example tenant A uses Resend for email, tenant B uses SMTP).
- Abstract Factory `ProviderSuite` per environment: `ProdSuite` (real providers), `LocalSuite` (console + file outbox), `TestSuite` (in-memory spies).
- A connection Pool for the SMTP sender (max 5) to show pooling.
- Fallback: if the first channel fails, try the next channel in the preference list.

Non functional:
- Adding a new channel (WhatsApp) touches no existing sender.
- Same idempotency key never sends twice (in-memory store for now; Redis in HLD).

### Design

```mermaid
classDiagram
  class NotificationBuilder { +to() +template() +vars() +channels() +idempotencyKey() +build() Notification }
  class Notification { <<value object>> }
  class NotificationService { +send(n: Notification) Promise~DeliveryReport~ }
  class ProviderSuite { <<interface>> +email() EmailProvider +sms() SmsProvider +push() PushProvider }
  class ChannelFactory { +create(channel, tenantCfg) ChannelSender }
  class ChannelSender { <<interface>> +send(n) Promise~Result~ }
  class SmtpPool
  NotificationService --> ChannelFactory
  ChannelFactory --> ProviderSuite
  NotificationService --> ChannelSender
  ChannelSender <|.. EmailSender
  ChannelSender <|.. SmsSender
  ChannelSender <|.. SlackSender
  EmailSender --> SmtpPool
```

### Database design (for when you persist it)

```sql
CREATE TABLE notifications (
  id               text PRIMARY KEY,                 -- ntf_<ulid>
  tenant_id        text NOT NULL,
  idempotency_key  text NOT NULL,
  template_id      text NOT NULL,
  payload          jsonb NOT NULL,
  status           text NOT NULL CHECK (status IN ('queued','sent','failed','skipped')),
  scheduled_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)               -- dedupe at the database level
);

CREATE TABLE notification_attempts (
  id               bigserial PRIMARY KEY,
  notification_id  text NOT NULL REFERENCES notifications(id),
  channel          text NOT NULL,
  provider         text NOT NULL,
  status           text NOT NULL,
  error            text,
  attempted_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notification_attempts (notification_id);
```

### Milestones

1. Builder with validation and a type-state variant.
2. Channel factory + three senders + suites (local/test).
3. Fallback chain + idempotency.
4. SMTP pool with a fake slow server, benchmark pooled vs unpooled for 500 messages.

### Acceptance criteria

- [ ] `build()` without recipient fails at compile time (type-state builder) or runtime (simple builder).
- [ ] Switching from LocalSuite to TestSuite changes one line in the composition root.
- [ ] Email failure falls back to SMS; report shows both attempts.
- [ ] Pool never exceeds 5 concurrent SMTP connections (assert in test).

### Stretch goals

- Rate limit per tenant per channel (preview of week 23).
- Template rendering with a Strategy (Handlebars vs React Email).

## Interview questions

1. Why is Singleton considered harmful? When is it acceptable?
2. Factory Method vs Abstract Factory: what is the difference in one sentence?
3. When does a Builder make sense over an options object parameter?
4. Shallow vs deep clone: show a bug caused by a shallow clone.
5. How do you size a DB connection pool when you run 10 app instances?

## Common mistakes

- Singletons for per request data.
- Factories with giant switches (use a registry map).
- Builders for objects with 2 fields.
- Unbounded pools, or pools without acquire timeouts.

## Rabbit hole

**Core**
- Refactoring Guru, creational patterns (with TypeScript examples): https://refactoring.guru/design-patterns/creational-patterns
- patterns.dev (JS specific patterns, singleton and factory pages): https://www.patterns.dev

**Go deeper**
- node-postgres pooling docs: https://node-postgres.com/features/pooling
- PgBouncer, why connection pooling exists: https://www.pgbouncer.org/
- MDN structuredClone: https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone
- MDN Inheritance and the prototype chain: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Inheritance_and_the_prototype_chain
- Design Patterns: Elements of Reusable Object-Oriented Software, Gang of Four (book)

**Watch**
- Christopher Okhravi, Design Patterns playlist (Factory, Abstract Factory, Builder) (video): https://www.youtube.com/@ChristopherOkhravi

## Done checklist

- [ ] All 6 patterns implemented from memory
- [ ] Patterns found in 3 real libraries
- [ ] `notify-kit` with builder, factories, suites, pool, fallback
- [ ] Journal entry written
