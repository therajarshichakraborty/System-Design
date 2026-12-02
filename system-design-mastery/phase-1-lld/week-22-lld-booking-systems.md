# Week 22: Booking Systems (BookMyShow, Hotel Booking)

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

Booking systems are the perfect LLD plus database plus concurrency problem: inventory that cannot be oversold, temporary holds, payments that may fail, cancellations and refunds, and pricing rules. BookMyShow is among the most asked LLD questions in India. You already built the concurrency core in week 18 (`seat-lock`); this week you design the full system around it.

## Learning outcomes

- Model catalog (movies, theatres, screens, shows, seat layouts) separately from inventory (show seats) and transactions (holds, bookings, payments).
- Design hold, pay, confirm flows with expiry and idempotency.
- Model hotel inventory by date (per night availability) and date range bookings.
- Apply strategies for pricing and cancellation policies; observers for notifications.

## Part 1: BookMyShow

### Requirements (clarified)

- Browse: cities -> movies now showing -> theatres and shows by date.
- Seat layout per screen with seat types (silver, gold, recliner) and per show pricing by type.
- Select seats -> hold for 10 minutes -> pay -> confirm booking -> e-ticket.
- Cancellation up to 2 hours before showtime with refund per policy.
- Offers and coupons (strategy).
- Concurrency: thousands of users on a blockbuster's first day show.
- Out of scope: food ordering, reviews (extensions).

### Entities

```mermaid
classDiagram
  class City
  class Movie { +id +title +durationMin +languages +certification }
  class Theatre { +id +cityId +name +address }
  class Screen { +id +theatreId +name +layout: SeatLayout }
  class SeatLayout { +rows: Row[] }
  class Seat { +id +row +number +type: SeatType }
  class Show { +id +movieId +screenId +startsAt +language +format +pricing: Map~SeatType, Money~ }
  class ShowSeat { +showId +seatId +status +holdId? +version }
  class Hold { +id +userId +showId +seatIds +expiresAt +status }
  class Booking { +id +holdId +userId +amount +status }
  class Payment { +id +bookingId +status +providerRef }
  City "1" o-- "*" Theatre
  Theatre "1" *-- "*" Screen
  Screen "1" *-- "1" SeatLayout
  SeatLayout "1" *-- "*" Seat
  Show "*" --> "1" Movie
  Show "*" --> "1" Screen
  Show "1" *-- "*" ShowSeat
  Hold "1" --> "*" ShowSeat
  Booking "1" --> "1" Hold
  Booking "1" --> "*" Payment
```

Key modeling insight: `Seat` is physical (belongs to a screen layout, static). `ShowSeat` is inventory (one row per seat per show, changes status). Never put `status` on `Seat`.

### Booking flow

```mermaid
sequenceDiagram
  actor U as User
  participant API
  participant Inv as SeatInventory
  participant Pay as PaymentGateway
  participant N as Notifier
  U->>API: POST /holds {showId, seatIds} (Idempotency-Key)
  API->>Inv: hold(seats) atomic, all or nothing
  Inv-->>API: holdId, expiresAt (now + 10 min)
  API-->>U: 201 hold + price breakdown
  U->>API: POST /holds/{id}/pay {method}
  API->>Pay: charge(amount, idemKey=holdId)
  Pay-->>API: success (or webhook later)
  API->>Inv: confirm(holdId) -> seats BOOKED, booking CONFIRMED
  API->>N: BookingConfirmed (email, SMS, ticket QR)
  API-->>U: booking
  Note over API,Inv: If payment fails or hold expires,<br/>seats return to AVAILABLE
```

Edge case interviewers love: **payment succeeds after the hold expired** (user took 11 minutes, or the webhook arrived late). Options: (a) extend hold while payment is "in progress" (mark hold `paying` with a longer TTL), (b) if seats were already re-sold, auto refund and notify. Real systems do (a) plus (b) as a safety net.

### Pricing and offers (Strategy + Chain)

```ts
interface PriceRule { apply(ctx: PriceContext, current: Money): Money }
// base price by seat type -> weekend surge -> coupon -> bank offer -> convenience fee -> tax
const pipeline: PriceRule[] = [basePrice, weekendSurge, couponRule, bankOffer, convenienceFee, gst];
const total = pipeline.reduce((m, r) => r.apply(ctx, m), Money.zero('INR'));
```

Store a price **breakdown** on the booking (snapshot) for invoices and refunds.

### Cancellation policy (Strategy)

```ts
interface CancellationPolicy { refund(booking: Booking, now: Date, show: Show): Money }
class TieredRefund implements CancellationPolicy {
  refund(b: Booking, now: Date, s: Show) {
    const hours = (+s.startsAt - +now) / 3_600_000;
    if (hours < 2) return Money.zero(b.currency);
    if (hours < 24) return b.amount.multiply(0.5, 'FLOOR');
    return b.amount.subtract(b.convenienceFee);
  }
}
```

### Database design

```sql
CREATE TABLE movies (id uuid PRIMARY KEY, title text NOT NULL, duration_min int NOT NULL CHECK (duration_min > 0), certification text);
CREATE TABLE theatres (id uuid PRIMARY KEY, city_id uuid NOT NULL, name text NOT NULL);
CREATE TABLE screens (id uuid PRIMARY KEY, theatre_id uuid NOT NULL REFERENCES theatres(id), name text NOT NULL);
CREATE TABLE seats (
  id uuid PRIMARY KEY, screen_id uuid NOT NULL REFERENCES screens(id),
  row_label text NOT NULL, number int NOT NULL, type text NOT NULL,
  UNIQUE (screen_id, row_label, number)
);

CREATE TABLE shows (
  id          uuid PRIMARY KEY,
  movie_id    uuid NOT NULL REFERENCES movies(id),
  screen_id   uuid NOT NULL REFERENCES screens(id),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  pricing     jsonb NOT NULL,                    -- {"silver": 25000, "gold": 35000}
  CHECK (ends_at > starts_at),
  EXCLUDE USING gist (screen_id WITH =, tstzrange(starts_at, ends_at) WITH &&)  -- no overlapping shows on a screen
);
CREATE INDEX ON shows (movie_id, starts_at);

CREATE TABLE show_seats (
  show_id     uuid NOT NULL REFERENCES shows(id),
  seat_id     uuid NOT NULL REFERENCES seats(id),
  status      text NOT NULL DEFAULT 'available' CHECK (status IN ('available','held','booked')),
  hold_id     uuid,
  held_until  timestamptz,
  PRIMARY KEY (show_id, seat_id)
);
CREATE INDEX ON show_seats (hold_id);

CREATE TABLE holds (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  show_id     uuid NOT NULL REFERENCES shows(id),
  status      text NOT NULL CHECK (status IN ('active','paying','confirmed','expired','released')),
  expires_at  timestamptz NOT NULL,
  price_breakdown jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON holds (status, expires_at) WHERE status IN ('active','paying');

CREATE TABLE bookings (
  id            uuid PRIMARY KEY,
  hold_id       uuid NOT NULL UNIQUE REFERENCES holds(id),
  user_id       uuid NOT NULL,
  amount_minor  bigint NOT NULL,
  status        text NOT NULL CHECK (status IN ('confirmed','cancelled')),
  ticket_code   text NOT NULL UNIQUE,
  created_at    timestamptz NOT NULL DEFAULT now()
);
```

Show seats are generated when a show is created (one row per physical seat): for a 300 seat screen, 300 rows. That is fine; the alternative (only storing taken seats) makes "hold any 4 adjacent seats" harder.

## Part 2: Hotel Booking

### What is different

- Inventory is **per room type per night**, not per individual seat. Guests book "a deluxe room" for a date range; specific room numbers are assigned at check-in.
- Overbooking is a business decision (airlines and hotels do it deliberately).
- Prices vary per night (dynamic pricing).

### Inventory model (the key decision)

| Option | How | Pros | Cons |
|---|---|---|---|
| A. Count per room type per night | `room_inventory(hotel_id, room_type_id, night, total, booked)` | Simple atomic update, scales well, supports overbooking (`booked <= total * 1.1`) | Room number assignment later |
| B. Per physical room bookings with range exclusion | `EXCLUDE (room_id WITH =, stay WITH &&)` | Exact, assigned upfront | Need to search for a free room, harder for flexible assignment |

Option A booking a 3 night stay atomically:

```sql
UPDATE room_inventory
SET booked = booked + 1
WHERE hotel_id = $1 AND room_type_id = $2
  AND night >= $3 AND night < $4            -- check-in inclusive, check-out exclusive
  AND booked < total;
-- must update exactly (nights) rows; if fewer, ROLLBACK (some night is full)
```

Wrap in a transaction; rows are locked in index order so concurrent bookings for overlapping ranges do not deadlock (keep a consistent `ORDER BY night` if you lock with SELECT FOR UPDATE first).

```sql
CREATE TABLE room_types (
  id uuid PRIMARY KEY, hotel_id uuid NOT NULL, name text NOT NULL, max_guests int NOT NULL
);
CREATE TABLE room_inventory (
  hotel_id      uuid NOT NULL,
  room_type_id  uuid NOT NULL REFERENCES room_types(id),
  night         date NOT NULL,
  total         int  NOT NULL CHECK (total >= 0),
  booked        int  NOT NULL DEFAULT 0 CHECK (booked >= 0),
  price_minor   bigint NOT NULL,
  PRIMARY KEY (hotel_id, room_type_id, night),
  CHECK (booked <= total)                        -- or total * overbook_factor
);
CREATE TABLE reservations (
  id            uuid PRIMARY KEY,
  hotel_id      uuid NOT NULL,
  room_type_id  uuid NOT NULL,
  guest_id      uuid NOT NULL,
  check_in      date NOT NULL,
  check_out     date NOT NULL,
  status        text NOT NULL CHECK (status IN ('pending','confirmed','cancelled','checked_in','checked_out','no_show')),
  amount_minor  bigint NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  CHECK (check_out > check_in)
);
```

## Drills

1. Timed mock: BookMyShow LLD in 75 minutes (classes + hold/confirm code, in memory).
2. Timed mock: Hotel booking in 60 minutes.
3. Write the full list of edge cases for the booking flow (at least 12) and how each is handled.

## POC: Movie Booking Service

### Requirements

- Admin: create movies, theatres, screens with layouts (JSON layout input), shows (overlap prevented by the exclusion constraint).
- Users: list shows by city/movie/date, seat map, hold specific seats or best N, pay (mock gateway with webhook), confirm, cancel with policy refund.
- Hold expiry sweeper (every 30 s, `SKIP LOCKED` batch) + lazy expiry on read.
- Pricing pipeline with a coupon and a bank offer.
- Notifications via an observer (log + email stub).
- Load test the first minute of a blockbuster: 2,000 users, 300 seats.

### Acceptance criteria

- [ ] 0 double bookings in the load test (invariant SQL).
- [ ] A late payment webhook after expiry triggers an automatic refund if seats were re-sold, or confirms if they were still free.
- [ ] Creating an overlapping show on the same screen fails at the database.
- [ ] Cancellation refund matches the policy for 3 time windows (tests with a fake clock).

### Stretch goals

- Hotel booking as a second module reusing pricing and notification components.
- Waitlist: when a hold expires, notify the next waiting user.

## Interview questions

1. Design BookMyShow. Where is the concurrency risk and how do you remove it?
2. Why separate `Seat` and `ShowSeat`?
3. What happens if payment succeeds after the hold expired?
4. How is hotel inventory different from cinema inventory?
5. How do you support overbooking?
6. How would you scale seat holds for a cricket World Cup final sale? (Preview of HLD: virtual queue, Redis holds, sharding by show.)

## Common mistakes

- Status on the physical seat.
- Locking the whole show for each booking (kills throughput).
- Forgetting hold expiry.
- Calling the payment provider inside the DB transaction.

## Rabbit hole

**Core**
- PostgreSQL Range Types and exclusion constraints: https://www.postgresql.org/docs/current/rangetypes.html
- awesome-low-level-design, BookMyShow and hotel booking: https://github.com/ashishps1/awesome-low-level-design

**Go deeper**
- Hello Interview, Ticketmaster system design breakdown: https://www.hellointerview.com/learn/system-design/problem-breakdowns/ticketmaster
- Overbooking (revenue management): https://en.wikipedia.org/wiki/Overselling
- Airbnb, Avoiding double payments in a distributed payments system: https://medium.com/airbnb-engineering/avoiding-double-payments-in-a-distributed-payments-system-2981f6b070bb

## Done checklist

- [ ] Two timed mocks scored
- [ ] Edge case list written
- [ ] Movie booking POC with load test and late webhook handling
- [ ] Journal entry written
