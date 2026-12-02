# Week 04: SOLID Part 2 (ISP, DIP) and Core Design Principles

> Phase 1: Low Level Design | Block A: Foundations | 12 to 15 hours

## Why this week matters

Dependency Inversion is the single most important idea for backend architecture. It is what lets you swap Postgres for an in-memory fake in tests, Stripe for Razorpay, OpenAI for Anthropic. Clean and hexagonal architecture (week 12) are just DIP applied at the system level. This week you also learn the principles that keep design honest: coupling, cohesion, DRY, KISS, YAGNI, and the Law of Demeter.

## Learning outcomes

- Apply ISP by designing role interfaces owned by clients.
- Apply DIP so that business logic depends on abstractions it owns, never on infrastructure.
- Implement dependency injection manually (composition root) and with a container, and argue for one.
- Measure and reason about coupling and cohesion.
- Apply DRY correctly (knowledge, not code), plus KISS, YAGNI, Law of Demeter, and the principle of least astonishment.

## Concepts

### 1. ISP: Interface Segregation Principle

> Clients should not be forced to depend on methods they do not use.

```ts
// Fat interface
interface Worker {
  work(): void;
  eat(): void;
  attendMeeting(): void;
  getPaid(): void;
}
// A Robot worker has to stub eat() and getPaid(). LSP violations follow.

// Role interfaces, defined by what each client needs
interface Workable { work(): void }
interface Payable { getPaid(): void }
interface Feedable { eat(): void }

class Human implements Workable, Payable, Feedable { /* ... */ }
class Robot implements Workable { /* ... */ }
```

In TS, structural typing makes ISP almost free: a function can declare exactly the shape it needs.

```ts
// Instead of taking the whole UserRepository:
function sendWelcome(users: Pick<UserRepository, 'findById'>, mailer: Mailer, id: UserId) { /* ... */ }
```

### 2. DIP: Dependency Inversion Principle

> High level modules should not depend on low level modules. Both should depend on abstractions. Abstractions should not depend on details.

The key word is **inversion**: the abstraction is **owned by the high level module**.

```mermaid
flowchart TB
  subgraph Before["Before: business depends on infrastructure"]
    A1[OrderService] --> B1[PostgresOrderTable]
    A1 --> C1[StripeClient]
  end
  subgraph After["After: infrastructure depends on business"]
    A2[OrderService] --> P1[[OrderRepository interface<br/>owned by domain]]
    A2 --> P2[[PaymentGateway interface<br/>owned by domain]]
    B2[DrizzleOrderRepository] -.implements.-> P1
    C2[StripePaymentGateway] -.implements.-> P2
  end
```

```ts
// domain/ports.ts  (domain owns these)
export interface OrderRepository {
  findById(id: OrderId): Promise<Order | null>;
  save(order: Order): Promise<void>;
}
export interface PaymentGateway {
  charge(input: { amount: Money; customerRef: string; idempotencyKey: string }): Promise<Result<ChargeId, PaymentError>>;
}

// application/place-order.ts (depends only on domain)
export class PlaceOrder {
  constructor(private orders: OrderRepository, private payments: PaymentGateway, private clock: Clock) {}
  async execute(cmd: PlaceOrderCommand): Promise<Result<OrderId, PlaceOrderError>> { /* ... */ }
}

// infra/stripe-gateway.ts (depends on domain + Stripe SDK)
export class StripePaymentGateway implements PaymentGateway { /* ... */ }
```

Notice the interface speaks the domain's language (`Money`, `ChargeId`), not Stripe's. That is what makes switching to Razorpay a one class change.

### 3. Dependency injection: three ways

**Constructor injection (default, always prefer):**

```ts
const service = new PlaceOrder(new DrizzleOrderRepository(db), new StripePaymentGateway(key), systemClock);
```

**Composition root:** one place (usually `main.ts`) where you `new` everything and wire it. The rest of the code never calls `new` on a dependency.

```ts
// main.ts
export function buildContainer(env: Env) {
  const db = createDb(env.DATABASE_URL);
  const orders = new DrizzleOrderRepository(db);
  const payments = env.PAYMENTS === 'fake' ? new FakePaymentGateway() : new StripePaymentGateway(env.STRIPE_KEY);
  return {
    placeOrder: new PlaceOrder(orders, payments, systemClock),
  };
}
```

**DI container:** a registry that resolves dependency graphs (InversifyJS, tsyringe, NestJS). Useful for big apps; for most TS backends, a hand written composition root is clearer. You will build a tiny container this week to understand what they do.

**Service locator (anti pattern):** `Container.get('PaymentGateway')` called from inside business logic. Hides dependencies, makes testing harder.

### 4. Coupling and cohesion

| | Low (good) | High (bad) |
|---|---|---|
| **Coupling** (between modules) | Modules talk through small stable interfaces | Modules know each other's internals |
| **Cohesion** (inside a module) | Everything in the module serves one purpose | Unrelated things grouped by accident |

Types of coupling, worst to best: content (reaching into internals) > common (shared global state) > control (passing flags that change behaviour) > stamp (passing whole objects when one field is needed) > data (passing only needed data) > message (events).

Useful metrics: afferent coupling (who depends on me), efferent coupling (whom I depend on), instability = efferent / (afferent + efferent). Stable modules (many dependents) should be abstract. This is the **Stable Abstractions Principle**.

### 5. DRY, KISS, YAGNI

- **DRY (Don't Repeat Yourself):** every piece of **knowledge** has one authoritative representation. Two identical looking code blocks that represent different business rules are NOT duplication. Merging them creates coupling. "Duplication is far cheaper than the wrong abstraction" (Sandi Metz).
- **KISS:** prefer the simplest design that meets today's requirements and known near term changes.
- **YAGNI:** do not build features or extension points for imagined futures. OCP applies to predicted variation, YAGNI guards against imagined variation.

### 6. Law of Demeter (principle of least knowledge)

A method should only call methods on: itself, its parameters, objects it creates, its direct fields.

```ts
// Violates LoD: train wreck
const city = order.getCustomer().getAddress().getCity();

// Better: ask the object that has the knowledge
const city = order.shippingCity();
```

Train wrecks couple you to the entire object graph. Change `Address` and every caller breaks.

### 7. Other principles worth naming in interviews

- **Principle of least astonishment:** APIs behave as the caller expects (`delete` should not archive).
- **Separation of concerns:** different concerns in different modules (that is what layers are).
- **Fail fast:** validate early, crash loudly on broken invariants.
- **Command Query Separation:** a method either changes state or returns data, not both.
- **Hollywood principle:** "do not call us, we will call you" (frameworks, callbacks, template method).

## Drills

1. For each of your last 3 projects, draw the dependency graph of the top 10 modules. Mark any arrow from business logic to infrastructure in red.
2. Rewrite one red arrow using DIP.
3. Find one DRY violation that is real duplication of knowledge, and one "duplication" that should stay duplicated. Explain both.
4. Find 3 train wrecks in your code and fix them.

## POC: `tiny-di`

### Problem

Build a minimal dependency injection container to understand what NestJS, InversifyJS, and tsyringe do, then use it in a small app and compare with a hand written composition root.

### Requirements

- Register providers by token: `container.register(TOKEN, { useClass | useValue | useFactory, lifetime })`.
- Lifetimes: `singleton` (one per container), `transient` (new each resolve), `scoped` (one per scope, for example per HTTP request).
- Typed tokens: `const OrderRepo = token<OrderRepository>('OrderRepo')` so `resolve(OrderRepo)` returns `OrderRepository`, no casts.
- Detect circular dependencies and throw a readable error showing the cycle (`A -> B -> C -> A`).
- `createScope()` for per request scoping.
- Disposal: call `dispose()` on scoped and singleton instances that implement it, in reverse creation order.
- No decorators, no reflect-metadata (explicit factories instead).

### Design

```ts
export interface Token<T> { readonly key: symbol; readonly description: string; readonly _type?: T }
export const token = <T>(description: string): Token<T> => ({ key: Symbol(description), description });

type Lifetime = 'singleton' | 'transient' | 'scoped';
type Provider<T> =
  | { useValue: T }
  | { useFactory: (c: Resolver) => T; lifetime?: Lifetime }
  | { useClass: new (...args: any[]) => T; deps: Token<unknown>[]; lifetime?: Lifetime };

export interface Resolver { resolve<T>(t: Token<T>): T }
```

```mermaid
sequenceDiagram
  participant App
  participant Root as Container (root)
  participant Scope as Scope (per request)
  App->>Root: register(OrderRepo, factory, singleton)
  App->>Root: register(RequestCtx, factory, scoped)
  App->>Root: createScope()
  Root-->>App: scope
  App->>Scope: resolve(PlaceOrder)
  Scope->>Root: singleton OrderRepo (cached in root)
  Scope->>Scope: scoped RequestCtx (cached in scope)
  Scope-->>App: PlaceOrder instance
  App->>Scope: dispose()
```

### Demo app

Wire a small Hono API (`POST /orders`) two ways:
1. Hand written composition root.
2. `tiny-di` with a request scope (middleware creates a scope per request, stores a `RequestContext` with a request id and user).

Then write 10 lines in the README: which do you prefer and why.

### Milestones

1. Tokens, register, resolve with singleton and transient.
2. Scopes and disposal.
3. Cycle detection with a helpful message.
4. Demo app wired both ways, tests using fakes injected via the container.

### Acceptance criteria

- [ ] `resolve` is fully typed, no `as` casts at call sites.
- [ ] Circular dependency throws `Circular dependency: PlaceOrder -> OrderRepo -> PlaceOrder`.
- [ ] Two concurrent requests get different `RequestContext` instances.
- [ ] Swapping the payment gateway for a fake in tests requires one line.

### Stretch goals

- Add `lazy` resolution (`() => T`) to break legitimate cycles.
- Read NestJS's module and provider docs and map each concept to your implementation.

## Interview questions

1. Explain DIP. Who should own the interface, and why does that matter?
2. Dependency injection vs dependency inversion vs inversion of control: define each.
3. Why is a service locator considered an anti pattern?
4. When is duplication better than abstraction?
5. What are singleton, transient, and scoped lifetimes? Give a correct use for each.
6. What is the Law of Demeter and what does violating it cost you?

## Common mistakes

- Interfaces that mirror the vendor SDK (`StripeLikePaymentGateway`). Abstractions must speak the domain.
- Injecting the container itself into services (that is service locator).
- Singletons holding per request state (security bug: user A sees user B's data).
- DRYing up two business rules that happen to look alike.

## Rabbit hole

**Core**
- Martin Fowler, Inversion of Control Containers and the Dependency Injection pattern: https://martinfowler.com/articles/injection.html
- Mark Seemann, Composition Root: https://blog.ploeh.dk/2011/07/28/CompositionRoot/
- Mark Seemann, Service Locator is an Anti-Pattern: https://blog.ploeh.dk/2010/02/03/ServiceLocatorisanAnti-Pattern/

**Go deeper**
- Sandi Metz, The Wrong Abstraction: https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction
- NestJS providers and scopes: https://docs.nestjs.com/fundamentals/injection-scopes
- tsyringe (Microsoft's lightweight DI): https://github.com/microsoft/tsyringe
- Law of Demeter: https://en.wikipedia.org/wiki/Law_of_Demeter
- A Philosophy of Software Design, John Ousterhout (book): deep modules vs shallow modules, the best counterweight to over abstraction.

**Watch**
- John Ousterhout, A Philosophy of Software Design talk at Google (video): https://www.youtube.com/watch?v=bmSAYlu0NcY

## Done checklist

- [ ] Dependency graphs drawn for 3 projects
- [ ] `tiny-di` with lifetimes, scopes, cycle detection
- [ ] Demo app wired two ways with a written comparison
- [ ] Journal entry written
