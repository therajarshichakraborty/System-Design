# Week 03: SOLID Part 1 (SRP, OCP, LSP)

> Phase 1: Low Level Design | Block A: Foundations | 12 to 15 hours

## Why this week matters

SOLID is the vocabulary interviewers use to judge your LLD. More importantly, it is a set of heuristics for one question: **when requirements change, how many files do I have to touch?** This week covers the first three principles through refactoring real smelly code.

## Learning outcomes

- State SRP correctly ("one reason to change", meaning one actor) and split a god class.
- Apply OCP using polymorphism, strategies, and registries so new behaviour is added, not edited in.
- Spot LSP violations (the rectangle/square and read-only collection traps) and fix them by redesigning the hierarchy.
- Know when NOT to apply each principle (over engineering is also a design failure).

## Concepts

### 1. SRP: Single Responsibility Principle

> A module should be responsible to one, and only one, actor. (Robert C. Martin)

"Responsibility" means **reason to change**, and reasons to change come from people: the finance team, the ops team, the marketing team. If two different teams can request changes to the same class, it has two responsibilities.

```ts
// Violates SRP: three actors (finance: pay calc, HR: reporting, DBA: persistence)
class Employee {
  calculatePay(): Money { /* finance rules */ }
  reportHours(): string { /* HR format */ }
  save(): void { /* SQL */ }
}

// SRP: separate by actor, share data
class Employee { constructor(readonly id: EmployeeId, readonly name: string, readonly hourlyRate: Money) {} }
class PayCalculator { calculate(e: Employee, hours: Hours): Money { /* ... */ } }
class HourReporter { report(e: Employee, hours: Hours): string { /* ... */ } }
class EmployeeRepository { save(e: Employee): Promise<void> { /* ... */ } }
```

Signals of SRP violation:
- Class name contains "Manager", "Handler", "Util", "Helper", "Processor" with no qualifier.
- Imports from many unrelated layers (HTTP, DB, email, PDF) in one file.
- Tests require mocking 5+ dependencies.
- You describe the class with "and".

### 2. OCP: Open/Closed Principle

> Software entities should be open for extension but closed for modification. (Bertrand Meyer)

You can add new behaviour without editing tested code. The tool is **an abstraction at the point of variation**.

```ts
// Violates OCP: every new discount type edits this function
function discount(order: Order): Money {
  switch (order.couponType) {
    case 'PERCENT': return order.total.multiply(order.couponValue / 100);
    case 'FLAT': return Money.inr(order.couponValue);
    case 'BOGO': /* ... */
    // next month: 'FIRST_ORDER', 'FESTIVE', 'TIERED'...
  }
}

// OCP with a strategy registry
interface DiscountRule {
  readonly type: string;
  appliesTo(order: Order): boolean;
  amount(order: Order): Money;
}

class DiscountEngine {
  private rules = new Map<string, DiscountRule>();
  register(rule: DiscountRule) { this.rules.set(rule.type, rule); return this; }
  best(order: Order): Money {
    return [...this.rules.values()]
      .filter(r => r.appliesTo(order))
      .map(r => r.amount(order))
      .reduce((a, b) => (a.greaterThan(b) ? a : b), Money.zero('INR'));
  }
}

// Adding a rule = new file + one register() call in the composition root.
```

OCP is about **predicted** variation. You cannot make everything open. Apply it where change has happened twice ("rule of three") or where the requirements say it will.

### 3. LSP: Liskov Substitution Principle

> If S is a subtype of T, objects of type T may be replaced with objects of type S without breaking the program's correctness. (Barbara Liskov)

The behavioural contract matters, not just the method signatures:

- **Preconditions** cannot be strengthened in a subtype (subtype must accept at least what parent accepts).
- **Postconditions** cannot be weakened (subtype must guarantee at least what parent guarantees).
- **Invariants** of the parent must be preserved.
- No new exceptions the caller does not expect.

Classic violation:

```ts
class Rectangle {
  constructor(protected w: number, protected h: number) {}
  setWidth(w: number) { this.w = w; }
  setHeight(h: number) { this.h = h; }
  area() { return this.w * this.h; }
}
class Square extends Rectangle {
  override setWidth(w: number) { this.w = w; this.h = w; }
  override setHeight(h: number) { this.w = h; this.h = h; }
}

function stretch(r: Rectangle) {
  r.setWidth(5); r.setHeight(4);
  console.assert(r.area() === 20); // fails for Square: 16
}
```

Real world violations you will actually see:

```ts
interface FileStore { write(path: string, data: Buffer): Promise<void>; read(path: string): Promise<Buffer> }
class ReadOnlyS3Store implements FileStore {
  async write() { throw new Error('Not supported'); } // LSP violation
  async read(path: string) { /* ... */ }
}
// Fix: split the interface (ISP, week 4): Readable and Writable.
```

```ts
class Bird { fly(): void {} }
class Penguin extends Bird { override fly() { throw new Error('cannot fly'); } } // LSP violation
// Fix: Bird does not fly. FlyingBird does.
```

LSP is why "is-a" in English is not enough. A square is a rectangle in geometry, but a mutable `Square` is not a substitutable mutable `Rectangle`.

### 4. How the three connect

```mermaid
flowchart LR
  SRP[SRP: split by reason to change] --> small[Small focused classes]
  small --> OCP[OCP: add behaviour via abstractions]
  OCP --> abs[Abstractions with many implementations]
  abs --> LSP[LSP: implementations must honour the contract]
  LSP --> safe[Safe substitution, polymorphism you can trust]
```

### 5. When not to apply SOLID

- Scripts, prototypes, and code with one caller and no change history.
- Introducing an interface with exactly one implementation and no test seam need. (Wait for the second one.)
- Splitting a 40 line class into 6 files "for SRP". Cohesion matters too: things that change together should live together.

Design is about **cost of change**. If change is unlikely, simple and direct wins.

## Drills

1. Take this list and name the SOLID violation: a `UserService` that sends welcome emails; a `ReportGenerator` with a `format: 'pdf' | 'csv' | 'xlsx'` switch; a `CachedRepository` whose `save()` silently does nothing; a `Logger` interface with `rotateFiles()` that the console logger throws on.
2. Find the biggest file in one of your own projects. List its actors. Draft the split.
3. Write a function that exhaustively tests LSP for any `Stack` implementation (push then pop returns same value, size increments, etc.). Run it against 2 implementations.

## POC: Invoice Engine Refactor

### Problem

You inherit `InvoiceService.ts`, a 300 line god class (write it yourself first, deliberately bad, in 1 hour) that:
- Loads an order from a hard coded array.
- Calculates line totals, discounts (3 coupon types in a switch), and taxes (GST 18% for services, 5% for some goods, 0% for exports) in one method.
- Formats the invoice as plain text or HTML via a `format` flag.
- "Sends" it by email or WhatsApp via another flag.
- Writes an audit log line to a file.

Then refactor it to SOLID, test first.

### Requirements after refactor

- New tax rule (for example a state cess) = new class, no edits to existing classes.
- New output format (PDF, JSON) = new class.
- New delivery channel (Slack) = new class.
- Each class has one actor: finance (tax, discount), design (formatting), ops (delivery), compliance (audit).

### Target design

```mermaid
classDiagram
  class InvoiceService {
    +generate(orderId, format, channel) InvoiceId
  }
  class OrderRepository { <<interface>> +find(id) Order }
  class PricingCalculator { +price(order) PricedInvoice }
  class DiscountRule { <<interface>> }
  class TaxRule { <<interface>> +applies(line) bool +rate(line) Percent }
  class InvoiceFormatter { <<interface>> +format(inv) string }
  class DeliveryChannel { <<interface>> +send(to, doc) Promise }
  class AuditLog { <<interface>> +record(event) }
  InvoiceService --> OrderRepository
  InvoiceService --> PricingCalculator
  PricingCalculator --> DiscountRule
  PricingCalculator --> TaxRule
  InvoiceService --> InvoiceFormatter
  InvoiceService --> DeliveryChannel
  InvoiceService --> AuditLog
```

### Process (this is the real lesson)

1. **Characterization tests first.** Before touching the god class, write tests that capture its current output for 10 orders (golden master / snapshot). Now you can refactor safely.
2. Extract `PricingCalculator` (pure function, easy to test).
3. Replace the coupon switch with `DiscountRule` implementations + registry.
4. Replace the tax `if` chain with `TaxRule` implementations; decide and document rule precedence.
5. Extract formatters and channels behind interfaces.
6. Write an LSP contract test suite for `DeliveryChannel` and run it against every implementation.
7. Delete the god class. Snapshots must still pass.

### Milestones

1. God class written + characterization tests green.
2. Pricing extracted + discount/tax rules.
3. Formatters + channels + audit.
4. Contract tests + new PDF formatter added without editing existing files (prove OCP with `git diff --stat`).

### Acceptance criteria

- [ ] All snapshot tests from step 1 still pass after refactor.
- [ ] `git diff --stat` for "add JSON formatter" touches only new files and the composition root.
- [ ] No class imports both a formatting library and a delivery library.
- [ ] Money is never a JS `number`.

### Stretch goals

- Make tax rule configuration data driven (JSON rules loaded at startup) and discuss when data driven beats code driven.

## Interview questions

1. Define SRP precisely. Why is "a class should do one thing" a misleading definition?
2. How do you apply OCP without creating an abstraction for everything?
3. Give an LSP violation that compiles fine in TypeScript.
4. What are characterization tests and when do you need them?
5. How does SOLID relate to testability?

## Common mistakes

- Treating SRP as "one method per class".
- Interfaces with one implementation everywhere "for OCP".
- Throwing `NotImplemented` in subclasses (always LSP).
- Refactoring without tests.

## Rabbit hole

**Core**
- Uncle Bob, The Single Responsibility Principle: https://blog.cleancoder.com/uncle-bob/2014/05/08/SingleReponsibilityPrinciple.html
- Uncle Bob, The Open Closed Principle: https://blog.cleancoder.com/uncle-bob/2014/05/12/TheOpenClosedPrinciple.html
- Khalil Stemmler, SOLID principles in TypeScript: https://khalilstemmler.com/articles/solid-principles/solid-typescript/

**Go deeper**
- Liskov and Wing, A Behavioral Notion of Subtyping (paper): https://www.cs.cmu.edu/~wing/publications/LiskovWing94.pdf
- Michael Feathers, Working Effectively with Legacy Code (book): characterization tests come from here.
- Approval / snapshot testing in Vitest: https://vitest.dev/guide/snapshot
- Dan North, CUPID (a counterpoint to SOLID): https://dannorth.net/cupid-for-joyful-coding/

**Watch**
- Sandi Metz, All the Little Things (Gilded Rose refactor, gold standard for this week) (video): https://www.youtube.com/watch?v=8bZh5LMaSmE

## Done checklist

- [ ] God class written and refactored with characterization tests
- [ ] OCP proven with a diff
- [ ] LSP contract test suite reused across implementations
- [ ] Drills answered
- [ ] Journal entry written
