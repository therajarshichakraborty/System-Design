# Week 39: Reliability Patterns and Distributed Rate Limiting

> Phase 2: High Level Design | Block H: Architecture and Operations | 12 to 15 hours

## Why this week matters

At scale, something is always failing: a slow dependency, a bad deploy, a noisy tenant, a region issue. Reliability is designing so that partial failures stay partial instead of cascading into outages. The patterns (timeouts, retries with backoff and jitter, circuit breakers, bulkheads, load shedding, rate limiting, graceful degradation) are asked in every senior interview and appear in every incident postmortem.

## Learning outcomes

- Explain cascading failures and retry storms, and design to prevent them.
- Set timeouts and deadlines correctly across a call chain; propagate deadlines.
- Use retries safely: idempotency, exponential backoff with jitter, retry budgets.
- Implement circuit breakers, bulkheads, and load shedding.
- Design distributed rate limiting with Redis (atomic Lua) and multi tier quotas.
- Plan graceful degradation and practice chaos engineering.

## Concepts

### 1. How outages cascade

```mermaid
flowchart LR
  DB[(DB slows down)] --> S[Service threads/conns wait] --> P[Pools exhausted] --> U[Upstream timeouts] --> R[Clients retry x3] --> L[3x load on a sick system] --> DB
```

Retry storms turn a slowdown into an outage. Every layer retrying 3 times across 4 layers is 3^4 = 81x amplification.

### 2. Timeouts and deadlines

- Every network call needs a timeout. Default library timeouts are often infinite or minutes.
- Set from latency data: slightly above the dependency's p99.9, and within the caller's remaining budget.
- **Deadline propagation:** pass the remaining time budget downstream (gRPC deadlines, a `X-Request-Deadline` header) so inner services stop work that nobody will wait for.

```ts
async function callWithDeadline<T>(fn: (signal: AbortSignal) => Promise<T>, deadlineAt: number, maxMs: number) {
  const budget = Math.min(maxMs, deadlineAt - Date.now());
  if (budget <= 0) throw new Error('DEADLINE_EXCEEDED');
  return fn(AbortSignal.timeout(budget));
}
```

### 3. Retries done right

- Only retry **idempotent** operations or those protected by idempotency keys.
- Only retry **transient** errors (timeouts, 503, connection reset), never 400/401/403/404/409/422.
- **Exponential backoff with full jitter:** `sleep = random(0, min(cap, base * 2^attempt))`.
- **Retry budgets:** cap retries to a percentage of total requests (for example 10%) per client; when the budget is exhausted, fail fast.
- Retry at one layer only (usually the outermost that knows the context), not at every layer.
- Honour `Retry-After`.

### 4. Circuit breaker

![Circuit breaker](../assets/images/circuit-breaker.png)

```ts
type State = 'closed' | 'open' | 'half_open';

export class CircuitBreaker {
  private state: State = 'closed';
  private failures = 0; private successes = 0; private openedAt = 0;
  private window: boolean[] = [];

  constructor(private opts = { windowSize: 20, failureRate: 0.5, minCalls: 10, cooldownMs: 10_000, halfOpenTrials: 3 }) {}

  async exec<T>(fn: () => Promise<T>, fallback?: () => T | Promise<T>): Promise<T> {
    if (this.state === 'open') {
      if (Date.now() - this.openedAt >= this.opts.cooldownMs) { this.state = 'half_open'; this.successes = 0; }
      else if (fallback) return fallback();
      else throw new Error('CIRCUIT_OPEN');
    }
    try {
      const r = await fn();
      this.record(true);
      return r;
    } catch (e) {
      this.record(false);
      if (fallback) return fallback();
      throw e;
    }
  }

  private record(ok: boolean) {
    if (this.state === 'half_open') {
      if (!ok) return this.trip();
      if (++this.successes >= this.opts.halfOpenTrials) { this.state = 'closed'; this.window = []; }
      return;
    }
    this.window.push(ok); if (this.window.length > this.opts.windowSize) this.window.shift();
    const fails = this.window.filter(x => !x).length;
    if (this.window.length >= this.opts.minCalls && fails / this.window.length >= this.opts.failureRate) this.trip();
  }
  private trip() { this.state = 'open'; this.openedAt = Date.now(); }
}
```

Breakers fail fast (protecting the caller's resources and giving the dependency room to recover) and enable fallbacks. One breaker per dependency (and per endpoint for big dependencies). In production: opossum (Node), Envoy outlier detection, service mesh policies.

### 5. Bulkheads

Isolate resources so one failing dependency cannot consume everything: separate connection pools, concurrency limits, or worker pools per dependency or per tenant class. Example: the PDF export feature gets max 5 concurrent jobs; checkout requests have their own pool that PDF traffic cannot exhaust.

```ts
const pdfLimiter = pLimit(5);
const searchLimiter = pLimit(50);
```

### 6. Load shedding and backpressure

When overloaded, reject early and cheaply rather than accepting work you will time out on.
- Signals: in-flight requests above a limit, event loop lag (Node!), queue wait time, CPU.
- Prioritize: shed low priority traffic first (analytics, prefetch), protect critical paths (checkout, login).
- **Adaptive concurrency limits** (like TCP congestion control): Netflix's concurrency-limits library adjusts limits by observed latency.
- Return 503 with `Retry-After`, never queue unboundedly.

### 7. Graceful degradation

Design what the product does when a dependency is down:
- Recommendations down -> show popular items (cached).
- Search down -> show categories.
- Payments provider A down -> route to provider B.
- LLM provider down -> fallback model, or queue the job and notify later.
- Read only mode during DB failover.
Make these explicit with feature flags and kill switches.

### 8. Distributed rate limiting

![Token bucket](../assets/images/token-bucket.png)

Where: at the edge (CDN/WAF for abuse), at the gateway (per API key/tenant quotas), in services (protect expensive operations), for outbound calls (respect third party limits like GitHub's 5,000 requests/hour per installation).

Redis sliding window counter with an atomic Lua script:

```lua
-- KEYS[1] = key prefix, ARGV[1] = now_ms, ARGV[2] = window_ms, ARGV[3] = limit
local now = tonumber(ARGV[1]); local window = tonumber(ARGV[2]); local limit = tonumber(ARGV[3])
local cur_start = now - (now % window)
local prev_start = cur_start - window
local cur_key = KEYS[1] .. ':' .. cur_start
local prev_key = KEYS[1] .. ':' .. prev_start
local cur = tonumber(redis.call('GET', cur_key) or '0')
local prev = tonumber(redis.call('GET', prev_key) or '0')
local weight = (window - (now - cur_start)) / window
local estimate = prev * weight + cur
if estimate >= limit then
  return {0, math.ceil(window - (now - cur_start))}
end
redis.call('INCR', cur_key)
redis.call('PEXPIRE', cur_key, window * 2)
return {1, 0}
```

Token bucket in Redis (store tokens and last refill in a hash, refill lazily in Lua) for burst tolerant API quotas.

Design considerations:
- **Atomicity:** Lua or `MULTI` so concurrent requests do not race.
- **Latency:** one Redis round trip per request; for very high QPS use local token buckets that sync periodically (approximate global limits), or a two tier (local fast path + global).
- **Failure mode:** if Redis is down, fail open (allow) for normal APIs, fail closed for abuse sensitive endpoints (login, OTP).
- **Hierarchical limits:** per user, per tenant, per plan, global. Return the most restrictive.
- **Fairness:** one noisy tenant should not starve others (per tenant buckets, weighted fair queuing for workers).

### 9. Chaos engineering

Hypothesis driven experiments in controlled conditions: "if the payment service has 500 ms extra latency, checkout p99 stays under 2 s and no orders are lost". Tools: Toxiproxy (network faults between services), Chaos Mesh / Litmus (Kubernetes), AWS FIS, your own failure injection middleware. Start in staging, keep a blast radius, automate.

## Drills

1. Compute retry amplification for your week 36 architecture if every service retries 3 times. Redesign retry placement.
2. For a checkout flow with 5 dependencies, write the degradation behaviour for each one being down.
3. Pick timeouts for a 3 hop chain with a 2 s user facing budget, given each dependency's p99.

## POC: Resilience Kit + Distributed Rate Limiter

### Requirements

Part A, `resilience-kit` (TS library):
- `withTimeout`, `withRetry` (full jitter, retryable predicate, budget), `CircuitBreaker` (sliding window, half open trials, events for metrics), `Bulkhead` (concurrency + queue limit), `withFallback`, `withDeadline` propagation via `AsyncLocalStorage`.
- Composable as decorators (week 6).
- Metrics hooks for each (state changes, rejections).

Part B, failure lab:
- Three services: `gateway` -> `catalog` -> `pricing`, plus `recommendations` (optional dependency).
- Toxiproxy between services to inject latency, errors, and connection resets.
- Experiments (k6 constant load 300 req/s), each with and without the kit:
  1. `pricing` latency +2 s for 60 s.
  2. `pricing` 50% errors.
  3. `recommendations` down completely (degrade to popular items).
  4. Retry storm: naive 3x retries at each hop vs single layer retries with budget.
  5. Overload: 3x traffic spike; load shedding by event loop lag keeps p99 of admitted requests stable.
- Charts: success rate, p99, and downstream request rate over time for each experiment.

Part C, distributed rate limiter:
- Hono middleware backed by Redis Lua (sliding window counter and token bucket), with per API key and per tenant limits, standard headers, and fail open/closed config per route.
- Correctness test: 5 app instances, 2,000 concurrent requests for a key with limit 100/min: exactly 100 allowed.
- Outbound limiter for a mock "GitHub API" with 5,000 req/hour per installation, shared across workers.

### Database design (quota config)

```sql
CREATE TABLE rate_limit_policies (
  id            text PRIMARY KEY,             -- 'plan:pro:api'
  algorithm     text NOT NULL CHECK (algorithm IN ('sliding_window','token_bucket')),
  limit_count   int NOT NULL,
  window_ms     int,
  refill_per_s  numeric,
  burst         int,
  fail_mode     text NOT NULL CHECK (fail_mode IN ('open','closed'))
);
CREATE TABLE tenant_limits (
  tenant_id   uuid NOT NULL,
  scope       text NOT NULL,                  -- 'api', 'llm_tokens', 'exports'
  policy_id   text NOT NULL REFERENCES rate_limit_policies(id),
  PRIMARY KEY (tenant_id, scope)
);
```

### Acceptance criteria

- [ ] Experiment 1 with the kit: gateway p99 stays under its 1 s budget (fast failures + fallbacks), without: cascades to timeouts.
- [ ] Experiment 4: request amplification measured (naive vs budgeted).
- [ ] Rate limiter exactness test passes across 5 instances.
- [ ] Redis down: open routes keep working, closed routes return 503.

### Stretch goals

- Adaptive concurrency limit (gradient algorithm) and compare with static limits.
- Envoy as a sidecar doing timeouts, retries, and outlier detection instead of the library; compare.

## Interview questions

1. How do you prevent cascading failures in a microservice architecture?
2. Explain exponential backoff with jitter. Why jitter?
3. What is a circuit breaker? What happens in the half open state?
4. Design a rate limiter for an API with 50 servers. How do you make it accurate and fast?
5. What should happen when Redis (used for rate limiting) is down?
6. How do you decide what to shed under overload?

## Common mistakes

- No timeouts, or the same timeout at every layer.
- Retries at every layer.
- Circuit breakers without fallbacks or metrics.
- Rate limiting only per IP (NAT, mobile carriers, botnets).

## Rabbit hole

**Core**
- AWS Builders' Library, Timeouts, retries, and backoff with jitter: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/
- AWS Architecture blog, Exponential Backoff And Jitter: https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
- Martin Fowler, Circuit Breaker: https://martinfowler.com/bliki/CircuitBreaker.html
- Stripe, Scaling your API with rate limiters: https://stripe.com/blog/rate-limiters

**Go deeper**
- AWS Builders' Library, Using load shedding to avoid overload: https://aws.amazon.com/builders-library/using-load-shedding-to-avoid-overload/
- AWS Builders' Library, Avoiding fallback in distributed systems: https://aws.amazon.com/builders-library/avoiding-fallback-in-distributed-systems/
- AWS Builders' Library, Workload isolation using shuffle sharding: https://aws.amazon.com/builders-library/workload-isolation-using-shuffle-sharding/
- Google SRE book, Handling Overload and Addressing Cascading Failures: https://sre.google/sre-book/handling-overload/ and https://sre.google/sre-book/addressing-cascading-failures/
- Netflix concurrency-limits: https://github.com/Netflix/concurrency-limits
- opossum (Node circuit breaker): https://github.com/nodeshift/opossum
- Toxiproxy: https://github.com/Shopify/toxiproxy
- Principles of Chaos Engineering: https://principlesofchaos.org
- Release It!, Michael Nygard (book): the origin of many of these patterns.

## Done checklist

- [ ] Retry amplification and degradation drills
- [ ] `resilience-kit` + failure lab charts
- [ ] Distributed rate limiter exactness test
- [ ] Q3 self assessment in the progress tracker
- [ ] Journal entry written
