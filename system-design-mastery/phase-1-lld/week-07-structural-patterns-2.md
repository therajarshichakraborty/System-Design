# Week 07: Structural Patterns Part 2 (Composite, Bridge, Flyweight)

> Phase 1: Low Level Design | Block B: Design Patterns | 12 to 15 hours

## Why this week matters

Composite models trees (file systems, org charts, UI component trees, comment threads, permission groups, category hierarchies). Bridge stops class explosions when two dimensions vary independently. Flyweight is how you save memory when you have millions of similar objects, the same trick used by string interning, game engines, and text editors. All three appear in LLD rounds (file system, document editor) and in schema design (hierarchical data).

## Learning outcomes

- Implement Composite for recursive structures with uniform operations.
- Use Bridge to separate abstraction from implementation when both vary.
- Use Flyweight to split intrinsic (shared) from extrinsic (per use) state and measure the memory win.
- Connect tree patterns to database designs for hierarchies (adjacency list, materialized path, closure table, ltree).

## Concepts

### 1. Composite

**Intent:** treat individual objects and compositions of objects uniformly.

```ts
interface FsNode {
  readonly name: string;
  size(): number;
  find(pred: (n: FsNode) => boolean): FsNode[];
  print(indent?: string): string;
}

class FileNode implements FsNode {
  constructor(readonly name: string, private bytes: number) {}
  size() { return this.bytes; }
  find(pred: (n: FsNode) => boolean) { return pred(this) ? [this] : []; }
  print(indent = '') { return `${indent}${this.name} (${this.bytes}b)`; }
}

class DirNode implements FsNode {
  private children = new Map<string, FsNode>();
  constructor(readonly name: string) {}
  add(n: FsNode) {
    if (this.children.has(n.name)) throw new Error(`exists: ${n.name}`);
    this.children.set(n.name, n); return this;
  }
  remove(name: string) { this.children.delete(name); }
  size(): number { let s = 0; for (const c of this.children.values()) s += c.size(); return s; }
  find(pred: (n: FsNode) => boolean): FsNode[] {
    const self = pred(this) ? [this as FsNode] : [];
    return self.concat(...[...this.children.values()].map(c => c.find(pred)));
  }
  print(indent = ''): string {
    return [`${indent}${this.name}/`, ...[...this.children.values()].map(c => c.print(indent + '  '))].join('\n');
  }
}
```

```mermaid
classDiagram
  class FsNode { <<interface>> +size() +find() +print() }
  FsNode <|.. FileNode
  FsNode <|.. DirNode
  DirNode o-- "*" FsNode : children
```

Design question: put `add/remove` on the interface (transparency, but leaves get meaningless methods) or only on composites (safety)? Prefer safety in TS.

Performance note: `size()` recomputes on every call, O(n). Real file systems cache aggregated values and invalidate up the parent chain on change (store a parent pointer). That is a classic follow up question.

### 2. Bridge

**Intent:** decouple an abstraction from its implementation so both can vary independently.

Problem: shapes x renderers, notifications x channels, reports x formats. Inheritance gives you `PdfSalesReport`, `CsvSalesReport`, `PdfInventoryReport`... (M x N classes). Bridge gives you M + N.

```ts
// Implementation side
interface ReportRenderer {
  heading(text: string): string;
  table(rows: string[][]): string;
  done(parts: string[]): Uint8Array;
}
class MarkdownRenderer implements ReportRenderer { /* ... */ }
class HtmlRenderer implements ReportRenderer { /* ... */ }
class CsvRenderer implements ReportRenderer { /* ... */ }

// Abstraction side
abstract class Report {
  constructor(protected renderer: ReportRenderer) {} // the bridge
  abstract render(): Uint8Array;
}
class SalesReport extends Report {
  constructor(r: ReportRenderer, private sales: Sale[]) { super(r); }
  render() {
    return this.renderer.done([
      this.renderer.heading('Sales'),
      this.renderer.table(this.sales.map(s => [s.sku, s.qty.toString(), s.total.format()])),
    ]);
  }
}
class InventoryReport extends Report { /* ... */ }

const pdf = new SalesReport(new HtmlRenderer(), sales).render();
```

Bridge vs Strategy: structurally similar (object holds a reference to an interface). Bridge is about **structure** (two hierarchies evolving independently, designed up front); Strategy is about **swapping an algorithm** (week 8). Bridge vs Adapter: Bridge is designed in advance; Adapter retrofits incompatible things.

Real world bridge: database drivers. Your ORM (abstraction) talks to a driver interface; Postgres, MySQL, SQLite drivers are implementations. JDBC and Drizzle's dialects work this way.

### 3. Flyweight

**Intent:** share as much as possible among many fine grained objects to save memory.

Split state into:
- **Intrinsic:** shared, immutable, context free (glyph shape, font, tree species texture).
- **Extrinsic:** unique per use, passed in or stored separately (position, color override).

```ts
class GlyphStyle {               // flyweight: intrinsic state
  constructor(readonly font: string, readonly size: number, readonly bold: boolean, readonly color: string) {}
}

class GlyphStyleFactory {
  private cache = new Map<string, GlyphStyle>();
  get(font: string, size: number, bold: boolean, color: string) {
    const k = `${font}|${size}|${bold}|${color}`;
    let s = this.cache.get(k);
    if (!s) { s = Object.freeze(new GlyphStyle(font, size, bold, color)); this.cache.set(k, s); }
    return s;
  }
  get count() { return this.cache.size; }
}

// A 1M character document stores 1M (char, styleRef) pairs but only ~20 GlyphStyle objects.
interface Char { ch: string; style: GlyphStyle }
```

Measure it:

```ts
const before = process.memoryUsage().heapUsed;
// build 1,000,000 chars with and without the factory
const after = process.memoryUsage().heapUsed;
console.log(((after - before) / 1024 / 1024).toFixed(1), 'MB');
```

Run with `node --expose-gc` and call `global.gc()` before measuring for stable numbers.

Where you already meet flyweights: JS engines intern strings; V8 hidden classes share object shapes; React element types; database dictionary encoding in columnar stores (ClickHouse `LowCardinality`, Parquet dictionary pages); Postgres enums.

Trade-off: memory vs CPU (hash lookups) and complexity. Only use when you have proof of memory pressure.

### 4. Trees in the database

Composite in memory maps to one of these in SQL (full details in `reference/database-design-handbook.md`):

| Model | Read subtree | Move subtree | Notes |
|---|---|---|---|
| Adjacency list (`parent_id`) | Recursive CTE | Cheap (one update) | Simplest, great default in Postgres |
| Materialized path (`/1/4/9/`) | `LIKE '/1/4/%'` with index | Rewrite all descendants' paths | Postgres `ltree` makes this first class |
| Nested sets (lft, rgt) | Range query, very fast | Very expensive | Mostly read only trees |
| Closure table (ancestor, descendant, depth) | Join, fast | Many rows to update | Flexible, extra table |

```sql
-- Adjacency list + recursive CTE: total size of a folder
CREATE TABLE fs_nodes (
  id        bigserial PRIMARY KEY,
  parent_id bigint REFERENCES fs_nodes(id) ON DELETE CASCADE,
  name      text NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('file','dir')),
  bytes     bigint NOT NULL DEFAULT 0 CHECK (bytes >= 0),
  UNIQUE (parent_id, name)
);
CREATE INDEX ON fs_nodes (parent_id);

WITH RECURSIVE sub AS (
  SELECT id, bytes FROM fs_nodes WHERE id = $1
  UNION ALL
  SELECT n.id, n.bytes FROM fs_nodes n JOIN sub s ON n.parent_id = s.id
)
SELECT sum(bytes) FROM sub;
```

Gotcha: `UNIQUE (parent_id, name)` does not stop two root nodes with the same name because `NULL` values are distinct. Fix with `UNIQUE NULLS NOT DISTINCT` (Postgres 15+) or a partial unique index on `name WHERE parent_id IS NULL`.

## Drills

1. Model a comment thread (Reddit style) with Composite. Write `countDescendants`, `maxDepth`, `flatten(sortBy)`.
2. Identify the two dimensions in: notification type x channel; payment method x provider; shape x renderer. Sketch Bridge for each.
3. Calculate: a map game with 1M trees of 10 species. Each tree object holds a 2 MB texture. Memory with and without Flyweight?

## POC: Virtual File System + Report Bridge + Flyweight Benchmark

### Part A: Virtual file system (Composite)

Requirements:
- `mkdir -p`, `touch`, `write`, `rm -r`, `mv`, `ls`, `du`, `find --name *.ts --size +1k`, `tree`.
- Paths like `/a/b/c.txt`, with `..` and `.` resolution.
- Cached directory sizes with invalidation up the parent chain.
- Persist to Postgres using the adjacency list schema above; load lazily (virtual proxy from week 6 for directories whose children are not loaded yet).

### Part B: Report bridge

- Abstractions: `UsageReport`, `BillingReport`.
- Implementations: Markdown, HTML, CSV.
- Generate a `du` report of the VFS in all three formats.

### Part C: Flyweight benchmark

- Simulate a document with 2M characters and 30 distinct styles.
- Measure heap with naive objects vs flyweights. Record numbers in the README.

### Milestones

1. VFS in memory with all commands and tests.
2. Cached sizes + invalidation, benchmark `du` on 100k nodes before and after caching.
3. Postgres persistence + lazy loading.
4. Report bridge.
5. Flyweight benchmark.

### Acceptance criteria

- [ ] `mv /a /a/b` is rejected (cannot move a directory into itself).
- [ ] `du /` on 100k nodes after a single file change is O(depth), not O(n).
- [ ] Adding a JSON renderer requires no change to report classes.
- [ ] Flyweight version uses at least 5x less heap in your benchmark (document actual numbers).

### Stretch goals

- Implement the same tree with `ltree` and compare query plans with the recursive CTE.
- Add symlinks and detect cycles.

## Interview questions

1. Design an in memory file system (this is a common LLD question). What patterns do you use?
2. Bridge vs Strategy vs Adapter?
3. What is intrinsic vs extrinsic state? Give an example from a real system.
4. How do you store a tree in a relational database? Compare at least three approaches.
5. How do you keep aggregated values (folder size, comment count) correct as children change?

## Common mistakes

- Composite without parent pointers, making invalidation impossible.
- Putting mutable state in flyweights.
- Using Bridge when only one dimension varies.

## Rabbit hole

**Core**
- Refactoring Guru Composite, Bridge, Flyweight: https://refactoring.guru/design-patterns/composite , https://refactoring.guru/design-patterns/bridge , https://refactoring.guru/design-patterns/flyweight
- PostgreSQL recursive queries (WITH RECURSIVE): https://www.postgresql.org/docs/current/queries-with.html

**Go deeper**
- PostgreSQL ltree: https://www.postgresql.org/docs/current/ltree.html
- Bill Karwin, Models for hierarchical data (slides): https://www.slideshare.net/billkarwin/models-for-hierarchical-data
- V8 hidden classes and inline caches: https://v8.dev/docs/hidden-classes
- Game Programming Patterns, Flyweight chapter (free online book): https://gameprogrammingpatterns.com/flyweight.html

## Done checklist

- [ ] VFS with Composite, caching, persistence
- [ ] Report bridge with 3 renderers
- [ ] Flyweight benchmark with real numbers
- [ ] Journal entry written
