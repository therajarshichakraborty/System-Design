# LLD Interview Playbook

The framework, the checklists, and 30 problems with their core classes, patterns, and gotchas. Pair with `templates/lld-answer-template.md`.

## 1. The 6 step framework

1. **Clarify** (5 to 8 min): actors, top 3 to 5 use cases, out of scope, concurrency, persistence, extensibility points.
2. **Entities and relationships** (8 to 10 min): nouns to classes, verbs to methods; entity vs value object; multiplicities.
3. **Interfaces at variation points** (5 min): strategy, state, factory, observer.
4. **Code** (30 to 40 min): enums/VOs -> entities with invariants -> interfaces + one implementation -> service -> demo/test.
5. **Walk a scenario** (5 min).
6. **Extensions and trade-offs** (5 to 10 min): new types, concurrency, persistence, scaling.

## 2. What interviewers score

- Requirements gathering and scoping.
- Clean responsibilities (no god class), correct relationships.
- Patterns used where variation exists, justified out loud.
- Working, readable code: small methods, typed, errors handled.
- Concurrency awareness.
- Extensibility demonstrated ("adding X is one new class").
- Communication and time management.

## 3. Universal checklist while coding

- [ ] IDs as branded types or value objects.
- [ ] Money as minor units.
- [ ] Status as union + state machine with allowed transitions.
- [ ] Injected `Clock` and `IdGenerator` for testability.
- [ ] Repository interfaces (in-memory implementation is fine).
- [ ] Errors: typed domain errors, not strings.
- [ ] Concurrency: where is the race? Show the lock or atomic operation.
- [ ] One demo flow or test at the end.

## 4. Problem catalogue (30)

| # | Problem | Core classes | Key patterns | Gotchas / follow ups |
|---|---|---|---|---|
| 1 | Parking lot | ParkingLot, Floor, Spot, Vehicle, Ticket, Gate | Strategy (allocation, pricing), Factory (vehicles), Observer (display) | Concurrent gates, EV spots, reservations, lost ticket |
| 2 | Elevator | Building, Elevator, Request, Dispatcher | State (elevator), Strategy (dispatch), Command (requests) | SCAN/LOOK scheduling, starvation, actor model for thread safety |
| 3 | Vending machine | Machine, Inventory, CoinBox, states | State | Change making with limited coins (DP), refunds |
| 4 | ATM | ATM, Card, Account, CashDispenser, Transaction | State, Chain (cash dispensing by denomination) | Bank connectivity loss, idempotent withdrawals |
| 5 | Tic tac toe (N x N) | Game, Board, Player, WinStrategy | Strategy (players, win rule), Command (undo) | O(1) win check with counters |
| 6 | Snake and ladder | Game, Board, Jump, Dice, Player | Strategy (dice, rules) | Validate no cycles, deterministic tests with seeded dice |
| 7 | Chess | Game, Board, Piece hierarchy, Move, MoveValidator | Polymorphism, Command (history) | Check detection, castling, en passant, promotion, perft |
| 8 | Splitwise | User, Group, Expense, Split strategies, BalanceService | Strategy (splits), Observer | Rounding remainders, simplification, edit/delete expenses |
| 9 | BookMyShow | Movie, Theatre, Screen, Seat, Show, ShowSeat, Hold, Booking | Strategy (pricing, cancellation), State, Observer | Seat vs ShowSeat, hold expiry, late payments, double booking |
| 10 | Hotel booking | Hotel, RoomType, Inventory per night, Reservation | Strategy (pricing, cancellation) | Date ranges, overbooking, room assignment at check-in |
| 11 | Library management | Book, Copy, Member, Loan, Reservation, FinePolicy | Strategy (fines), State (copy), Observer | Book vs copy, reservation queues |
| 12 | LRU / LFU cache | Cache, Node, DoublyLinkedList, buckets | Strategy (eviction) | O(1) ops, TTL, thread safety |
| 13 | Rate limiter | RateLimiter interface, algorithms | Strategy, Factory | Distributed version, burst behaviour, headers |
| 14 | Logger framework | Logger, Appender, Formatter, Level | Singleton factory, Chain, Strategy, Decorator, Observer | Async buffering, redaction |
| 15 | In-memory KV store | Store, Entry types, Expiry, Transaction | Command, Strategy (eviction), Memento (snapshot) | Lazy + active expiry, MULTI/EXEC |
| 16 | Pub/sub broker | Topic, Partition, Producer, ConsumerGroup | Observer, Mediator | Offsets, ack, retries, DLQ, ordering |
| 17 | Task scheduler / cron | Scheduler, Job, Trigger, WorkerPool | Command, Strategy (retry), Priority queue | Min heap, missed runs, distributed double execution |
| 18 | Food delivery | Restaurant, Menu, Cart, Order, Partner, Assignment | State (parallel tracks), Strategy (assignment, fees), Observer | Offers with timeouts, partner double assignment |
| 19 | Ride sharing | Rider, Driver, Trip, FareStrategy, Matching | State, Strategy | Surge, cancellation fees by stage, batching |
| 20 | Online shopping cart and checkout | Cart, CartItem, Coupon, Order, Payment | Strategy (discounts), Chain (price rules), Facade (checkout) | Price snapshots, stock reservation, idempotent checkout |
| 21 | Payment gateway integration | PaymentGateway port, adapters, PaymentIntent | Adapter, Decorator (retry), State | Idempotency keys, unknown outcomes, webhooks |
| 22 | Notification service | Notification, Channel, Template, Preferences | Factory, Strategy, Builder, Observer | Fallback channels, quiet hours, dedupe |
| 23 | File system (in memory) | Node, File, Directory, Path | Composite, Visitor | Cached sizes, moves, path resolution |
| 24 | Text editor with undo | Document, Command, History, Cursor | Command, Memento, Observer | Coalescing, macros, piece table |
| 25 | Stack Overflow / Q&A | User, Question, Answer, Comment, Vote, Tag, Reputation | Observer (reputation events), Strategy (ranking) | Vote abuse, reputation rules, accepted answer |
| 26 | Meeting room scheduler / calendar | Room, Meeting, Calendar, Recurrence | Strategy (room selection), Iterator (recurrences) | Interval overlap, recurring events, time zones |
| 27 | Inventory / warehouse management | Warehouse, Bin, SKU, StockMovement | Command (movements), Strategy (picking) | Ledger style stock movements, reservations |
| 28 | Cricket scoreboard (Cricbuzz) | Match, Innings, Over, Ball, Player, Scorecard | Observer (live updates), State (match) | Extras, strike rotation, undo last ball |
| 29 | Coupon / discount engine | Rule, Condition, Action, Engine | Specification, Chain, Strategy | Stacking rules, priority, exclusivity |
| 30 | Issue tracker (Jira) | Project, Issue, Workflow, Transition, Guard | State, Chain, Command, Observer, Interpreter | Configurable workflows, permissions, query language |

## 5. Answers to the most common follow ups

**"How do you make it thread safe?"**
- Identify shared mutable state. Options: confine state to one owner (actor/event loop), lock per entity (not global), atomic compare-and-set, immutable data, database constraints and conditional updates for persisted state.

**"How would you persist this?"**
- Repository interface per aggregate, tables from entities, constraints for invariants, versions for optimistic concurrency.

**"How do you add a new type of X?"**
- Show the interface and the registry/factory: new class + one registration line. Mention OCP.

**"How would this scale to many machines?"**
- Stateless services + shared DB/cache; partition by natural key (lot id, city, show id); queues for async work; idempotency everywhere. (Bridge to HLD.)

**"What if requirements change to Y?"**
- Point at the variation point you already created; if none, propose where an interface would go and why you did not add it upfront (YAGNI).

## 6. Time savers

- Keep a mental template of enums + VOs + entity + service in TS you can type in 5 minutes.
- Do not implement every method: implement the core path fully, stub the rest with signatures.
- Narrate trade-offs while typing.
- Leave 10 minutes for the scenario walk and extensions.

## 7. Practice plan (from week 20 onward)

- 1 full timed problem per week, rotating through the catalogue.
- Record yourself; review with the rubric in `templates/lld-answer-template.md`.
- Re-solve any problem scored below 3 within two weeks.

## Resources

- awesome-low-level-design: https://github.com/ashishps1/awesome-low-level-design
- Refactoring Guru: https://refactoring.guru/design-patterns
- Concept && Coding (YouTube): https://www.youtube.com/@ConceptandCoding
- Head First Design Patterns (book)
