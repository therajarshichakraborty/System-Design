# Week 06: Structural Patterns Part 1 (Adapter, Facade, Proxy, Decorator)

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

These four patterns are the backbone of integration code: wrapping vendor SDKs, simplifying subsystems, adding caching, logging, retries, auth, and metrics without touching business logic. Every backend you build will use all four, and every HLD component (API gateway, sidecar, CDN, service mesh) is one of these patterns at system scale.

## Learning outcomes

- Implement Adapter, Facade, Proxy, and Decorator in TS and tell them apart by intent.
- Wrap third party APIs behind domain interfaces (anti corruption at the code level).
- Stack decorators for cross cutting concerns (retry, timeout, logging, metrics, caching).
- Use JS `Proxy` objects and higher order functions as lightweight versions.

## Concepts

All four wrap an object. The difference is **intent**:

| Pattern | Interface of wrapper vs wrapped | Purpose |
|---|---|---|
| Adapter | Different | Make an incompatible interface fit the one you need |
| Facade | New, simpler | Hide a complex subsystem behind one entry point |
| Proxy | Same | Control access (lazy, cache, auth, remote, rate limit) |
| Decorator | Same | Add behaviour, composable in layers |

### 1. Adapter

```ts
// Your domain port (week 4)
export interface PaymentGateway {
  charge(i: { amount: Money; customerRef: string; idempotencyKey: string }): Promise<Result<ChargeId, PaymentError>>;
  refund(chargeId: ChargeId, amount: Money): Promise<Result<RefundId, PaymentError>>;
}

// Adapter for a vendor with a different shape
class RazorpayAdapter implements PaymentGateway {
  constructor(private rp: RazorpayLikeClient) {}

  async charge({ amount, customerRef, idempotencyKey }: ChargeInput) {
    try {
      const res = await this.rp.payments.create({
        amount: Number(amount.minorUnits),     // vendor wants paise as number
        currency: amount.currency,
        customer_id: customerRef,
        notes: { idem: idempotencyKey },
      });
      return Ok(res.id as ChargeId);
    } catch (e) {
      return Err(mapRazorpayError(e));         // vendor errors -> domain errors
    }
  }
  async refund(id: ChargeId, amount: Money) { /* ... */ }
}
```

The adapter is where **vendor vocabulary stops**. Nothing past it knows Razorpay exists. At system level this is DDD's anti corruption layer (week 13).

### 2. Facade

```ts
// Subsystems: inventory, pricing, payments, shipping, notifications, each with its own API
export class CheckoutFacade {
  constructor(
    private inventory: InventoryService, private pricing: PricingService,
    private payments: PaymentGateway, private shipping: ShippingService, private notify: NotificationService,
  ) {}

  async checkout(cartId: CartId, user: UserId): Promise<Result<OrderId, CheckoutError>> {
    const reservation = await this.inventory.reserve(cartId);
    if (!reservation.ok) return reservation;
    const quote = await this.pricing.quote(cartId);
    const charge = await this.payments.charge({ amount: quote.total, customerRef: user, idempotencyKey: `chk_${cartId}` });
    if (!charge.ok) { await this.inventory.release(reservation.value); return charge; }
    const order = await this.shipping.createShipment(cartId);
    await this.notify.send(/* ... */);
    return Ok(order);
  }
}
```

Facades simplify for the common case; power users can still access subsystems directly. Danger: a facade that grows every method of every subsystem becomes a god object. At system level: API gateways and BFFs (backend for frontend) are facades.

### 3. Proxy

Same interface, controls access.

```ts
// Caching proxy
class CachingExchangeRates implements ExchangeRates {
  private cache = new Map<string, { value: number; expires: number }>();
  constructor(private inner: ExchangeRates, private ttlMs = 60_000, private now = Date.now) {}
  async rate(from: Currency, to: Currency) {
    const k = `${from}:${to}`;
    const hit = this.cache.get(k);
    if (hit && hit.expires > this.now()) return hit.value;
    const value = await this.inner.rate(from, to);
    this.cache.set(k, { value, expires: this.now() + this.ttlMs });
    return value;
  }
}
```

Proxy kinds: **virtual** (lazy init of heavy objects), **protection** (authorization checks), **remote** (local object representing something across the network, like a gRPC stub), **caching**, **logging**, **smart reference** (ref counting).

JS has a built in `Proxy`:

```ts
function readonlyView<T extends object>(target: T): Readonly<T> {
  return new Proxy(target, {
    set() { throw new Error('read only'); },
    deleteProperty() { throw new Error('read only'); },
  });
}
```

Used by Vue reactivity, MobX, Immer, and many ORMs.

### 4. Decorator

Same interface, **adds** behaviour, and decorators **stack**.

```ts
type Fn<A extends unknown[], R> = (...a: A) => Promise<R>;

const withTimeout = <A extends unknown[], R>(fn: Fn<A, R>, ms: number): Fn<A, R> =>
  (...a) => Promise.race([fn(...a), new Promise<R>((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms}ms`)), ms))]);

const withRetry = <A extends unknown[], R>(fn: Fn<A, R>, attempts = 3, baseMs = 100): Fn<A, R> =>
  async (...a) => {
    let last: unknown;
    for (let i = 0; i < attempts; i++) {
      try { return await fn(...a); }
      catch (e) { last = e; await sleep(baseMs * 2 ** i * (0.5 + Math.random())); } // backoff + jitter
    }
    throw last;
  };

const withLogging = <A extends unknown[], R>(name: string, fn: Fn<A, R>): Fn<A, R> =>
  async (...a) => {
    const t = performance.now();
    try { const r = await fn(...a); log.info({ name, ms: performance.now() - t }); return r; }
    catch (e) { log.error({ name, err: String(e) }); throw e; }
  };

// Order matters! Retry wraps timeout: each attempt gets its own timeout.
const fetchRates = withLogging('fetchRates', withRetry(withTimeout(rawFetchRates, 500), 3));
```

Class based decorator (GoF style):

```ts
class MetricsPaymentGateway implements PaymentGateway {
  constructor(private inner: PaymentGateway, private metrics: Metrics) {}
  async charge(i: ChargeInput) {
    const end = this.metrics.timer('payment_charge_seconds');
    const r = await this.inner.charge(i);
    end({ outcome: r.ok ? 'ok' : r.error.type });
    return r;
  }
  refund(id: ChargeId, m: Money) { return this.inner.refund(id, m); }
}
```

TS also has `@decorator` syntax (TC39 stage 3 decorators in TS 5+), which is syntax sugar for the same idea applied to class members. The GoF Decorator pattern does not require that syntax.

```mermaid
flowchart LR
  C[Caller] --> L[Logging] --> M[Metrics] --> R[Retry] --> T[Timeout] --> CB[Circuit breaker] --> A[RazorpayAdapter] --> V[(Razorpay API)]
```

This stack is what a service mesh sidecar (Envoy) does for you at system level (week 39).

### 5. Middleware is decorator + chain

Express, Hono, and Koa middleware are decorators over a request handler. Week 9 covers the chain of responsibility angle.

## Drills

1. Given one wrapper class, identify which of the four patterns it is from intent alone (do 10 examples from libraries you use).
2. Write `withCache(fn, ttl, keyFn)` as a decorator and a class proxy. Compare.
3. Explain why decorator order matters with retry and timeout. Draw both orders on a timeline.

## POC: `pay-bridge`

### Problem

Build a payment module that works with multiple providers behind one domain interface, with production grade wrappers.

### Requirements

Functional:
- `PaymentGateway` domain port: `charge`, `refund`, `getStatus`.
- Two adapters against mock vendor clients with deliberately different shapes: `StripeLikeMock` (amounts in cents as numbers, throws errors) and `RazorpayLikeMock` (amounts in paise, returns error objects).
- `CheckoutFacade` orchestrating inventory reserve, quote, charge, and compensation on failure.
- Decorators: logging, metrics (in-memory counters), retry with jitter (only for retryable errors), timeout, idempotency (same key returns the first result).
- Protection proxy: only users with role `billing_admin` can call `refund`.
- Mock vendors support failure injection: latency, 5xx rate, timeouts.

Non functional:
- Business code never imports a vendor client.
- A failing provider does not double charge (idempotency + retries are safe together).

### Database design

```sql
CREATE TABLE payments (
  id               text PRIMARY KEY,
  order_id         text NOT NULL,
  provider         text NOT NULL,
  provider_ref     text,
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  currency         char(3) NOT NULL,
  status           text NOT NULL CHECK (status IN ('initiated','succeeded','failed','refunded','partially_refunded')),
  idempotency_key  text NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON payments (order_id);

CREATE TABLE refunds (
  id            text PRIMARY KEY,
  payment_id    text NOT NULL REFERENCES payments(id),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  reason        text,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
```

### Milestones

1. Domain port + two adapters with error mapping and tests.
2. Decorator stack with failure injection tests.
3. Facade with compensation (release inventory if charge fails).
4. Protection proxy + idempotency decorator.

### Acceptance criteria

- [ ] With 30% injected 5xx errors, 1,000 checkouts produce 0 duplicate charges.
- [ ] Non retryable errors (card declined) are never retried.
- [ ] Switching provider is a one line change in the composition root.
- [ ] A user without `billing_admin` gets a typed `Forbidden` error from `refund`.

### Stretch goals

- Add a circuit breaker decorator (preview of week 39).
- Write webhook handling for the mock vendor with signature verification.

## Interview questions

1. Adapter vs Facade vs Proxy vs Decorator: how do you tell them apart?
2. Why should your payment interface not mirror the Stripe SDK?
3. What makes retries dangerous for payments, and how do idempotency keys fix it?
4. Decorators vs inheritance for adding logging: why decorators?
5. Give two system level examples of the proxy pattern.

## Common mistakes

- Leaking vendor types (`Stripe.Charge`) into domain code.
- Retrying everything, including 4xx and declines.
- Facades that become god classes.
- Putting the timeout outside the retry when you meant per attempt timeouts.

## Rabbit hole

**Core**
- Refactoring Guru structural patterns: https://refactoring.guru/design-patterns/structural-patterns
- Stripe, Designing robust and predictable APIs with idempotency: https://stripe.com/blog/idempotency

**Go deeper**
- AWS Builders' Library, Timeouts, retries, and backoff with jitter: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/
- MDN Proxy: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Proxy
- TypeScript 5 decorators: https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-0.html
- Hono middleware docs: https://hono.dev/docs/guides/middleware

**Watch**
- Christopher Okhravi, Decorator and Adapter episodes (video): https://www.youtube.com/@ChristopherOkhravi

## Done checklist

- [ ] Four patterns implemented and distinguished by intent
- [ ] `pay-bridge` with adapters, facade, decorators, proxy, failure injection
- [ ] Zero duplicate charges under failure injection
- [ ] Journal entry written
