# Week 11: Refactoring, Code Smells, and Patterns Review

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

Real design work is rarely greenfield. You inherit code, find smells, and move it toward better structure in small safe steps. Refactoring is how patterns actually enter a codebase: you do not start with a Strategy, you refactor a growing switch into one. This week also consolidates weeks 1 to 10.

## Learning outcomes

- Identify the main code smells by name and the refactoring that fixes each.
- Refactor safely with tests, in small behaviour preserving steps.
- Use the "refactoring to patterns" mindset: patterns as destinations, not starting points.
- Review all 23 GoF patterns plus JS native patterns with flashcards and a pattern selection guide.

## Concepts

### 1. Definition

> Refactoring is a change made to the internal structure of software to make it easier to understand and cheaper to modify without changing its observable behavior. (Martin Fowler)

Two hats: you either add features or refactor, never both in the same commit.

### 2. The smell catalog (with the fix)

| Smell | Symptom | Refactoring |
|---|---|---|
| Long function | Scrolls, multiple comments describing sections | Extract Function |
| Large class / god class | Many fields, many reasons to change | Extract Class, SRP split |
| Long parameter list | 5+ params, booleans | Introduce Parameter Object, Preserve Whole Object |
| Primitive obsession | `string` for email, `number` for money | Replace Primitive with Object (branded types, value objects) |
| Data clumps | Same 3 fields always together (`lat, lng, accuracy`) | Extract Class |
| Switch statements on type | Same switch in many places | Replace Conditional with Polymorphism or Strategy |
| Feature envy | Method uses another object's data more than its own | Move Function |
| Divergent change | One class changes for many reasons | Split by reason (SRP) |
| Shotgun surgery | One change touches many classes | Move Function, Inline Class to co-locate |
| Message chains | `a.b().c().d()` | Hide Delegate (Law of Demeter) |
| Middle man | Class that only delegates | Remove Middle Man |
| Speculative generality | Abstractions with one impl, "might need later" | Collapse Hierarchy, Inline Class (YAGNI) |
| Temporary field | Field set only in some flows | Extract Class, use local variables |
| Refused bequest | Subclass ignores parent methods | Replace Inheritance with Delegation (LSP) |
| Comments explaining what | Comments compensating for bad names | Rename, Extract Function |
| Duplicated code | Same knowledge twice | Extract Function, Pull Up Method (only if same knowledge, DRY rule) |
| Mutable shared data | Bugs from aliasing | Encapsulate Variable, make immutable |
| Flag arguments | `render(true)` | Split into two functions |
| Dead code | Unused branches | Delete it (git remembers) |

### 3. The safe refactoring loop

```mermaid
flowchart LR
  A[Tests green] --> B[Small structural change]
  B --> C[Run tests]
  C -- green --> D[Commit]
  D --> A
  C -- red --> E[Revert, smaller step]
  E --> A
```

Rules:
- Steps small enough that a red test points at the cause instantly.
- Commit after every green step (easy bisect, easy revert).
- Use IDE automated refactorings (rename, extract, move) whenever possible; they are behaviour preserving by construction.
- No tests? Write characterization tests first (week 3).

### 4. Key refactorings by example

**Replace conditional with polymorphism**

```ts
// before
function speed(bird: { type: 'european' | 'african' | 'norwegian'; coconuts: number; voltage: number; nailed: boolean }) {
  switch (bird.type) {
    case 'european': return 35;
    case 'african': return 40 - 2 * bird.coconuts;
    case 'norwegian': return bird.nailed ? 0 : 10 + bird.voltage / 10;
  }
}
// after: each bird type is a class implementing speed(), or a union with a handler map
```

**Introduce parameter object**

```ts
// before
function search(q: string, page: number, size: number, sort: string, dir: 'asc' | 'desc', from?: Date, to?: Date) {}
// after
type SearchQuery = { q: string; page: Page; sort: Sort; range?: DateRange };
function search(query: SearchQuery) {}
```

**Split phase** (very useful for parsers, importers, pricing): separate "parse input into a domain structure" from "compute on the domain structure".

**Replace primitive with object**

```ts
// before: phone: string everywhere, validated in 7 places
// after:
class PhoneNumber {
  private constructor(readonly e164: string) {}
  static parse(raw: string): Result<PhoneNumber, 'INVALID_PHONE'> { /* normalize to E.164 */ }
  get country() { /* ... */ }
}
```

### 5. Refactoring to patterns (Joshua Kerievsky)

| Pressure | Destination pattern |
|---|---|
| Conditional chooses an algorithm | Strategy |
| Conditional depends on an object's status | State |
| Constructor with many optional params | Builder |
| Object creation logic spread out | Factory |
| Accumulating if/else validation | Chain of Responsibility |
| Notification code sprinkled in business logic | Observer / domain events |
| Wrapper code repeated around calls | Decorator |
| Vendor SDK used everywhere | Adapter behind a port |

Also refactor **away** from patterns when they no longer pay (an abstract factory with one family, a strategy with one implementation for 2 years).

### 6. Pattern selection guide (review)

```mermaid
flowchart TD
  Q1{What is the problem?} --> C[Creating objects]
  Q1 --> S[Structuring / wrapping]
  Q1 --> B[Behaviour / communication]
  C --> C1{Families that must match?} -->|yes| AF[Abstract Factory]
  C1 -->|no| C2{Many optional params?} -->|yes| BU[Builder]
  C2 -->|no| C3{Type chosen at runtime?} -->|yes| FM[Factory]
  C3 -->|no| C4{Expensive, reusable?} -->|yes| OP[Object Pool]
  S --> S1{Interface mismatch?} -->|yes| AD[Adapter]
  S1 -->|no| S2{Simplify a subsystem?} -->|yes| FA[Facade]
  S2 -->|no| S3{Add behaviour, same interface?} -->|yes| DE[Decorator]
  S3 -->|no| S4{Control access?} -->|yes| PR[Proxy]
  S4 -->|no| S5{Tree structure?} -->|yes| CO[Composite]
  B --> B1{Swap algorithms?} -->|yes| ST[Strategy]
  B1 -->|no| B2{Behaviour depends on status?} -->|yes| SA[State]
  B2 -->|no| B3{Notify many on change?} -->|yes| OB[Observer]
  B3 -->|no| B4{Queue, log, undo requests?} -->|yes| CM[Command]
  B4 -->|no| B5{Pipeline of handlers?} -->|yes| CR[Chain of Responsibility]
```

## Drills

1. Make flashcards for all 23 GoF patterns + 6 JS native patterns: intent, one sentence example, when NOT to use.
2. Name the smell in 15 snippets (create them from your own old code).
3. Timed: implement Strategy, State, Observer, Decorator, Builder, Composite from memory, 8 minutes each.

## POC: Gilded Rose + Refactor Your Own Code

### Part A: Gilded Rose kata (TypeScript)

The famous refactoring kata: a nightmare `updateQuality()` function with nested ifs. Requirements are in the repo.

Process:
1. Write characterization tests (or an approval test over 30 days of simulated output for all items).
2. Refactor in small steps, committing each green step.
3. Add the new feature (Conjured items degrade twice as fast) only after the refactor.
4. End state: each item category has its own updater (Strategy or polymorphism), the main loop is 5 lines.

### Part B: Refactor a module from one of your own projects

Pick the messiest module from a past project (for example a large API route handler or a service file from ShipFlow AI or ReviewRay).
1. List its smells with the catalog above.
2. Write characterization tests.
3. Refactor at least 5 smells, one commit each, commit messages naming the refactoring ("Extract Function: computeDiscount", "Replace Conditional with Polymorphism: PlanPricing").
4. Before/after metrics: lines per function, cyclomatic complexity (use `eslint-plugin-sonarjs` or `complexity` rule), number of imports per file.

### Acceptance criteria

- [ ] Gilded Rose approval test passes before and after.
- [ ] Conjured feature added with zero edits to other updaters.
- [ ] Own module: at least 5 named refactoring commits, metrics table in README.

### Stretch goals

- Do the Tennis or Trip Service kata from Emily Bache's collection.
- Try mutation testing (Stryker) on the refactored module to check test strength.

## Interview questions

1. What is refactoring? How is it different from rewriting?
2. Name five code smells and their fixes.
3. How do you refactor code that has no tests?
4. When should you refactor away from a pattern?
5. Walk me through how you would split a 1,500 line service file.

## Common mistakes

- Big bang rewrites disguised as refactoring.
- Refactoring and changing behaviour in the same commit.
- Applying patterns everywhere after learning them ("patternitis").

## Rabbit hole

**Core**
- Refactoring Guru, code smells catalog: https://refactoring.guru/refactoring/smells
- Gilded Rose refactoring kata (multi language, has TypeScript): https://github.com/emilybache/GildedRose-Refactoring-Kata
- Martin Fowler refactoring catalog: https://refactoring.com/catalog/

**Go deeper**
- Refactoring, 2nd edition, Martin Fowler (book, examples in JavaScript)
- Refactoring to Patterns, Joshua Kerievsky (book)
- Stryker mutation testing for JS/TS: https://stryker-mutator.io
- Emily Bache's katas: https://github.com/emilybache

**Watch**
- Sandi Metz, All the Little Things (video): https://www.youtube.com/watch?v=8bZh5LMaSmE

## Done checklist

- [ ] Flashcards for all patterns
- [ ] Gilded Rose refactored with commits
- [ ] Own module refactored with before/after metrics
- [ ] Journal entry written
