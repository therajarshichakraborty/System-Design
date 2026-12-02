# Week 19: Database Design 2 (Indexes, Query Plans, Performance)

> Phase 1: Low Level Design | Block D: Runtime and Concurrency | 12 to 15 hours

## Why this week matters

Most backend latency is database latency, and most slow queries are missing or wrong indexes, N+1 patterns, or deep offsets. Before you reach for caches, replicas, or sharding (Phase 2), you must be able to make a single Postgres instance fast. A well indexed Postgres on modest hardware handles tens of thousands of queries per second.

## Learning outcomes

- Explain how B-tree indexes work and why column order in composite indexes matters.
- Read `EXPLAIN (ANALYZE, BUFFERS)` output: scan types, join types, row estimates vs actuals, buffers.
- Choose index types: B-tree, hash, GIN, GiST, BRIN, partial, expression, covering (INCLUDE).
- Fix N+1 queries, deep offset pagination, and `SELECT *` bloat.
- Use `pg_stat_statements` to find the queries that matter.
- Know the cost of indexes (write amplification, bloat, vacuum).

## Concepts

### 1. How a B-tree index works

![B-tree vs LSM](../assets/images/btree-vs-lsm.png)

- Balanced tree of pages (8 KB in Postgres). Root -> internal pages -> leaf pages containing sorted keys and pointers (TIDs) to heap rows.
- Lookup is O(log n): a 100 million row table needs about 4 page reads.
- Leaf pages are linked, so range scans walk sideways cheaply.
- The heap (the table) is separate; an **index scan** reads index then fetches heap rows; an **index only scan** answers from the index alone if all needed columns are in it and the visibility map says pages are all visible.

### 2. Composite index column order (the leftmost prefix rule)

Index on `(org_id, status, created_at)` can serve:
- `WHERE org_id = ?`
- `WHERE org_id = ? AND status = ?`
- `WHERE org_id = ? AND status = ? ORDER BY created_at DESC`
- `WHERE org_id = ? AND status = ? AND created_at > ?`

It cannot efficiently serve `WHERE status = ?` alone or `WHERE created_at > ?` alone.

Rule of thumb: **equality columns first, then range or sort columns.** Put the most selective equality column first only when other factors are equal; tenant ID first is a common, correct choice for multi tenant apps.

### 3. Reading EXPLAIN

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title FROM tasks
WHERE org_id = '...' AND status = 'in_progress'
ORDER BY created_at DESC LIMIT 20;
```

```
Limit  (cost=0.56..45.12 rows=20 width=48) (actual time=0.041..0.093 rows=20 loops=1)
  Buffers: shared hit=24
  ->  Index Scan using tasks_org_status_created_idx on tasks  (cost=... rows=1810 ...) (actual ... rows=20 loops=1)
        Index Cond: ((org_id = '...') AND (status = 'in_progress'))
Planning Time: 0.2 ms
Execution Time: 0.12 ms
```

What to look at:
- **Scan type:** Seq Scan (whole table), Index Scan, Index Only Scan, Bitmap Heap Scan (many matching rows).
- **Estimated vs actual rows:** a big mismatch means stale statistics (`ANALYZE`) or correlated columns (extended statistics).
- **Join type:** Nested Loop (small inner side, indexed), Hash Join (big unsorted sets), Merge Join (both sorted).
- **Sort** nodes with `external merge Disk`: increase `work_mem` or add an index that provides order.
- **Buffers:** `shared hit` (cache) vs `read` (disk). Reduce buffers touched, reduce latency.
- **loops:** multiply per loop time by loops.

### 4. Index types

| Type | Use for | Example |
|---|---|---|
| B-tree (default) | Equality, range, sort, prefix LIKE `'abc%'` | Most columns |
| Hash | Equality only | Rarely better than B-tree |
| GIN | Many values per row: jsonb, arrays, full text | `WHERE tags @> '{urgent}'`, `to_tsvector` search |
| GiST | Geometric, ranges, nearest neighbour, exclusion constraints | `daterange && daterange`, PostGIS |
| BRIN | Huge append only tables naturally ordered (time series) | `created_at` on a 1B row log table, tiny index |
| pg_trgm (GIN/GiST) | `ILIKE '%foo%'`, fuzzy search | Search boxes |
| HNSW / IVFFlat (pgvector) | Vector similarity | Week 49 |

Special forms:
- **Partial index:** `CREATE INDEX ON tasks (assignee_id) WHERE status <> 'done'`. Smaller, faster, only for rows you query.
- **Expression index:** `CREATE INDEX ON users (lower(email))`. Query must use the same expression.
- **Covering index:** `CREATE INDEX ON tasks (org_id, status) INCLUDE (title)` enables index only scans.
- **Unique index:** constraint + lookup.

### 5. The cost of indexes

- Every INSERT/UPDATE/DELETE updates every relevant index (write amplification).
- Postgres HOT updates (heap only tuples) avoid index updates when no indexed column changes and the page has room; indexing frequently updated columns kills HOT.
- Indexes consume RAM (they compete for shared buffers) and disk.
- Find unused indexes: `pg_stat_user_indexes` where `idx_scan = 0`.
- Build on live tables with `CREATE INDEX CONCURRENTLY`.

### 6. Classic performance bugs

**N+1 queries:**

```ts
const projects = await db.select().from(projectsT).where(eq(projectsT.orgId, org)); // 1 query
for (const p of projects) {
  p.tasks = await db.select().from(tasksT).where(eq(tasksT.projectId, p.id));      // N queries
}
// Fix: one query with IN / ANY, or a join, or a DataLoader style batcher
const tasks = await db.select().from(tasksT).where(inArray(tasksT.projectId, projects.map(p => p.id)));
```

**Deep offset:** `OFFSET 100000` reads and discards 100k rows. Use keyset pagination (week 14).

**Functions on indexed columns:** `WHERE date(created_at) = '2026-01-01'` cannot use an index on `created_at`. Rewrite as a range: `created_at >= '2026-01-01' AND created_at < '2026-01-02'`.

**Implicit casts and mismatched types** break index usage.

**`SELECT *`** pulls large columns (descriptions, jsonb) you do not need, preventing index only scans and wasting bandwidth.

**`COUNT(*)` on big tables** is a full scan in Postgres (MVCC). Use estimates (`pg_class.reltuples`), counter caches, or cap counts ("1,000+").

**OR conditions across columns** often defeat indexes; consider `UNION ALL` of two indexed queries.

### 7. Find the queries that matter

```sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

SELECT round(total_exec_time::numeric, 0) AS total_ms, calls,
       round(mean_exec_time::numeric, 2) AS mean_ms, rows, query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 20;
```

Optimize by **total time** (frequency x latency), not by the single slowest query.

### 8. Other tools

- **Materialized views** for heavy aggregates: `CREATE MATERIALIZED VIEW ... ; REFRESH MATERIALIZED VIEW CONCURRENTLY ...` (needs a unique index).
- **Partitioning** (declarative, by range on time or by list/hash): smaller indexes, fast drops of old data (`DROP TABLE events_2025_01`). It is not a magic speedup for all queries; queries must include the partition key.
- **VACUUM and autovacuum:** reclaim dead tuples from MVCC; bloated tables are slow. Watch `n_dead_tup`.
- **Connection pooling:** too many connections hurt throughput (each is a process in Postgres). Use PgBouncer or the provider's pooler.

## Drills

1. For 15 query shapes, write the ideal index (equality, range, sort, IN, LIKE prefix, ILIKE contains, jsonb contains, array contains, date range overlap, nearest time).
2. Read 5 EXPLAIN plans (generate them) and annotate each line.
3. Find and fix an N+1 in one of your old projects (Drizzle query logging on).

## POC: `query-lab`

### Problem

Take the multi tenant schema from week 16, seed it with production like volume, and make the 10 most important queries fast, with evidence.

### Setup

- 100 orgs (Zipfian sizes: a few huge, many small), 50k users, 20k projects, 5M tasks, 15M comments, 2M task_labels.
- Enable `pg_stat_statements` and `log_min_duration_statement = 100`.
- Write the app's 10 queries as a Hono API and a k6 script that exercises them with realistic weights.

### The 10 queries

1. My open tasks across all projects in an org, sorted by due date, paginated.
2. Board view: tasks of a project grouped by status, with label names.
3. Task detail with comments (latest 50) and authors.
4. Search tasks by title substring within an org.
5. Tasks with label X in project Y.
6. Overdue tasks per assignee (dashboard aggregate) for an org.
7. Activity feed for a project, newest first, cursor paginated.
8. Count of tasks by status per project for an org (dashboard).
9. Users who commented on a task (distinct).
10. Org admin: all members with their open task counts.

### Process per query

1. Baseline: `EXPLAIN (ANALYZE, BUFFERS)` + p95 from k6.
2. Hypothesis: why slow?
3. Fix: index, rewrite, denormalize, or materialized view.
4. After: same measurements.
5. Record write cost: measure insert throughput into `tasks` before and after all new indexes.

### Deliverable table (README)

| # | Query | Before p95 | Fix | After p95 | Plan change | Write cost impact |
|---|---|---|---|---|---|---|
| 1 | My open tasks | | | | Seq Scan -> Index Scan | |

### Milestones

1. Seed generator (fast: `COPY`, generate in SQL with `generate_series`).
2. Baseline measurements for all 10.
3. Fix 1 to 5.
4. Fix 6 to 10 (expect materialized views or counter caches for aggregates, pg_trgm for search).
5. Write amplification measurement + unused index audit.

### Acceptance criteria

- [ ] All 10 queries p95 under 50 ms at 200 req/s on your laptop.
- [ ] No query uses OFFSET deeper than page 1.
- [ ] Each index has a written justification; at least one index you tried and removed because it was not used.
- [ ] Insert throughput regression documented.

### Stretch goals

- Partition the activity table by month and show partition pruning in EXPLAIN.
- Try `pg_hint_plan` or extended statistics on correlated columns (`CREATE STATISTICS`).

## Interview questions

1. How does a B-tree index work and why is lookup O(log n)?
2. Given `WHERE a = ? AND b > ? ORDER BY c`, what index do you create and why?
3. What is an index only scan? What makes it possible?
4. How do you find slow queries in production?
5. Why can adding an index make the system slower?
6. How do you fix N+1 queries in an ORM?

## Common mistakes

- Indexing every column individually.
- Trusting ORMs blindly (always look at the generated SQL).
- Measuring on an empty table.
- Fixing the slowest query instead of the most expensive in total.

## Rabbit hole

**Core**
- Use The Index, Luke (free online book, best resource on SQL indexing): https://use-the-index-luke.com
- PostgreSQL docs, Indexes: https://www.postgresql.org/docs/current/indexes.html
- PostgreSQL docs, Using EXPLAIN: https://www.postgresql.org/docs/current/using-explain.html

**Go deeper**
- explain.dalibo.com (visualize plans): https://explain.dalibo.com
- pgMustard blog on EXPLAIN: https://www.pgmustard.com/blog
- pg_stat_statements docs: https://www.postgresql.org/docs/current/pgstatstatements.html
- PostgreSQL docs, Table Partitioning: https://www.postgresql.org/docs/current/ddl-partitioning.html
- pg_trgm: https://www.postgresql.org/docs/current/pgtrgm.html
- The Internals of PostgreSQL (free online book): https://www.interdb.jp/pg/
- Database Internals, Alex Petrov (book), chapters on B-trees.

**Watch**
- CMU 15-445, lectures on tree indexes and query execution (video): https://15445.courses.cs.cmu.edu

## Done checklist

- [ ] 15 index drills
- [ ] `query-lab` with 10 queries fixed and a full before/after table
- [ ] Write amplification measured
- [ ] Journal entry written
