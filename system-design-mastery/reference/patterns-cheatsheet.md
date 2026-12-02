# Patterns Cheat Sheet

Every GoF pattern plus JS native, architectural, and distributed systems patterns, one screen each line. TS skeletons for the most used ones.

![Design patterns map](../assets/images/design-patterns-map.png)

## 1. Creational

| Pattern | Intent | Use when | Avoid when | TS idiom |
|---|---|---|---|---|
| Singleton | One instance | Pools, config, loggers (create once, inject) | Per request state, global mutable state | ES module export |
| Factory Method | Defer which class to instantiate | Type chosen by input/config | Only one type | Registry map of constructors |
| Abstract Factory | Families of related objects | Must not mix families (AWS vs local suite) | Single product | Interface returning several products |
| Builder | Step by step construction, validation at end | Many optional params, cross field rules | 2 to 3 fields | Fluent builder, type-state builder |
| Prototype | Clone configured objects | Expensive setup, templates | Deep graphs with cycles | `structuredClone`, `clone()` |
| Object Pool | Reuse expensive objects | DB connections, workers | Cheap objects | `acquire/release` with timeout |

## 2. Structural

| Pattern | Intent | Use when | TS idiom |
|---|---|---|---|
| Adapter | Convert one interface to another | Wrapping vendor SDKs behind your port | Class implementing your interface, delegating |
| Facade | Simple entry to a complex subsystem | Checkout orchestration, SDK wrappers | Class with high level methods |
| Proxy | Same interface, control access | Caching, lazy loading, auth, remote stubs | Class wrapper or JS `Proxy` |
| Decorator | Same interface, add behaviour, stackable | Retry, timeout, logging, metrics | Higher order functions or wrapper classes |
| Composite | Treat trees uniformly | File systems, UI trees, org charts | Interface + leaf + container |
| Bridge | Split abstraction and implementation hierarchies | Two dimensions vary (report x renderer) | Abstraction holds implementation interface |
| Flyweight | Share intrinsic state | Millions of similar objects | Factory cache of frozen objects |

## 3. Behavioral

| Pattern | Intent | Use when | TS idiom |
|---|---|---|---|
| Strategy | Swap algorithms | Pricing, routing, assignment | Interface or function type + registry |
| State | Behaviour depends on internal state | Lifecycles with different behaviour per state | State classes or transition table |
| Observer | Notify dependents | Domain events, UI updates | Typed event emitter with unsubscribe |
| Command | Requests as objects | Undo/redo, queues, audit | `{ execute, undo }` objects, serializable jobs |
| Template Method | Fixed algorithm skeleton, variable steps | Frameworks, importers | Abstract class with hooks (or pass step functions) |
| Chain of Responsibility | Pass along handlers | Middleware, validation, approvals | `compose(middlewares)` with `next()` |
| Iterator | Traverse without exposing internals | Pagination, streams | Generators, async iterables |
| Mediator | Centralize many-to-many communication | Chat rooms, form fields, orchestrators | Mediator object handling messages |
| Memento | Snapshot and restore | Undo with snapshots, event sourcing snapshots | Frozen state objects |
| Visitor | Add operations over a structure | AST processing | Union + exhaustive handler map |
| Interpreter | Evaluate a small language | Query languages, rules engines | Parser to AST + evaluator/visitor |
| Specification | Composable business rules | Filters, eligibility, guards | `and/or/not` combinators over predicates |

## 4. JS/TS native patterns

| Pattern | Notes |
|---|---|
| Module pattern | ES modules: private by default, exports are the API |
| Factory functions + closures | Encapsulation without classes |
| Higher order functions | Decorators, middleware, strategies as functions |
| Middleware (onion) | Koa/Hono `compose`, before and after `next()` |
| Plugin architecture with hooks | Series, parallel, waterfall, bail hook types |
| Typed event emitter | Mapped types over an events record |
| Reactive store | `get/set/subscribe` (Zustand style) |
| Async iteration / generators | Constant memory streams and pagination |
| Branded types and smart constructors | Nominal typing on top of structural |
| Result/Option types | Errors as values for expected failures |
| Dependency injection via closures | `makeUseCase(deps)` returns the function |

## 5. Architectural patterns

| Pattern | Core idea |
|---|---|
| Layered | Presentation -> service -> data |
| Hexagonal / Clean / Onion | Domain at the centre, dependencies point inward, ports and adapters |
| Vertical slices | Organize by feature, not by layer |
| Modular monolith | One deployable, enforced module boundaries |
| Microservices | Independently deployable services owning their data |
| Event driven | Services react to published events |
| CQRS | Separate write and read models |
| Event sourcing | Events are the source of truth |
| BFF | Backend per client type |
| Strangler fig | Incrementally replace a legacy system |
| Anti corruption layer | Translate a foreign model at the boundary |
| Sidecar / service mesh | Cross cutting networking in a proxy next to the service |

## 6. Distributed systems patterns

| Pattern | Solves |
|---|---|
| Idempotency key | Safe retries |
| Transactional outbox | Atomic DB write + event publish |
| Inbox / idempotent consumer | At least once delivery without double effects |
| Saga (choreography / orchestration) | Multi service transactions with compensation |
| Two phase commit | Atomic commit across participants (blocking) |
| CDC | Stream DB changes to other systems |
| Leader election | Single active coordinator |
| Lease + fencing token | Safe exclusive access over time |
| Quorum reads/writes | Consistency in leaderless replication |
| Consistent hashing | Minimal key movement when nodes change |
| Sharding by key | Horizontal write scaling |
| Read replicas | Read scaling |
| Write ahead log | Durability and replication |
| Circuit breaker | Fail fast on unhealthy dependencies |
| Bulkhead | Isolate resource pools |
| Retry with backoff + jitter | Transient failures without storms |
| Timeout + deadline propagation | Bound waiting, stop useless work |
| Load shedding | Protect from overload |
| Rate limiting (token bucket, sliding window) | Fairness and protection |
| Cache aside + stampede protection | Fast reads safely |
| Request coalescing (single flight) | Duplicate concurrent work |
| Backpressure | Producers slowed by consumers |
| Dead letter queue | Isolate poison messages |
| Hedged requests | Cut tail latency by duplicating slow requests |
| Gossip | Membership and state dissemination |
| Merkle trees / anti entropy | Efficient replica comparison |
| CRDTs | Coordination free convergence |
| Vector clocks | Detect concurrent updates |
| Heartbeats | Failure detection |
| Write through / write back caches | Cache consistency strategies |
| Shuffle sharding | Limit blast radius of noisy tenants |

## 7. TS skeletons (copy and adapt)

```ts
// Strategy + registry
interface PricingStrategy { price(ctx: PriceContext): Money }
const pricing = new Map<string, PricingStrategy>();
export const registerPricing = (key: string, s: PricingStrategy) => pricing.set(key, s);
export const priceFor = (key: string, ctx: PriceContext) => {
  const s = pricing.get(key); if (!s) throw new Error(`no pricing ${key}`); return s.price(ctx);
};

// State via transition table
type S = 'draft' | 'published' | 'archived'; type E = 'publish' | 'archive' | 'restore';
const T: Record<S, Partial<Record<E, S>>> = { draft: { publish: 'published' }, published: { archive: 'archived' }, archived: { restore: 'draft' } };
export const transition = (s: S, e: E): S => { const n = T[s][e]; if (!n) throw new Error(`cannot ${e} from ${s}`); return n; };

// Decorator (function)
export const withRetry = <A extends unknown[], R>(fn: (...a: A) => Promise<R>, n = 3) => async (...a: A): Promise<R> => {
  for (let i = 0; ; i++) { try { return await fn(...a); } catch (e) { if (i >= n - 1) throw e; await new Promise(r => setTimeout(r, Math.random() * 100 * 2 ** i)); } }
};

// Observer
export class Emitter<T extends Record<string, unknown>> {
  private l: { [K in keyof T]?: Set<(p: T[K]) => void> } = {};
  on<K extends keyof T>(k: K, f: (p: T[K]) => void) { (this.l[k] ??= new Set()).add(f); return () => this.l[k]!.delete(f); }
  emit<K extends keyof T>(k: K, p: T[K]) { this.l[k]?.forEach(f => { try { f(p); } catch (e) { console.error(e); } }); }
}

// Specification
type Spec<T> = (t: T) => boolean;
export const and = <T>(...s: Spec<T>[]): Spec<T> => t => s.every(f => f(t));
export const or = <T>(...s: Spec<T>[]): Spec<T> => t => s.some(f => f(t));
export const not = <T>(s: Spec<T>): Spec<T> => t => !s(t);
```

## Resources

- Refactoring Guru catalog: https://refactoring.guru/design-patterns/catalog
- patterns.dev: https://www.patterns.dev
- Martin Fowler, Patterns of Distributed Systems: https://martinfowler.com/articles/patterns-of-distributed-systems/
- microservices.io patterns: https://microservices.io/patterns/index.html
- Enterprise Integration Patterns: https://www.enterpriseintegrationpatterns.com
