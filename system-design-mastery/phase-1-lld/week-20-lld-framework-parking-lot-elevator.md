# Week 20: LLD Interview Framework, Parking Lot, Elevator

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

From here to week 26 you solve the classic machine coding problems. Each one combines patterns (weeks 5 to 10), modeling (weeks 2, 13, 16), and concurrency (week 18). This week you lock in the answer framework and solve the two most asked problems. From now on, do one timed LLD mock every week.

## Learning outcomes

- Apply a repeatable 6 step framework to any LLD prompt (template: `templates/lld-answer-template.md`).
- Design and implement Parking Lot and Elevator systems with clean extension points.
- Handle concurrency at gates and in elevator dispatch.
- Present designs: class diagram, key flows, trade-offs, extensions.

## The framework (memorize)

```mermaid
flowchart LR
  A[1. Clarify<br/>actors, use cases,<br/>scope, concurrency] --> B[2. Entities and<br/>relationships]
  B --> C[3. Interfaces at<br/>variation points]
  C --> D[4. Code: enums, VOs,<br/>entities, strategies,<br/>service]
  D --> E[5. Walk a scenario]
  E --> F[6. Extensions and<br/>trade-offs]
```

Variation point checklist (where interviewers will push):
- New type of thing (vehicle, room, payment method) -> polymorphism / factory.
- New rule or algorithm (pricing, assignment, scheduling) -> strategy.
- Status lifecycle -> state machine.
- Notifications to others -> observer / events.
- Concurrent actors -> locks per entity, atomic operations.

## Problem 1: Parking Lot

### Requirements (clarified)

- Multiple floors; each floor has spots of types: motorcycle, compact, large, EV (with charger).
- Vehicles: motorcycle, car, van, truck, EV car. Fit rules: motorcycle fits any spot; car fits compact, large; van fits large; truck needs large; EV car prefers EV spot, falls back to compact.
- Multiple entry and exit gates operating concurrently.
- Ticket on entry; payment on exit (hourly pricing with per type rates, first 15 minutes free, daily cap).
- Display board per floor showing free spots by type.
- Out of scope: reservations, online pre booking (mention as extension).

### Design

![Parking lot class diagram](../assets/images/parking-lot-class.png)

```mermaid
classDiagram
  class ParkingLot {
    -floors: Floor[]
    -allocator: SpotAllocator
    -pricing: PricingStrategy
    -tickets: Map~TicketId, Ticket~
    +enter(vehicle, gateId) Ticket
    +exit(ticketId, payment) Receipt
  }
  class Floor { +level +spots: Spot[] +freeCount(type) }
  class Spot { +id +type: SpotType +occupant?: Vehicle +tryOccupy(v) bool +release() }
  class Vehicle { <<abstract>> +plate +type +allowedSpots(): SpotType[] }
  class SpotAllocator { <<interface>> +allocate(lot, v) Spot? }
  class NearestToGate
  class LowestFloorFirst
  class PricingStrategy { <<interface>> +price(ticket, exitAt) Money }
  class HourlyWithCap
  class DisplayBoard { +onSpotChanged(floor, type, free) }
  ParkingLot *-- Floor
  Floor *-- Spot
  ParkingLot --> SpotAllocator
  ParkingLot --> PricingStrategy
  SpotAllocator <|.. NearestToGate
  SpotAllocator <|.. LowestFloorFirst
  PricingStrategy <|.. HourlyWithCap
  Floor ..> DisplayBoard : notifies
```

### Core code

```ts
export type SpotType = 'motorcycle' | 'compact' | 'large' | 'ev';
export type VehicleType = 'motorcycle' | 'car' | 'van' | 'truck' | 'ev_car';

const FIT: Record<VehicleType, SpotType[]> = {        // ordered by preference
  motorcycle: ['motorcycle', 'compact', 'large'],
  car: ['compact', 'large'],
  ev_car: ['ev', 'compact', 'large'],
  van: ['large'],
  truck: ['large'],
};

export class Spot {
  #occupant: Vehicle | null = null;
  constructor(readonly id: string, readonly floor: number, readonly type: SpotType, readonly distanceToGate: Record<string, number>) {}
  get free() { return this.#occupant === null; }
  tryOccupy(v: Vehicle): boolean {               // atomic in single threaded JS (no await inside)
    if (this.#occupant) return false;
    this.#occupant = v; return true;
  }
  release() { this.#occupant = null; }
}

export interface SpotAllocator { allocate(lot: ParkingLot, v: Vehicle, gateId: string): Spot | null }

export class NearestToGate implements SpotAllocator {
  allocate(lot: ParkingLot, v: Vehicle, gateId: string) {
    for (const type of FIT[v.type]) {
      const candidates = lot.freeSpots(type).sort((a, b) => a.distanceToGate[gateId]! - b.distanceToGate[gateId]!);
      for (const s of candidates) if (s.tryOccupy(v)) return s;
    }
    return null;
  }
}

export class HourlyWithCap implements PricingStrategy {
  constructor(private rates: Record<VehicleType, Money>, private dailyCap: Record<VehicleType, Money>, private freeMinutes = 15) {}
  price(t: Ticket, exitAt: Date): Money {
    const minutes = Math.ceil((+exitAt - +t.entryAt) / 60_000);
    if (minutes <= this.freeMinutes) return Money.zero('INR');
    const days = Math.floor(minutes / 1440);
    const remHours = Math.ceil((minutes % 1440) / 60);
    const rate = this.rates[t.vehicle.type], cap = this.dailyCap[t.vehicle.type];
    const rem = rate.multiply(remHours);
    return cap.multiply(days).add(rem.greaterThan(cap) ? cap : rem);
  }
}
```

### Concurrency discussion

- In a single Node process, `tryOccupy` has no `await` inside, so it is atomic. Two gates on the same process cannot both take a spot.
- With multiple processes or a real DB: allocate with an atomic conditional update:

```sql
UPDATE spots SET vehicle_plate = $1, occupied_at = now()
WHERE id = (
  SELECT id FROM spots
  WHERE lot_id = $2 AND type = ANY($3) AND vehicle_plate IS NULL
  ORDER BY array_position($3, type), distance_to_gate
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
RETURNING id;
```

- Free counts for display boards: maintain counters updated on occupy/release (observer), not by scanning.

### Database design

```sql
CREATE TABLE spots (
  id              text PRIMARY KEY,
  lot_id          text NOT NULL,
  floor           smallint NOT NULL,
  type            text NOT NULL CHECK (type IN ('motorcycle','compact','large','ev')),
  distance_to_gate int NOT NULL,
  vehicle_plate   text UNIQUE,                   -- a vehicle can occupy only one spot
  occupied_at     timestamptz
);
CREATE INDEX spots_free_idx ON spots (lot_id, type, distance_to_gate) WHERE vehicle_plate IS NULL;

CREATE TABLE tickets (
  id          text PRIMARY KEY,
  spot_id     text NOT NULL REFERENCES spots(id),
  plate       text NOT NULL,
  entry_gate  text NOT NULL,
  entry_at    timestamptz NOT NULL,
  exit_at     timestamptz,
  amount_minor bigint,
  status      text NOT NULL CHECK (status IN ('active','paid','lost'))
);
CREATE UNIQUE INDEX one_active_ticket_per_plate ON tickets (plate) WHERE status = 'active';
```

### Extensions to prepare

- Reservations: a `held_until` on spots, allocator skips held spots.
- Different pricing by time of day: new `PricingStrategy` (or a composite of strategies).
- EV charging billing: decorator on pricing adding kWh charges.
- Lost ticket: flat penalty, lookup by plate via ANPR.

## Problem 2: Elevator System

### Requirements (clarified)

- Building with N floors and M elevators.
- Hall calls (up/down buttons on floors) and car calls (buttons inside the elevator).
- Each elevator: current floor, direction, door state, capacity.
- Dispatcher assigns hall calls to elevators using a pluggable strategy.
- Simulation with discrete time ticks (1 tick = move one floor or door action).
- Emergency stop, maintenance mode.

### Design

```mermaid
classDiagram
  class Building { +floors +elevators: Elevator[] +dispatcher: Dispatcher }
  class Elevator {
    -id -floor -direction -door -stops: SortedSet
    -state: ElevatorState
    +addStop(floor)
    +tick()
  }
  class ElevatorState { <<interface>> +tick(e) }
  class Idle
  class MovingUp
  class MovingDown
  class DoorsOpen
  class Maintenance
  class Dispatcher { +onHallCall(floor, dir) }
  class DispatchStrategy { <<interface>> +choose(elevators, call) Elevator }
  class NearestCar
  class LeastLoaded
  class ZoneBased
  Elevator --> ElevatorState
  ElevatorState <|.. Idle
  ElevatorState <|.. MovingUp
  ElevatorState <|.. MovingDown
  ElevatorState <|.. DoorsOpen
  ElevatorState <|.. Maintenance
  Building --> Dispatcher
  Dispatcher --> DispatchStrategy
  DispatchStrategy <|.. NearestCar
  DispatchStrategy <|.. LeastLoaded
  DispatchStrategy <|.. ZoneBased
```

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> MovingUp: stop above
  Idle --> MovingDown: stop below
  Idle --> DoorsOpen: stop at current floor
  MovingUp --> DoorsOpen: reached a stop
  MovingDown --> DoorsOpen: reached a stop
  DoorsOpen --> MovingUp: more stops above (continuing up)
  DoorsOpen --> MovingDown: more stops below
  DoorsOpen --> Idle: no stops
  Idle --> Maintenance: admin
  Maintenance --> Idle: admin
```

### Scheduling algorithm (SCAN / LOOK)

Like a disk head: keep moving in the current direction serving all stops in that direction; reverse only when no stops remain ahead (LOOK). Prevents starvation and the zig-zag of naive FCFS.

```ts
class Elevator {
  private up = new Set<number>(); private down = new Set<number>();
  constructor(readonly id: string, public floor = 0, public direction: 'up' | 'down' | 'idle' = 'idle') {}

  addStop(f: number) { (f >= this.floor ? this.up : this.down).add(f); }

  nextTarget(): number | null {
    const ups = [...this.up].filter(f => f >= this.floor).sort((a, b) => a - b);
    const downs = [...this.down].filter(f => f <= this.floor).sort((a, b) => b - a);
    if (this.direction !== 'down' && ups.length) return ups[0]!;
    if (downs.length) return downs[0]!;
    return ups[0] ?? null;
  }
}
```

Dispatch strategy "nearest suitable car" cost function:
- Car idle: cost = distance.
- Car moving toward the call in the same direction: cost = distance.
- Car moving away or opposite: cost = distance to its turnaround + distance back (penalized).
- Add load factor if near capacity.

### Concurrency discussion

Real controllers run an event loop per elevator with a message queue (actor model): hall calls are messages, ticks are messages. No shared mutable state, so no locks. Mention this: actor model is a strong answer for "how do you make it thread safe".

## Drills

1. Timed 75 minute mock: Parking Lot from a blank file, then compare with this solution.
2. Timed 75 minute mock: Elevator.
3. Explain SCAN vs LOOK vs FCFS out loud with a drawing.

## POC: Both, Fully Tested

### Requirements

- Parking lot: in-memory implementation + Postgres repository variant behind a port; concurrency test with 200 cars entering via 4 gates simultaneously (no spot assigned twice); pricing unit tests including caps and free minutes; display board updated via observer.
- Elevator: discrete time simulator with 20 floors and 4 elevators; three dispatch strategies; a CLI visualization (ASCII per tick); metrics: average wait time and average travel time for a random workload (morning rush: most calls from floor 0 going up).

### Acceptance criteria

- [ ] Adding a new vehicle type touches only the FIT table and a Vehicle subclass.
- [ ] Concurrency test: 200 cars, 0 duplicate spot assignments, 0 lost spots.
- [ ] Elevator: no call waits forever (starvation test with adversarial workload).
- [ ] README table comparing dispatch strategies on average wait time for 3 workloads.

### Stretch goals

- Destination dispatch (passengers enter their destination in the lobby; group by destination).
- Persist elevator events and replay a day for debugging.

## Interview questions

1. Design a parking lot. How do you handle multiple entry gates at once?
2. How would you add reservations? EV charging fees?
3. Design an elevator system. Which scheduling algorithm and why?
4. How do you make the elevator controller thread safe?
5. What patterns did you use and why at each point?

## Common mistakes

- Starting with code before clarifying vehicle and spot types.
- Giant `ParkingLot` class with pricing, allocation, and display logic inside.
- Elevator FCFS scheduling (zig zags, starvation).
- No mention of concurrency.

## Rabbit hole

**Core**
- awesome-low-level-design (problems + solutions in many languages): https://github.com/ashishps1/awesome-low-level-design
- Elevator algorithm (SCAN) explained: https://en.wikipedia.org/wiki/Elevator_algorithm

**Go deeper**
- Actor model overview: https://en.wikipedia.org/wiki/Actor_model
- Destination dispatch: https://en.wikipedia.org/wiki/Destination_dispatch
- Elevator Saga (a JS game where you program elevators, great practice): https://play.elevatorsaga.com

**Watch**
- Concept && Coding, parking lot and elevator LLD (video): https://www.youtube.com/@ConceptandCoding

## Done checklist

- [ ] Two timed mocks done and self scored with the rubric
- [ ] Parking lot with concurrency test
- [ ] Elevator simulator with strategy comparison
- [ ] Journal entry written
