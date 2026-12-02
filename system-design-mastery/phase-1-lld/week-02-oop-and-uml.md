# Week 02: OOP Fundamentals and UML

> Phase 1: Low Level Design | Block A: Foundations | 12 to 15 hours

## Why this week matters

Every LLD interview starts with "identify the entities and their relationships". That is object modeling. UML is the shared whiteboard language for it. You do not need all of UML, you need class diagrams, sequence diagrams, and state diagrams, drawn fast and correctly.

## Learning outcomes

- Explain the four pillars (encapsulation, abstraction, inheritance, polymorphism) with code, and the failure mode of each when misused.
- Choose composition over inheritance and explain why.
- Draw class diagrams with correct relationships: association, aggregation, composition, inheritance, realization, dependency, and multiplicity.
- Draw sequence diagrams for a use case and state diagrams for an entity lifecycle.
- Turn a paragraph of requirements into a class diagram in 10 minutes.

## Concepts

### 1. Encapsulation: protect invariants, not just fields

Encapsulation is not "make fields private and add getters and setters". It is: **the object is the only thing allowed to change its state, and it never lets itself become invalid.**

```ts
// Anemic: anyone can break it
class BankAccountBad {
  balance = 0;
}
const a = new BankAccountBad();
a.balance = -500; // invariant broken

// Encapsulated: behaviour guards the invariant
class BankAccount {
  #balance = 0n;
  #frozen = false;

  deposit(amount: bigint): void {
    if (amount <= 0n) throw new Error('Deposit must be positive');
    this.#balance += amount;
  }

  withdraw(amount: bigint): void {
    if (this.#frozen) throw new Error('Account frozen');
    if (amount > this.#balance) throw new Error('Insufficient funds');
    this.#balance -= amount;
  }

  get balance(): bigint { return this.#balance; }
}
```

Tell, do not ask: call `account.withdraw(x)`, do not do `if (account.balance >= x) account.balance -= x` from outside.

### 2. Abstraction: hide the how, expose the what

```ts
interface Storage {
  put(key: string, data: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
}
// Callers do not know or care if it is S3, local disk, or memory.
```

Good abstractions are **small, stable, and named after the caller's need**, not after the implementation.

### 3. Inheritance: powerful and dangerous

Inheritance creates the tightest coupling in OOP: subclass depends on the parent's implementation details (the fragile base class problem).

```ts
class InstrumentedSet<T> extends Set<T> {
  addCount = 0;
  override add(v: T) { this.addCount++; return super.add(v); }
}
// Works today. If Set's constructor ever calls this.add for initial values,
// counts silently double. You depend on the parent's internals.
```

Use inheritance only when:
- There is a true **is-a** relationship that holds for all behaviour (Liskov, week 3).
- The parent was **designed for extension** (template method, abstract base).
- The hierarchy is shallow (2 levels is a smell, 3 is usually wrong).

### 4. Polymorphism: one interface, many behaviours

```ts
interface Shape { area(): number }
class Circle implements Shape { constructor(private r: number) {} area() { return Math.PI * this.r ** 2 } }
class Rect implements Shape { constructor(private w: number, private h: number) {} area() { return this.w * this.h } }

const total = (shapes: Shape[]) => shapes.reduce((s, x) => s + x.area(), 0);
```

Polymorphism replaces conditionals. Every `switch (type)` that appears in more than one place is a candidate for polymorphism (or a discriminated union with exhaustive matching, week 1; both are valid, choose based on whether you add types often or operations often: this is the **expression problem**).

| You add new... often | Prefer |
|---|---|
| Types (new shapes) | Polymorphism (classes implementing an interface) |
| Operations (new functions over all shapes) | Discriminated unions + functions, or Visitor (week 9) |

### 5. Composition over inheritance

```ts
// Inheritance explosion: FlyingSwimmingDuck, FlyingDuck, SwimmingRobotDuck...
// Composition: behaviours are parts
interface FlyBehavior { fly(): string }
interface QuackBehavior { quack(): string }

class Duck {
  constructor(private flyer: FlyBehavior, private quacker: QuackBehavior) {}
  performFly() { return this.flyer.fly(); }
  performQuack() { return this.quacker.quack(); }
  setFlyBehavior(f: FlyBehavior) { this.flyer = f; } // swap at runtime
}
```

Composition gives you: runtime flexibility, smaller classes, easy testing, no fragile base class.

### 6. UML class diagrams

![UML relationships](../assets/images/uml-relationships.png)

| Relationship | Meaning | Lifetime | Code shape | Arrow |
|---|---|---|---|---|
| Association | A knows B | Independent | field referencing B | solid line, open arrow |
| Aggregation | A has B, B can exist alone | Independent | field with B passed in | hollow diamond at A |
| Composition | A owns B, B dies with A | Shared | A creates B internally | filled diamond at A |
| Inheritance | A is a B | n/a | `extends` | hollow triangle to B |
| Realization | A implements B | n/a | `implements` | dashed, hollow triangle |
| Dependency | A uses B briefly | n/a | parameter or local | dashed, open arrow |

Multiplicity: `1`, `0..1`, `*`, `1..*`, `0..*`. Always mark it; it drives your data model later.

Visibility: `+` public, `-` private, `#` protected, `~` package.

Mermaid class diagram you can paste into any Markdown:

```mermaid
classDiagram
  class Library {
    -books: Map~ISBN, Book~
    -members: Map~MemberId, Member~
    +checkout(memberId, copyId) Loan
    +return(loanId) Fine?
  }
  class Book { +isbn: ISBN +title: string +authors: Author[] }
  class BookCopy { +id: CopyId +status: CopyStatus }
  class Member { +id: MemberId +maxLoans: number }
  class Loan { +id: LoanId +dueAt: Date +returnedAt?: Date }
  class FinePolicy { <<interface>> +calculate(loan) Money }

  Library "1" *-- "*" Book
  Book "1" *-- "1..*" BookCopy
  Library "1" o-- "*" Member
  Loan "*" --> "1" Member
  Loan "*" --> "1" BookCopy
  Library ..> FinePolicy
```

### 7. Sequence diagrams

Show **who calls whom, in what order** for one use case. This is where you discover missing responsibilities.

```mermaid
sequenceDiagram
  actor M as Member
  participant L as LibraryService
  participant R as LoanRepository
  participant C as BookCopy
  participant N as Notifier
  M->>L: checkout(memberId, copyId)
  L->>R: countActiveLoans(memberId)
  R-->>L: 2
  L->>C: markBorrowed()
  C-->>L: ok (status AVAILABLE -> BORROWED)
  L->>R: save(new Loan(dueAt = now + 14d))
  L->>N: notify(member, "Due on ...")
  L-->>M: Loan
```

### 8. State diagrams

Every entity with a status field deserves one.

```mermaid
stateDiagram-v2
  [*] --> Available
  Available --> Reserved: reserve()
  Reserved --> Borrowed: checkout()
  Available --> Borrowed: checkout()
  Borrowed --> Available: return()
  Borrowed --> Lost: markLost()
  Reserved --> Available: reservationExpired()
  Lost --> [*]
```

### 9. From requirements to classes: the noun-verb method

1. Underline nouns: candidate classes or attributes.
2. Underline verbs: candidate methods.
3. For each noun ask: does it have identity and lifecycle (entity), is it defined only by its values (value object), or is it just an attribute?
4. For each verb ask: which object has the information to do this? (Information Expert principle from GRASP.)
5. Find variation points ("different fine rules for students and faculty") and make them interfaces.

## Drills

1. Draw class diagrams on paper (10 minutes each, timed): a music playlist app, a restaurant table reservation system, a university course registration system.
2. For each, draw one sequence diagram for the most important use case.
3. Find a class in one of your past projects that inherits more than 2 levels or has more than 10 public methods. Redesign it with composition.
4. Write the expression problem table for a real case in your own code.

## POC: Library Management Domain Model

### Problem

Model a library: books, physical copies, members (student, faculty), loans, reservations, and fines. Focus on the model and behaviour, not on HTTP or a database.

### Requirements

Functional:
- Add books (ISBN, title, authors) and copies.
- Members can borrow up to N copies (students 3, faculty 10).
- Loans are 14 days (students) or 30 days (faculty).
- Return a copy; if late, compute a fine (students 5 per day, faculty 2 per day, capped at 500).
- Reserve a book when all copies are borrowed; when a copy returns, the first reservation in the queue gets a 48 hour hold.
- Search books by title, author, ISBN.

Non functional:
- All rules enforced inside domain objects, not in a service full of `if`s.
- Fine and loan policies are swappable (strategy) without editing `Library`.
- 90%+ test coverage of domain behaviour.

### Design deliverables (before code)

1. Class diagram (paper, then Mermaid in `docs/design.md`).
2. Sequence diagrams: checkout, return with fine, reservation fulfillment.
3. State diagram for `BookCopy` and `Reservation`.

### Suggested core types

```ts
type MemberType = 'student' | 'faculty';

interface MembershipPolicy {
  maxLoans: number;
  loanDays: number;
  fine: FinePolicy;
}

interface FinePolicy { calculate(daysLate: number): Money }

class PerDayCappedFine implements FinePolicy {
  constructor(private perDay: Money, private cap: Money) {}
  calculate(daysLate: number): Money {
    const raw = this.perDay.multiply(daysLate);
    return raw.greaterThan(this.cap) ? this.cap : raw;
  }
}

const policies: Record<MemberType, MembershipPolicy> = {
  student: { maxLoans: 3, loanDays: 14, fine: new PerDayCappedFine(Money.inr(5), Money.inr(500)) },
  faculty: { maxLoans: 10, loanDays: 30, fine: new PerDayCappedFine(Money.inr(2), Money.inr(500)) },
};
```

Inject a `Clock` interface (`now(): Date`) so tests can time travel. This is your first taste of dependency inversion (week 4).

### Folder structure

```
week-02-library-domain/
  src/domain/ (book.ts, copy.ts, member.ts, loan.ts, reservation.ts, policies.ts, library.ts, clock.ts)
  test/ (checkout.test.ts, return.test.ts, reservation.test.ts)
  docs/design.md
```

### Milestones

1. Diagrams done and reviewed against the requirements.
2. Book, copy, member, loan with checkout and return.
3. Fine policies with a fake clock.
4. Reservations with a queue and hold expiry.
5. Search (simple in-memory indexes by ISBN, title word, author).

### Acceptance criteria

- [ ] A student cannot borrow a 4th book (test).
- [ ] Returning 10 days late as a student yields a fine of 50; 200 days late yields 500.
- [ ] Returning a reserved book puts it on hold for the first reserver, not back to available.
- [ ] Adding a new member type (for example "staff") requires only a new policy entry.
- [ ] No public setters on any entity.

### Stretch goals

- Persist with a repository interface and an in-memory implementation, ready for Postgres later.
- Emit domain events (`BookReturned`, `HoldPlaced`) and log them.

## Interview questions

1. Composition vs aggregation: give an example of each from this POC.
2. Why is inheritance considered the strongest form of coupling?
3. What is the expression problem? How does it affect your choice between classes and unions?
4. What is an anemic domain model and why is it a problem?
5. Walk me through how you turn requirements into a class diagram.

## Common mistakes

- Making everything a class with getters and setters (that is a struct with extra steps).
- Modeling `Book` and `BookCopy` as one class (you lose per copy status).
- Putting all logic in a `LibraryService` and leaving entities as data bags.
- Forgetting multiplicities; they decide foreign keys later.

## Rabbit hole

**Core**
- Refactoring Guru, "What is a design pattern" and OOP basics: https://refactoring.guru/design-patterns
- Martin Fowler, Anemic Domain Model: https://martinfowler.com/bliki/AnemicDomainModel.html
- Tell, Don't Ask: https://martinfowler.com/bliki/TellDontAsk.html
- Mermaid class, sequence, and state diagram syntax: https://mermaid.js.org/intro/

**Go deeper**
- GRASP principles (Information Expert, Creator, Controller, Low Coupling, High Cohesion): https://en.wikipedia.org/wiki/GRASP_(object-oriented_design)
- UML class diagram reference: https://www.uml-diagrams.org/class-diagrams-overview.html
- The expression problem explained: https://eli.thegreenplace.net/2016/the-expression-problem-and-its-solutions/
- Head First Design Patterns, chapter 1 (book): the duck example is from here.

**Watch**
- Concept && Coding LLD playlist (OOP and UML basics) (video): https://www.youtube.com/@ConceptandCoding

## Done checklist

- [ ] Three timed class diagram drills done on paper
- [ ] Library POC with policies, fake clock, reservations
- [ ] Sequence and state diagrams in the POC docs
- [ ] One past project class redesigned with composition
- [ ] Journal entry written
