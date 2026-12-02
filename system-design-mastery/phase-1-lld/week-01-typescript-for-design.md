# Week 01: TypeScript as a Design Tool

> Phase 1: Low Level Design | Block A: Foundations | 12 to 15 hours

## Why this week matters

LLD is the art of making illegal states unrepresentable and change cheap. In TypeScript, the type system is your first design tool: a good type makes a bug impossible before a test ever runs. Most people use TS as "JS with autocomplete". This week you start using it as a modeling language.

## Learning outcomes

By Sunday you can:

- Explain structural typing and why it changes how you design interfaces compared to Java or C#.
- Model domain states with discriminated unions so invalid combinations cannot compile.
- Use generics with constraints, conditional types, mapped types, and `satisfies` with intent.
- Create branded (nominal) types for IDs and units so `UserId` cannot be passed where `OrderId` is expected.
- Replace thrown exceptions with typed `Result` values where failure is part of the domain.
- Configure a strict TS project and explain each strict flag.

## Concepts

### 1. Structural typing: shape is identity

TypeScript compares types by shape, not by name.

```ts
interface Point { x: number; y: number }
class Vector { constructor(public x: number, public y: number) {} }

const p: Point = new Vector(1, 2); // OK: same shape
```

Design consequences:

- Interfaces are cheap and implicit. Any object with the right shape satisfies them, which makes testing with fakes trivial.
- Two concepts with the same shape (a `UserId` string and an `Email` string) are interchangeable by default. That is a bug waiting to happen, which branded types fix (section 5).

### 2. Make illegal states unrepresentable

Bad: a bag of optional fields.

```ts
interface Payment {
  status: 'pending' | 'paid' | 'failed';
  paidAt?: Date;        // only valid when paid
  failureReason?: string; // only valid when failed
  transactionId?: string;
}
// Nothing stops { status: 'pending', paidAt: new Date(), failureReason: 'x' }
```

Good: a discriminated union.

```ts
type Payment =
  | { status: 'pending'; createdAt: Date }
  | { status: 'paid'; createdAt: Date; paidAt: Date; transactionId: string }
  | { status: 'failed'; createdAt: Date; failureReason: string };

function describe(p: Payment): string {
  switch (p.status) {
    case 'pending': return 'Waiting';
    case 'paid': return `Paid at ${p.paidAt.toISOString()}`; // p narrowed
    case 'failed': return `Failed: ${p.failureReason}`;
    default: return assertNever(p);
  }
}

function assertNever(x: never): never {
  throw new Error(`Unhandled variant: ${JSON.stringify(x)}`);
}
```

`assertNever` gives you **exhaustiveness checking**: add a `'refunded'` variant and every switch that forgot it fails to compile. This one technique prevents an entire class of production bugs.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> paid: capture ok
  pending --> failed: declined
  paid --> refunded: refund
  failed --> [*]
  refunded --> [*]
```

Rule of thumb: whenever you see a state diagram, write a discriminated union.

### 3. Generics with constraints

Generics are how you write reusable abstractions without losing types.

```ts
interface Entity<Id> { id: Id }

interface Repository<T extends Entity<Id>, Id> {
  findById(id: Id): Promise<T | null>;
  save(entity: T): Promise<void>;
}

class InMemoryRepository<T extends Entity<Id>, Id> implements Repository<T, Id> {
  private items = new Map<Id, T>();
  async findById(id: Id) { return this.items.get(id) ?? null; }
  async save(e: T) { this.items.set(e.id, e); }
}
```

Constraint (`T extends Entity<Id>`) is a contract: "I can work with anything that has an id". This is the Liskov idea expressed in types.

### 4. Type level tools you will use all year

```ts
// keyof + indexed access
type User = { id: string; email: string; age: number };
type UserKeys = keyof User;            // 'id' | 'email' | 'age'
type EmailType = User['email'];        // string

// mapped types
type ReadonlyDeep<T> = { readonly [K in keyof T]: T[K] extends object ? ReadonlyDeep<T[K]> : T[K] };

// conditional types + infer
type Awaited2<T> = T extends Promise<infer U> ? U : T;

// template literal types (great for event names and routes)
type Entity = 'user' | 'order';
type EventName = `${Entity}.${'created' | 'deleted'}`; // 'user.created' | ...

// satisfies: validate a value against a type without widening it
const routes = {
  home: '/',
  user: '/users/:id',
} satisfies Record<string, `/${string}`>;
// routes.user is still the literal '/users/:id'
```

Utility types to know cold: `Partial`, `Required`, `Readonly`, `Pick`, `Omit`, `Record`, `Exclude`, `Extract`, `NonNullable`, `ReturnType`, `Parameters`, `Awaited`.

### 5. Branded (nominal) types

```ts
declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

type UserId = Brand<string, 'UserId'>;
type OrderId = Brand<string, 'OrderId'>;
type Cents = Brand<number, 'Cents'>;

const UserId = (s: string): UserId => {
  if (!/^usr_[a-z0-9]{12}$/.test(s)) throw new Error('invalid UserId');
  return s as UserId;
};

function cancelOrder(id: OrderId) { /* ... */ }
const u = UserId('usr_abc123def456');
// cancelOrder(u); // compile error: UserId is not OrderId
```

The constructor function is a **smart constructor**: the only way to get a `UserId` is through validation. Parse, do not validate: once a value has the branded type you never check it again.

### 6. Errors as values: Result and Option

Exceptions are invisible in function signatures. For expected failures (validation, not found, insufficient funds), return them.

```ts
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
export const Ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const Err = <E>(error: E): Result<never, E> => ({ ok: false, error });

type WithdrawError =
  | { type: 'INSUFFICIENT_FUNDS'; balance: Cents }
  | { type: 'ACCOUNT_FROZEN' };

function withdraw(balance: Cents, amount: Cents, frozen: boolean): Result<Cents, WithdrawError> {
  if (frozen) return Err({ type: 'ACCOUNT_FROZEN' });
  if (amount > balance) return Err({ type: 'INSUFFICIENT_FUNDS', balance });
  return Ok((balance - amount) as Cents);
}
```

When to throw vs return:

| Situation | Use |
|---|---|
| Expected business outcome (not found, invalid input, rule violated) | `Result` |
| Programmer bug (impossible state, broken invariant) | `throw` |
| Infrastructure failure you cannot handle locally (DB down) | `throw`, catch at the boundary |

### 7. Classes vs interfaces vs types vs functions

| Tool | Use for |
|---|---|
| `interface` | Contracts other code implements, extendable, declaration merging |
| `type` | Unions, intersections, mapped and conditional types |
| `class` | Things with identity and lifecycle that protect invariants (entities, services) |
| Plain functions + data | Stateless transformations, pure domain logic |

TS specific class features to know: `private` (compile time only) vs `#private` (runtime private), `readonly`, parameter properties, `abstract`, `override`, `protected`.

### 8. Runtime validation at the edges

Types disappear at runtime. Anything crossing a boundary (HTTP body, env vars, DB JSON, LLM output) must be parsed.

```ts
import { z } from 'zod';

const CreateUser = z.object({
  email: z.string().email(),
  age: z.number().int().min(13),
});
type CreateUser = z.infer<typeof CreateUser>; // single source of truth

const parsed = CreateUser.safeParse(await req.json());
if (!parsed.success) return problem(400, parsed.error.flatten());
```

```mermaid
flowchart LR
  A[Untrusted input<br/>HTTP, env, DB JSON, LLM] -->|parse with zod| B[Typed domain values<br/>branded, validated]
  B --> C[Pure domain logic<br/>no defensive checks]
  C --> D[Serialize at the edge]
```

## Drills

1. Convert a `User` type with 6 optional fields from one of your old projects into a discriminated union of real states (for example `invited`, `active`, `suspended`, `deleted`).
2. Write `DeepPartial<T>`, `Mutable<T>`, and `PickByValue<T, V>` from scratch.
3. Solve 10 easy and 5 medium problems from type-challenges.
4. Write a `match` helper: `match(payment, { pending: ..., paid: ..., failed: ... })` that is exhaustive at compile time.
5. Explain in your journal the difference between `unknown`, `any`, and `never` with one real use case each.

## POC: `ts-result-kit`

### Problem

Every POC this year needs the same primitives: typed results, branded IDs, exhaustive matching, a strict project setup. Build them once, well, with tests.

### Requirements

Functional:
- `Result<T, E>` with `Ok`, `Err`, `map`, `mapErr`, `andThen` (flatMap), `unwrapOr`, `match`, and `fromPromise` that catches rejections into `Err`.
- `Option<T>` with `Some`, `None`, `map`, `andThen`, `unwrapOr`, `fromNullable`.
- `Brand<T, B>` helper + `makeId(prefix)` that generates sortable prefixed IDs (`usr_01J...` style, using UUIDv7 or ULID).
- `match(value, handlers)` exhaustive matcher for discriminated unions keyed on a discriminator field.
- `assertNever`.
- A `Money` value object using integer minor units (paise or cents) with `add`, `subtract`, `multiply(ratio)` with explicit rounding, `allocate(ratios)` (split 100 into 3 without losing a paisa).

Non functional:
- Zero runtime dependencies.
- 100% branch coverage on Money.
- Type tests (use `expectTypeOf` from Vitest) that prove misuse fails to compile.

### Design

```mermaid
classDiagram
  class Result~T,E~ {
    <<union>>
    Ok~T~ | Err~E~
  }
  class Money {
    -amount: bigint
    -currency: Currency
    +add(m: Money) Money
    +subtract(m: Money) Money
    +multiply(ratio: number, rounding) Money
    +allocate(ratios: number[]) Money[]
    +equals(m: Money) boolean
  }
  class Ids {
    +makeId(prefix) Brand
  }
```

Key decision: store money as `bigint` minor units. Floating point (`0.1 + 0.2 !== 0.3`) is never acceptable for money.

### Folder structure

```
week-01-ts-result-kit/
  src/
    result.ts
    option.ts
    brand.ts
    ids.ts
    match.ts
    money.ts
    index.ts
  test/
    result.test.ts
    money.test.ts
    types.test-d.ts
  tsconfig.json   <- from 00-start-here/03-dev-environment.md
  package.json
```

### Milestones

1. Strict project scaffold, lint, test runner, CI (GitHub Actions running `tsc --noEmit` and tests).
2. `Result` and `Option` with full tests.
3. Brand, IDs, `match`, `assertNever`.
4. `Money` with `allocate` (the famous Fowler money allocation problem).
5. Publish as a local package and import it from a scratch project to check the developer experience.

### Acceptance criteria

- [ ] `Money.of(100n, 'INR').allocate([1, 1, 1])` returns 34, 33, 33 (sum is exactly 100).
- [ ] Passing a `UserId` where an `OrderId` is expected fails `tsc`.
- [ ] Adding a new variant to a union breaks every `match` call that does not handle it.
- [ ] `fromPromise(fetch(...))` never throws.
- [ ] `tsc --noEmit` passes with every strict flag on.

### Stretch goals

- Add `Result.all` and `Result.any` combinators with correct tuple typing.
- Add a tiny `pipe(value, f1, f2, ...)` with typed overloads.
- Compare your design with `neverthrow` and `effect` and write 5 lines on the differences.

## Interview questions

1. What is structural typing and what bug class does it introduce? How do you mitigate it?
2. When would you use an abstract class instead of an interface in TypeScript?
3. Why is `private` in TS not truly private? When does it matter?
4. Exceptions vs result types: give the rule you follow and one counter example.
5. How would you model the lifecycle of an order so that a shipped order cannot be cancelled, at compile time?
6. Why should money never be a JS `number`?

## Common mistakes

- Using `any` to "move fast". Use `unknown` and parse.
- Optional field soup instead of unions.
- Validating the same value in five places instead of parsing once at the edge.
- Using `enum` everywhere. Prefer string literal unions; use `as const` objects when you need runtime values.
- Type gymnastics nobody can read. If a type needs a comment to explain it, consider a simpler design.

## Rabbit hole

**Core (do these)**
- TypeScript Handbook: https://www.typescriptlang.org/docs/handbook/intro.html (read "Narrowing", "Generics", "Conditional Types", "Mapped Types")
- Parse, don't validate (Alexis King): https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/
- type-challenges: https://github.com/type-challenges/type-challenges

**Go deeper**
- Effective TypeScript (book and blog): https://effectivetypescript.com
- TypeScript Deep Dive (free book): https://basarat.gitbook.io/typescript/
- Total TypeScript free tutorials: https://www.totaltypescript.com/tutorials
- Designing with types series (F#, but the ideas transfer perfectly): https://fsharpforfunandprofit.com/series/designing-with-types/
- Zod docs: https://zod.dev
- Money pattern (Fowler, Patterns of Enterprise Application Architecture): https://martinfowler.com/eaaCatalog/money.html

**Watch**
- Making Impossible States Impossible (Richard Feldman, Elm, but universal) (video): https://www.youtube.com/results?search_query=making+impossible+states+impossible+richard+feldman

## Done checklist

- [ ] Strict tsconfig understood flag by flag
- [ ] Discriminated unions used for at least 2 real domain states
- [ ] `ts-result-kit` published locally with tests and type tests
- [ ] 15 type-challenges solved
- [ ] Journal entry written
