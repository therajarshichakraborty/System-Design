# Week 10: JavaScript Native and Functional Patterns

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

GoF patterns were written for C++ and Smalltalk in 1994. JavaScript has first class functions, closures, modules, prototypes, and async iteration, so many patterns collapse into a few lines, and some JS native patterns (plugins, hooks, middleware, reactive stores) have no GoF name. Senior TS engineers know both and pick the lighter one.

## Learning outcomes

- Use closures, higher order functions, currying, and composition as design tools.
- Design a plugin system with lifecycle hooks (like Vite, Rollup, ESLint, Fastify).
- Build typed event systems, middleware, and dependency injection via closures.
- Apply immutability and pure functions to make code easy to reason about and test.
- Recognize JS anti patterns: callback hell, monkey patching, prototype pollution, implicit globals.

## Concepts

### 1. Closures are objects

```ts
function createCounter(start = 0) {
  let count = start;                        // private state
  return {
    increment: () => ++count,
    get: () => count,
  };
}
const c = createCounter();                  // encapsulation without class
```

A closure-based factory gives you true privacy, no `this` binding bugs, and easy composition. Classes give you `instanceof`, inheritance, and slightly better memory sharing for many instances (methods on the prototype). Pick deliberately.

### 2. Higher order functions as patterns

| GoF pattern | Functional equivalent |
|---|---|
| Strategy | Pass a function: `sort(compareFn)` |
| Command | A closure `() => void` (plus an inverse for undo) |
| Template Method | A function taking step functions |
| Decorator | `withRetry(fn)` wrapper |
| Observer | Callback arrays / subscribe functions |
| Factory | A function returning objects |
| Iterator | Generators |

### 3. Composition and pipelines

```ts
const pipe = <T>(...fns: Array<(x: T) => T>) => (x: T) => fns.reduce((acc, f) => f(acc), x);

const normalizeEmail = pipe<string>(
  (s) => s.trim(),
  (s) => s.toLowerCase(),
  (s) => s.replace(/\+.*(?=@)/, ''), // strip plus addressing
);
```

Typed variadic `pipe` across different types needs overloads (see `fp-ts` or Effect's `pipe` for reference).

### 4. Immutability

```ts
type Cart = Readonly<{ items: ReadonlyArray<Readonly<{ sku: string; qty: number }>> }>;

const addItem = (cart: Cart, sku: string, qty: number): Cart => {
  const existing = cart.items.find(i => i.sku === sku);
  return {
    items: existing
      ? cart.items.map(i => (i.sku === sku ? { ...i, qty: i.qty + qty } : i))
      : [...cart.items, { sku, qty }],
  };
};
```

Benefits: no aliasing bugs, trivial change detection (`prev !== next`), time travel debugging, safe sharing across async boundaries. Costs: allocation (usually fine), deep updates are verbose (Immer uses Proxy to give mutable syntax with immutable results).

### 5. Plugin architecture

The most important JS native pattern for building extensible tools. Core ideas: the core exposes **hooks** at well defined lifecycle points; plugins register handlers; the core runs them in order.

```ts
type HookName = 'config' | 'beforeRun' | 'transform' | 'afterRun';

interface Plugin {
  name: string;
  enforce?: 'pre' | 'post';
  config?(cfg: Config): Config | void;
  beforeRun?(ctx: RunContext): Promise<void> | void;
  transform?(input: string, ctx: RunContext): Promise<string | void> | string | void; // waterfall
  afterRun?(ctx: RunContext, result: RunResult): Promise<void> | void;
}

class PluginHost {
  private plugins: Plugin[] = [];
  use(p: Plugin) { this.plugins.push(p); return this; }
  private ordered() {
    const rank = (p: Plugin) => (p.enforce === 'pre' ? 0 : p.enforce === 'post' ? 2 : 1);
    return [...this.plugins].sort((a, b) => rank(a) - rank(b));
  }
  async runSeries<K extends 'beforeRun' | 'afterRun'>(hook: K, ...args: Parameters<NonNullable<Plugin[K]>>) {
    for (const p of this.ordered()) {
      try { await (p[hook] as any)?.(...args); }
      catch (e) { throw new Error(`[plugin ${p.name}] ${hook} failed: ${String(e)}`); }
    }
  }
  async runWaterfall(input: string, ctx: RunContext) {
    let acc = input;
    for (const p of this.ordered()) { const out = await p.transform?.(acc, ctx); if (typeof out === 'string') acc = out; }
    return acc;
  }
}
```

Hook execution styles (borrowed from webpack's Tapable):

| Style | Semantics | Example |
|---|---|---|
| Series | Run all, in order | `beforeRun` |
| Parallel | Run all concurrently | Independent side effects |
| Waterfall | Output of one feeds the next | `transform` |
| Bail | First non undefined result wins | `resolveId` in Rollup |

Design concerns: plugin ordering, error isolation and attribution, versioned plugin API, sandboxing untrusted plugins (vm, workers, or WASM), performance (hook calls in hot loops).

### 6. Typed event systems and reactive stores

```ts
function createStore<S>(initial: S) {
  let state = initial;
  const subs = new Set<(s: S) => void>();
  return {
    get: () => state,
    set: (updater: (s: S) => S) => { const next = updater(state); if (next !== state) { state = next; subs.forEach(f => f(state)); } },
    subscribe: (f: (s: S) => void) => { subs.add(f); return () => subs.delete(f); },
  };
}
```

This is Zustand in 15 lines. React's `useSyncExternalStore` consumes exactly this shape.

### 7. Dependency injection with closures (no classes)

```ts
const makePlaceOrder = (deps: { orders: OrderRepository; payments: PaymentGateway; clock: Clock }) =>
  async (cmd: PlaceOrderCommand) => { /* uses deps */ };

const placeOrder = makePlaceOrder({ orders, payments, clock });
```

Function factories are a very clean DI style for TS backends and serverless handlers.

### 8. JS anti patterns to recognize

- **Monkey patching** globals or prototypes (`Array.prototype.last = ...`): breaks other code, future standards collide.
- **Prototype pollution**: merging untrusted JSON into objects (`__proto__` keys). Use `Object.create(null)`, `Map`, or safe merge.
- **Floating promises**: un-awaited async calls lose errors. Enable `@typescript-eslint/no-floating-promises`.
- **Mixed sync/async (Zalgo)**: a callback sometimes called synchronously and sometimes asynchronously. Always be consistently async.
- **Shared mutable module state** in serverless or concurrent request handling.
- **Barrel file explosions** (`index.ts` re-exporting everything) causing circular imports and slow builds.

### 9. Mixins (use sparingly)

```ts
type Ctor<T = {}> = new (...args: any[]) => T;
const Timestamped = <B extends Ctor>(Base: B) => class extends Base { createdAt = new Date(); };
const Activatable = <B extends Ctor>(Base: B) => class extends Base { active = false; activate() { this.active = true; } };
class User { constructor(public name: string) {} }
const SmartUser = Timestamped(Activatable(User));
```

Mixins are composition at the class level, but they still create inheritance chains. Prefer plain composition.

## Drills

1. Rewrite 3 class based patterns from weeks 5 to 9 as closures. Compare line counts and testability.
2. Write a `deepFreeze` and a safe `merge` immune to prototype pollution; write the failing test first.
3. Read the Rollup plugin docs and map each hook to series, parallel, waterfall, or bail.
4. Enable `no-floating-promises` on an old project and fix every finding.

## POC: `plugin-cli`

### Problem

Build a CLI tool `mdx-lint` (or anything you like) that processes Markdown files through a plugin pipeline, like a tiny ESLint or remark.

### Requirements

Functional:
- `mdx-lint check "docs/**/*.md"` and `mdx-lint fix ...`.
- Core: file discovery, reading, running plugins, reporting.
- Plugin API with hooks: `config`, `beforeRun`, `transform` (waterfall, used by fixers), `check` (series, returns diagnostics), `afterRun` (for reporters).
- Built in plugins: no em dash rule (ironic but useful), max line length, heading increment, broken relative links, required frontmatter fields.
- Load plugins from a config file `mdx-lint.config.ts` exporting `defineConfig({ plugins: [...] })` with full types.
- Reporters as plugins: pretty terminal, JSON, GitHub Actions annotations.
- Plugin errors are attributed: `[plugin max-line] check failed on README.md: ...`.

Non functional:
- Process 10,000 files with bounded concurrency (for example 16 files at a time).
- Core has zero knowledge of specific rules.

### Design

```mermaid
flowchart LR
  CFG[Load config + plugins] --> H1[hook: config]
  H1 --> DISC[Discover files]
  DISC --> H2[hook: beforeRun]
  H2 --> LOOP{for each file<br/>bounded concurrency}
  LOOP --> T[hook: transform waterfall<br/>fix mode only]
  T --> C[hook: check series<br/>collect diagnostics]
  C --> LOOP
  LOOP --> H3[hook: afterRun<br/>reporters]
```

### Milestones

1. Core with discovery, concurrency limiter, and a hard coded rule.
2. Plugin host with hooks and ordering; port rules to plugins.
3. Config file loading with `defineConfig` types.
4. Fixers via transform; reporters via afterRun.
5. Benchmark 10k generated files.

### Acceptance criteria

- [ ] Adding a rule is one file plus one line in config.
- [ ] A throwing plugin produces an attributed error and does not crash the reporter.
- [ ] `fix` is idempotent: running it twice produces no further changes.
- [ ] Memory stays flat while processing 10k files.

### Stretch goals

- Run untrusted plugins in a worker thread with a timeout.
- Cache results by file content hash to skip unchanged files.

## Interview questions

1. How would you design a plugin system? What are hooks and how do you order them?
2. Closures vs classes for encapsulation in TS?
3. What is prototype pollution and how do you prevent it?
4. Why are floating promises dangerous in Node servers?
5. How do GoF patterns change in a language with first class functions?

## Common mistakes

- Plugin APIs that expose internal objects (every refactor breaks plugins).
- Unbounded `Promise.all` over thousands of files (file descriptor exhaustion).
- Mutating shared config objects inside plugins.

## Rabbit hole

**Core**
- patterns.dev design patterns section: https://www.patterns.dev
- Rollup plugin development docs (hook types explained): https://rollupjs.org/plugin-development/
- Vite plugin API: https://vite.dev/guide/api-plugin

**Go deeper**
- Node.js Design Patterns, Casciaro and Mammino (book): best book for this week.
- Fastify plugins and encapsulation: https://fastify.dev/docs/latest/Reference/Plugins/
- Snyk on prototype pollution: https://learn.snyk.io/lesson/prototype-pollution/
- Immer docs: https://immerjs.github.io/immer/
- Effect (functional TS ecosystem, for curiosity): https://effect.website

**Watch**
- Kyle Simpson, Functional-Light JavaScript (free book): https://github.com/getify/Functional-Light-JS

## Done checklist

- [ ] Patterns rewritten as closures
- [ ] Prototype pollution test and fix
- [ ] `plugin-cli` with hooks, config, fixers, reporters
- [ ] Journal entry written
