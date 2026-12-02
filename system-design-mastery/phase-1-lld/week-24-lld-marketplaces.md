# Week 24: Marketplaces (Food Delivery, Ride Sharing)

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

Marketplace problems (Swiggy/Zomato, Uber/Ola, Rapido) combine everything: multiple actor types, long running order lifecycles, matching and assignment algorithms, pricing, notifications, and concurrency (one delivery partner, many orders). They are also the most natural bridge to HLD (week 47 scales ride hailing to millions).

## Learning outcomes

- Model multi actor systems (customer, restaurant, delivery partner, driver, rider, admin).
- Design order and trip state machines with role based transitions.
- Implement assignment strategies (nearest, least busy, batching) behind interfaces.
- Handle concurrent assignment (two orders, one partner) and timeouts (partner does not respond).
- Design the database for orders, trips, and location history.

## Part 1: Food Delivery

### Requirements (clarified)

- Customers browse restaurants near them, view menus, add items to cart (one restaurant per cart), place order, pay, track.
- Restaurants accept or reject orders, mark preparing, ready for pickup.
- Delivery partners go online/offline, receive assignment offers, accept or decline (30 s timeout), pick up, deliver.
- Assignment strategy pluggable; reassign on decline or timeout.
- Pricing: item total + delivery fee (distance based) + surge + packaging + taxes - coupons.
- Ratings for restaurant and partner after delivery.
- Out of scope: live map rendering, scheduled orders, group orders.

### Order state machine

```mermaid
stateDiagram-v2
  [*] --> PLACED: customer pays
  PLACED --> ACCEPTED: restaurant accepts
  PLACED --> REJECTED: restaurant rejects / timeout
  ACCEPTED --> PREPARING
  PREPARING --> READY: restaurant marks ready
  ACCEPTED --> PARTNER_ASSIGNED: partner accepts (can happen in parallel with preparing)
  PREPARING --> PARTNER_ASSIGNED
  READY --> PICKED_UP: partner confirms pickup (needs partner assigned)
  PARTNER_ASSIGNED --> PICKED_UP
  PICKED_UP --> DELIVERED: OTP verified
  PLACED --> CANCELLED: customer cancels
  ACCEPTED --> CANCELLED: customer cancels (fee)
  REJECTED --> [*]
  DELIVERED --> [*]
  CANCELLED --> [*]
```

Real design note: preparation and partner assignment are **parallel tracks**. Model them as two sub state fields (`kitchenStatus`, `deliveryStatus`) rather than one linear enum. This is the kind of insight that impresses interviewers.

```ts
type KitchenStatus = 'pending' | 'accepted' | 'preparing' | 'ready' | 'rejected';
type DeliveryStatus = 'unassigned' | 'offered' | 'assigned' | 'picked_up' | 'delivered';

const allowed: Record<Role, Array<{ from: Partial<OrderState>; action: string }>> = {
  restaurant: [{ from: { kitchen: 'pending' }, action: 'accept' }, /* ... */],
  partner:    [{ from: { delivery: 'offered' }, action: 'acceptOffer' }, { from: { delivery: 'assigned', kitchen: 'ready' }, action: 'pickup' }],
  customer:   [{ from: { kitchen: 'pending' }, action: 'cancel' }],
};
```

### Classes

```mermaid
classDiagram
  class Order { +id +customerId +restaurantId +items +kitchen: KitchenStatus +delivery: DeliveryStatus +partnerId? +priceBreakdown }
  class AssignmentService { +assign(order) +onDecline(order, partner) +onTimeout(order, partner) }
  class AssignmentStrategy { <<interface>> +rank(order, partners) Partner[] }
  class NearestAvailable
  class LeastBusyNearby
  class BatchingStrategy
  class PartnerRegistry { +online(partner, location) +offline(partner) +nearby(location, radiusKm) Partner[] }
  class DeliveryFeeStrategy { <<interface>> +fee(distanceKm, surge) Money }
  class OrderEvents { <<observer>> }
  AssignmentService --> AssignmentStrategy
  AssignmentService --> PartnerRegistry
  AssignmentStrategy <|.. NearestAvailable
  AssignmentStrategy <|.. LeastBusyNearby
  AssignmentStrategy <|.. BatchingStrategy
```

### Assignment with offers and timeouts

```mermaid
sequenceDiagram
  participant AS as AssignmentService
  participant P1 as Partner 1
  participant P2 as Partner 2
  AS->>AS: rank candidates via strategy
  AS->>P1: offer(order) with 30s expiry
  Note over P1: no response
  AS->>AS: timeout -> mark P1 declined for this order
  AS->>P2: offer(order)
  P2-->>AS: accept
  AS->>AS: atomically set order.partner = P2 if still unassigned AND P2 still free
```

Concurrency: a partner might accept two offers at the same instant (offers for two orders). Make "partner becomes busy" atomic:

```sql
UPDATE partners SET current_order_id = $2, status = 'busy'
WHERE id = $1 AND status = 'available'
RETURNING id;   -- 0 rows: partner already took another order, withdraw this offer
```

Distance: Haversine for straight line in LLD; mention road distance via a routing service (OSRM, Google) in HLD.

```ts
const haversineKm = (a: LatLng, b: LatLng) => {
  const R = 6371, toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
```

## Part 2: Ride Sharing (core LLD)

### Requirements

- Rider requests a ride (pickup, drop, vehicle type: bike, auto, mini, sedan).
- Fare estimate before booking (base + per km + per minute, surge multiplier).
- Match with nearby available drivers of that type (offer, accept, timeout, next).
- Trip lifecycle: REQUESTED -> DRIVER_ASSIGNED -> DRIVER_ARRIVED -> IN_PROGRESS (OTP) -> COMPLETED -> PAID; cancellations with fees by stage.
- Ratings both ways.

### Key strategies

- `FareStrategy` per vehicle type (bike and auto have different formulas), `SurgeStrategy` (demand/supply ratio per area, capped).
- `MatchingStrategy`: nearest ETA, highest rated within radius, or batch matching (collect requests for 2 seconds, solve as an assignment problem to minimize total pickup time: Hungarian algorithm for small batches, greedy for large).

### Database design (shared shape for both problems)

```sql
CREATE TABLE partners (                          -- delivery partners or drivers
  id                uuid PRIMARY KEY,
  kind              text NOT NULL CHECK (kind IN ('delivery','driver')),
  vehicle_type      text NOT NULL,
  status            text NOT NULL CHECK (status IN ('offline','available','offered','busy')),
  current_job_id    uuid,
  last_lat          double precision,
  last_lng          double precision,
  last_seen_at      timestamptz,
  rating_sum        int NOT NULL DEFAULT 0,
  rating_count      int NOT NULL DEFAULT 0
);
CREATE INDEX ON partners (kind, vehicle_type, status);   -- geo index comes in week 42 (PostGIS / H3)

CREATE TABLE orders (
  id                uuid PRIMARY KEY,
  customer_id       uuid NOT NULL,
  restaurant_id     uuid NOT NULL,
  kitchen_status    text NOT NULL,
  delivery_status   text NOT NULL,
  partner_id        uuid REFERENCES partners(id),
  price_breakdown   jsonb NOT NULL,
  total_minor       bigint NOT NULL,
  delivery_otp_hash text NOT NULL,
  placed_at         timestamptz NOT NULL DEFAULT now(),
  delivered_at      timestamptz,
  version           int NOT NULL DEFAULT 0
);
CREATE INDEX ON orders (customer_id, placed_at DESC);
CREATE INDEX ON orders (restaurant_id, kitchen_status) WHERE kitchen_status IN ('pending','accepted','preparing');

CREATE TABLE order_items (
  order_id        uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id    uuid NOT NULL,
  name_snapshot   text NOT NULL,
  unit_price_minor bigint NOT NULL,
  qty             int NOT NULL CHECK (qty > 0),
  PRIMARY KEY (order_id, menu_item_id)
);

CREATE TABLE assignment_offers (
  id          bigserial PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES orders(id),
  partner_id  uuid NOT NULL REFERENCES partners(id),
  offered_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  outcome     text CHECK (outcome IN ('accepted','declined','expired','withdrawn')),
  UNIQUE (order_id, partner_id)               -- never offer the same order twice to the same partner
);

CREATE TABLE order_events (                   -- audit and tracking timeline
  id        bigserial PRIMARY KEY,
  order_id  uuid NOT NULL REFERENCES orders(id),
  actor     text NOT NULL,                    -- 'customer:..', 'restaurant:..', 'partner:..', 'system'
  event     text NOT NULL,
  data      jsonb NOT NULL DEFAULT '{}',
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON order_events (order_id, at);
```

Note: high frequency location pings (every 4 s) do NOT go to Postgres rows per ping in production; they go to an in-memory geo index and a stream (week 47). For this LLD POC, updating `last_lat/last_lng` is fine.

## Drills

1. Timed mock: food delivery LLD in 90 minutes (in memory).
2. Timed mock: ride sharing LLD in 75 minutes.
3. Write the cancellation fee matrix for ride sharing (stage x who cancels) and implement as a strategy.

## POC: Food Delivery Core

### Requirements

- In-memory or Postgres backed (your choice; Postgres recommended for the concurrency part).
- Actors simulated by a script: 20 restaurants, 50 partners moving on a grid, 200 orders over 10 simulated minutes.
- Order state machine with role checks; illegal transitions return typed errors.
- Assignment service with offers, 30 s timeouts (simulated clock), reassignment, and 2 strategies.
- Price breakdown pipeline (reuse week 22 approach).
- Observer based notifications per event (log).
- Metrics from the simulation: average assignment time, offer acceptance rate, average delivery time, per strategy.

### Acceptance criteria

- [ ] No partner is ever assigned two active orders (invariant check over the whole simulation).
- [ ] An order never goes PICKED_UP before kitchen READY.
- [ ] Timeouts reassign correctly; the same partner is never offered the same order twice.
- [ ] Strategy comparison table in README.

### Stretch goals

- Batching: one partner carries two orders from the same restaurant.
- Ride sharing core as a second module reusing assignment and state machine utilities.

## Interview questions

1. Design Swiggy/Zomato's order lifecycle. How do you model parallel kitchen and delivery progress?
2. How do you assign delivery partners? What if a partner does not respond?
3. How do you prevent a partner from getting two orders at once?
4. Design the fare calculation for a ride hailing app with surge.
5. What changes when you go from 100 to 100,000 concurrent partners? (Preview of HLD.)

## Common mistakes

- One giant linear status enum for parallel processes.
- No offer expiry.
- Storing every GPS ping as a DB row.
- Forgetting snapshots of item names and prices on the order.

## Rabbit hole

**Core**
- awesome-low-level-design, food delivery and ride sharing: https://github.com/ashishps1/awesome-low-level-design
- Haversine formula: https://en.wikipedia.org/wiki/Haversine_formula

**Go deeper**
- Hungarian algorithm (assignment problem): https://en.wikipedia.org/wiki/Hungarian_algorithm
- Uber engineering blog (dispatch, marketplace): https://www.uber.com/blog/engineering/
- Swiggy Bytes (Swiggy's engineering blog): https://bytes.swiggy.com

## Done checklist

- [ ] Two timed mocks scored
- [ ] Food delivery simulation with invariants and strategy comparison
- [ ] Journal entry written
