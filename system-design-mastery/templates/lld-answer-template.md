# LLD Interview Answer Template (60 to 90 minutes)

Use this exact sequence in every machine coding or object design round. Timings are for a 75 minute round.

## Step 1. Clarify requirements (5 to 8 min)

Write these on the board or in a comment block at the top of your file.

```
Functional:
  - Actors: who uses the system?
  - Core use cases (max 5 for the round):
  - Out of scope:
Non functional (LLD flavour):
  - Concurrency? (multiple gates, multiple users booking same seat)
  - Extensibility points? (new vehicle type, new pricing rule, new payment method)
  - Persistence? (in memory is usually fine, say how you would persist)
```

Questions that always score points:
- "Can two users act on the same entity at the same time?"
- "Which parts are most likely to change?" (that is where your patterns go)
- "Should I optimize for read or write?"

## Step 2. Identify entities and relationships (8 to 10 min)

- Nouns in the requirements -> candidate classes.
- Verbs -> methods or services.
- Things that vary -> interfaces (Strategy, State, Factory).
- Draw a quick class diagram: classes, key fields, relationships (composition, aggregation, association, inheritance).

## Step 3. Define interfaces and core APIs (5 min)

```ts
interface PricingStrategy { price(ticket: Ticket, exitAt: Date): Money }
interface SpotAllocator { allocate(lot: ParkingLot, v: Vehicle): Spot | null }
class ParkingService {
  park(v: Vehicle, gateId: GateId): Ticket
  unpark(ticketId: TicketId, payment: PaymentMethod): Receipt
}
```

## Step 4. Write the code (30 to 40 min)

Order:
1. Enums and value objects (IDs, Money, types).
2. Entities with invariants enforced in constructors and methods.
3. Interfaces for variation points + one implementation each.
4. Service / orchestrator class that ties them together.
5. A `main()` or test that demonstrates the main flow.

Rules:
- No god class. If a class needs "and" in its description, split it.
- Fields private, expose behaviour not data.
- Validate inputs, throw typed errors.
- Concurrency: show where a lock or atomic operation would go, even if in memory.

## Step 5. Walk through a scenario (5 min)

Trace one full use case through the code out loud. Interviewers want to see that the objects actually collaborate.

## Step 6. Extensibility and trade-offs (5 to 10 min)

Prepare to answer:
- "Add a new X type": show it is one new class, zero edits to existing classes (OCP).
- "Make it thread safe / handle concurrent requests": locks per entity, optimistic versioning, DB constraints.
- "Persist it": repository interface + table design.
- "Scale it": what moves to a service, what goes to a queue, what gets cached.

## Scoring rubric (self review)

| Criterion | 1 | 3 | 5 |
|---|---|---|---|
| Requirements | Jumped into code | Some questions | Clear scope, actors, edge cases |
| Modeling | Anemic or god class | Reasonable classes | Clean responsibilities, correct relationships |
| Patterns | None or forced | Used, not justified | Used where variation exists, justified |
| Code quality | Does not run | Runs with smells | Typed, readable, small methods, errors handled |
| Concurrency | Ignored | Mentioned | Identified races and solved them |
| Extensibility | Hard to change | Some extension points | New requirements are additive |
| Communication | Silent | Explains sometimes | Thinks out loud, checks in, manages time |
