# Database Design Handbook

A reference you will return to for every project. Weeks 16, 18, and 19 teach the material; this handbook collects the process, the rules, and 15 reusable schema patterns. All SQL is PostgreSQL.

---

## 1. The design process (use every time)

1. **List the use cases and access patterns first.** Write each query the app will run, with expected frequency and latency target. The schema serves queries, not the other way around.
2. **Identify entities** (things with identity and lifecycle) and **value objects** (things defined by values: money, address, date range).
3. **Map relationships** with cardinality (1:1, 1:N, M:N) and optionality (must/may).
4. **Choose keys** (section 3).
5. **Normalize to 3NF** (section 4), then **denormalize deliberately** for measured hot paths (section 5).
6. **Encode business rules as constraints** (section 6).
7. **Design indexes from the access patterns** (section 7).
8. **Plan lifecycle:** soft delete or archive, audit, retention, GDPR deletion, multi tenancy, partitioning for growth.
9. **Plan migrations:** how the schema evolves without downtime (section 9).
10. **Draw it** (ER diagram) and **review it** against every access pattern.

Access pattern table template:

| # | Use case | Query shape | Frequency | Latency | Index |
|---|---|---|---|---|---|
| 1 | My open tasks | `WHERE org=? AND assignee=? AND status<>'done' ORDER BY due_at` | 50/s | < 20 ms | `(org_id, assignee_id, due_at) WHERE status <> 'done'` |

---

## 2. Naming and conventions

- Tables: plural snake_case (`order_lines`). Columns: snake_case (`created_at`).
- Primary key column: `id`. Foreign keys: `<entity>_id`.
- Timestamps: `timestamptz` always (never `timestamp` without time zone), stored in UTC.
- Money: integer minor units (`amount_minor bigint`) + `currency char(3)`. Never float. `numeric` is acceptable for rates and FX.
- Booleans: `is_`/`has_` prefix optional; prefer a nullable timestamp when you need "when" (`archived_at` over `is_archived`).
- Enums: `text` + `CHECK (col IN (...))` mirrored by a TS union.
- Every table: `created_at`, and `updated_at` where rows change.
- Constraint and index names explicit for things you will reference in migrations or errors (`users_email_active_uq`).

---

## 3. Keys

| Option | Size | Ordered | Generate client side | Leaks info | Notes |
|---|---|---|---|---|---|
| `bigint GENERATED ALWAYS AS IDENTITY` | 8 B | Yes | No | Volume, enumeration | Best for internal tables, join heavy data |
| UUIDv4 | 16 B | No | Yes | No | Random inserts fragment B-tree indexes |
| UUIDv7 | 16 B | Yes (ms) | Yes | Creation time | Good default for distributed systems |
| ULID | 16 B (or 26 char text) | Yes | Yes | Creation time | String friendly |
| Snowflake | 8 B | Yes | Needs worker id | Time + worker | Compact, needs coordination |
| Natural key | varies | varies | n/a | n/a | Use as UNIQUE constraint, rarely as PK |

Patterns:
- Public IDs with prefixes (`usr_`, `ord_`) at the API layer; store raw uuid/bigint internally if size matters.
- Composite primary keys for junction tables and child rows (`PRIMARY KEY (order_id, line_no)`).
- Never expose sequential IDs for private resources.
- JS warning: 64 bit integers exceed `Number.MAX_SAFE_INTEGER`; serialize as strings.

---

## 4. Normalization cheat sheet

| Form | Rule | Violation example | Fix |
|---|---|---|---|
| 1NF | Atomic values, no repeating groups | `tags = 'a,b,c'` or `phone1, phone2, phone3` | Child table |
| 2NF | No non key column depends on part of a composite key | `order_lines(order_id, product_id, product_name)` | Move `product_name` to products |
| 3NF | No non key column depends on another non key column | `orders(customer_id, customer_city)` | City lives with customer |
| BCNF | Every determinant is a candidate key | Rare: overlapping candidate keys | Decompose |

Anomalies prevented: update (same fact in many rows), insert (cannot add a fact without another), delete (removing a row loses an unrelated fact).

---

## 5. Denormalization toolkit

| Technique | Use when | Keep consistent with |
|---|---|---|
| Counter caches (`comment_count`) | Counts shown on every list | Same transaction or trigger; periodic reconcile |
| Duplicated tenant key (`org_id` on every child) | Tenant filtering, RLS, sharding | Set on insert, immutable |
| Snapshots (`unit_price_minor` on order lines) | Historical truth | Intentionally frozen |
| Materialized views | Heavy aggregates for dashboards | `REFRESH ... CONCURRENTLY` on schedule |
| JSONB columns | Sparse or flexible attributes, payloads | zod validation in app; GIN index for queries |
| Read models / projections | CQRS read side | Events or CDC (week 38) |
| Search index | Full text and facets | Outbox or CDC (week 42) |

Rule: every denormalized copy has a named owner and a documented sync mechanism.

---

## 6. Constraints as executable business rules

```sql
-- not null by default, check ranges and enums
status text NOT NULL CHECK (status IN ('draft','active','archived')),
qty    int  NOT NULL CHECK (qty BETWEEN 1 AND 99),

-- cross column rules
CHECK (ends_at > starts_at),
CHECK (num_nonnulls(task_id, project_id) = 1),          -- exclusive arc

-- case insensitive uniqueness among active rows
CREATE UNIQUE INDEX users_email_active_uq ON users (lower(email)) WHERE deleted_at IS NULL;

-- one active X per Y
CREATE UNIQUE INDEX one_active_subscription ON subscriptions (org_id) WHERE status = 'active';

-- no overlapping ranges (bookings, schedules, prices over time)
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE bookings ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (status <> 'cancelled');

-- deferrable FK for cyclic inserts in one transaction
FOREIGN KEY (manager_id) REFERENCES employees(id) DEFERRABLE INITIALLY DEFERRED
```

Foreign key `ON DELETE` choices:

| Option | Use for |
|---|---|
| `RESTRICT` / `NO ACTION` (default) | Most references: prevent orphaning |
| `CASCADE` | Owned children (order lines, membership rows) |
| `SET NULL` | Optional references (assignee) |

Remember: Postgres does not index foreign key columns automatically. Index them if you join or delete parents.

---

## 7. Indexing rules

1. Index for the WHERE, JOIN, and ORDER BY of your top queries by total time.
2. Composite order: equality columns first, then range/sort columns.
3. Partial indexes for "active" subsets (`WHERE deleted_at IS NULL`, `WHERE status = 'pending'`).
4. Expression indexes must match the query expression exactly (`lower(email)`).
5. Covering indexes (`INCLUDE`) for index only scans of hot narrow queries.
6. GIN for jsonb containment, arrays, full text; GiST for ranges, geo, exclusion; BRIN for huge append only time ordered tables; HNSW for vectors.
7. Every index costs writes and memory; audit unused ones (`pg_stat_user_indexes.idx_scan = 0`).
8. Build on live tables with `CREATE INDEX CONCURRENTLY`.
9. Verify with `EXPLAIN (ANALYZE, BUFFERS)` on realistic data volumes.

Pagination: keyset (`WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT n`) with index `(scope_col, created_at DESC, id DESC)`.

---

## 8. Concurrency patterns (summary of week 18)

| Problem | Pattern |
|---|---|
| Uniqueness under races | UNIQUE constraint / partial unique index |
| Decrement stock / balance without going negative | `UPDATE ... SET x = x - n WHERE id = ? AND x >= n` |
| Edit conflicts (lost update) | `version` column, `WHERE version = ?` |
| Multi row check then act | `SELECT ... FOR UPDATE` in a consistent order |
| Work queue | `FOR UPDATE SKIP LOCKED` |
| Only one runner per key | `pg_advisory_xact_lock(hashtext(key))` |
| Complex invariants across rows | `SERIALIZABLE` + retry on 40001 |
| No overlaps | `EXCLUDE` constraint |

---

## 9. Zero downtime migrations

**Expand, migrate, contract:**
1. Expand: add new nullable column/table; deploy code that writes both old and new.
2. Migrate: backfill in batches (`UPDATE ... WHERE id BETWEEN ...`), throttled.
3. Switch reads to the new column.
4. Contract: stop writing old, then drop it in a later deploy.

Safety rules:
- `SET lock_timeout = '3s'` and `statement_timeout` in migration sessions; retry on timeout instead of blocking production.
- `CREATE INDEX CONCURRENTLY` (cannot run inside a transaction).
- Add `NOT NULL` via `CHECK (col IS NOT NULL) NOT VALID`, then `VALIDATE CONSTRAINT`, then `SET NOT NULL` (Postgres 12+ uses the validated check to skip the scan).
- Add foreign keys with `NOT VALID` then `VALIDATE CONSTRAINT`.
- Avoid rewriting large tables (type changes, some defaults): create a new column and migrate instead.
- Renames break old code: use expand/contract instead of `RENAME`.

---

## 10. Fifteen reusable schema patterns

### P1. Users, auth identities, and sessions

```sql
CREATE TABLE users (
  id          uuid PRIMARY KEY,
  email       text NOT NULL,
  name        text NOT NULL,
  avatar_key  text,
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_active_uq ON users (lower(email)) WHERE deleted_at IS NULL;

CREATE TABLE auth_identities (                 -- one user, many login methods
  provider      text NOT NULL,                 -- 'password','github','google'
  provider_uid  text NOT NULL,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_hash text,                          -- argon2id, only for 'password'
  PRIMARY KEY (provider, provider_uid)
);
CREATE INDEX ON auth_identities (user_id);
```

### P2. Multi tenant organizations and memberships (pool model)

```sql
CREATE TABLE organizations (id uuid PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE memberships (
  org_id   uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     text NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX ON memberships (user_id);
-- every tenant owned table: org_id NOT NULL + composite indexes starting with org_id + RLS policy
```

### P3. Roles and permissions (RBAC)

```sql
CREATE TABLE roles (id text PRIMARY KEY, org_id uuid, name text NOT NULL);         -- org_id NULL = system role
CREATE TABLE permissions (id text PRIMARY KEY);                                   -- 'project.delete'
CREATE TABLE role_permissions (role_id text REFERENCES roles(id), permission_id text REFERENCES permissions(id), PRIMARY KEY (role_id, permission_id));
CREATE TABLE member_roles (org_id uuid, user_id uuid, role_id text REFERENCES roles(id), PRIMARY KEY (org_id, user_id, role_id));
```

For sharing graphs (Google Drive style), use relation tuples (week 41, Zanzibar): `(object_type, object_id, relation, subject_type, subject_id, subject_relation)`.

### P4. E-commerce catalog, cart, orders

```sql
CREATE TABLE products (id uuid PRIMARY KEY, title text NOT NULL, status text NOT NULL);
CREATE TABLE product_variants (
  id uuid PRIMARY KEY, product_id uuid NOT NULL REFERENCES products(id),
  sku text NOT NULL UNIQUE, price_minor bigint NOT NULL CHECK (price_minor >= 0), attributes jsonb NOT NULL  -- {"size":"M","color":"red"}
);
CREATE TABLE inventory (variant_id uuid PRIMARY KEY REFERENCES product_variants(id), on_hand int NOT NULL CHECK (on_hand >= 0), reserved int NOT NULL DEFAULT 0 CHECK (reserved >= 0), CHECK (reserved <= on_hand));
CREATE TABLE orders (id uuid PRIMARY KEY, customer_id uuid NOT NULL, status text NOT NULL, total_minor bigint NOT NULL, currency char(3) NOT NULL, ship_to jsonb NOT NULL, placed_at timestamptz NOT NULL);
CREATE TABLE order_lines (order_id uuid REFERENCES orders(id) ON DELETE CASCADE, line_no int, variant_id uuid NOT NULL, sku_snapshot text NOT NULL, title_snapshot text NOT NULL, unit_price_minor bigint NOT NULL, qty int NOT NULL CHECK (qty > 0), PRIMARY KEY (order_id, line_no));
```

### P5. Double entry ledger (week 15, 47)

```sql
CREATE TABLE ledger_accounts (id text PRIMARY KEY, code text UNIQUE NOT NULL, type text NOT NULL, currency char(3) NOT NULL, allow_negative boolean NOT NULL DEFAULT true);
CREATE TABLE journal_entries (id text PRIMARY KEY, external_ref text UNIQUE, description text NOT NULL, posted_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE postings (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, entry_id text NOT NULL REFERENCES journal_entries(id), account_id text NOT NULL REFERENCES ledger_accounts(id), amount_minor bigint NOT NULL CHECK (amount_minor <> 0), currency char(3) NOT NULL);
-- invariant: SUM(amount_minor) per entry = 0; append only; corrections via reversing entries
```

### P6. Booking with no overlaps (week 22)

```sql
CREATE TABLE reservations (
  id uuid PRIMARY KEY, resource_id uuid NOT NULL, during tstzrange NOT NULL, status text NOT NULL,
  EXCLUDE USING gist (resource_id WITH =, during WITH &&) WHERE (status IN ('held','confirmed'))
);
```

Inventory counted per day instead (hotels): `room_inventory(hotel_id, room_type_id, night, total, booked, CHECK (booked <= total))` and atomic multi row conditional updates.

### P7. Social graph (follows, friendships, blocks)

```sql
CREATE TABLE follows (follower_id bigint, followee_id bigint, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (follower_id, followee_id), CHECK (follower_id <> followee_id));
CREATE INDEX ON follows (followee_id, follower_id);
-- symmetric friendship: store one row with (least, greatest) to avoid duplicates
CREATE TABLE friendships (user_a bigint, user_b bigint, status text NOT NULL, PRIMARY KEY (user_a, user_b), CHECK (user_a < user_b));
CREATE TABLE blocks (blocker_id bigint, blocked_id bigint, PRIMARY KEY (blocker_id, blocked_id));
```

### P8. Chat (relational version; wide column for huge scale, week 44)

```sql
CREATE TABLE conversations (id uuid PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('direct','group')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE conversation_members (conv_id uuid REFERENCES conversations(id), user_id uuid, last_read_seq bigint NOT NULL DEFAULT 0, PRIMARY KEY (conv_id, user_id));
CREATE TABLE messages (conv_id uuid NOT NULL, seq bigint NOT NULL, sender_id uuid NOT NULL, client_msg_id text NOT NULL, body text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (conv_id, seq), UNIQUE (conv_id, client_msg_id));
-- direct conversations: unique pair table to find-or-create the 1:1 chat
CREATE TABLE direct_pairs (user_a uuid, user_b uuid, conv_id uuid NOT NULL UNIQUE, PRIMARY KEY (user_a, user_b), CHECK (user_a < user_b));
```

### P9. Hierarchies (trees)

| Need | Pattern |
|---|---|
| Simple tree, moves common | Adjacency list `parent_id` + recursive CTE |
| Fast subtree reads, path display | Materialized path with `ltree` |
| Arbitrary depth queries, both directions | Closure table `(ancestor, descendant, depth)` |
| Mostly static tree, very fast reads | Nested sets |

```sql
CREATE EXTENSION ltree;
CREATE TABLE categories (id bigint PRIMARY KEY, name text NOT NULL, path ltree NOT NULL);
CREATE INDEX ON categories USING gist (path);
SELECT * FROM categories WHERE path <@ 'electronics.phones';   -- subtree
```

### P10. Tags (many to many with org scope)

```sql
CREATE TABLE tags (id uuid PRIMARY KEY, org_id uuid NOT NULL, name text NOT NULL);
CREATE UNIQUE INDEX ON tags (org_id, lower(name));
CREATE TABLE item_tags (item_id uuid, tag_id uuid REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (item_id, tag_id));
CREATE INDEX ON item_tags (tag_id, item_id);
```

Alternative for read heavy, rarely changing tags: `text[]` column with a GIN index (fast `@>` queries, weaker integrity).

### P11. Polymorphic associations, done safely

Avoid `commentable_type + commentable_id` (no FK). Options:
1. **Exclusive arc:** nullable FKs + `CHECK (num_nonnulls(task_id, doc_id) = 1)`.
2. **Separate tables:** `task_comments`, `doc_comments` (simple, duplicated logic).
3. **Common supertable:** `commentables(id, kind)` referenced by tasks, docs, and comments.

### P12. Audit log and activity feed

```sql
CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL, actor_id uuid, action text NOT NULL,
  target_type text NOT NULL, target_id text NOT NULL,
  before jsonb, after jsonb, ip inet, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_log (org_id, at DESC);
CREATE INDEX ON audit_log (target_type, target_id, at DESC);
-- partition by month at scale; append only; restrict UPDATE/DELETE via grants
```

### P13. Outbox, inbox, and idempotency keys (weeks 14, 36)

```sql
CREATE TABLE outbox (id uuid PRIMARY KEY, seq bigint GENERATED ALWAYS AS IDENTITY, aggregate_id text NOT NULL, event_type text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz);
CREATE INDEX ON outbox (seq) WHERE published_at IS NULL;
CREATE TABLE inbox (consumer text, message_id uuid, processed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (consumer, message_id));
CREATE TABLE idempotency_keys (scope text, key text, request_hash text NOT NULL, status text NOT NULL, response_code int, response_body jsonb, locked_until timestamptz NOT NULL, PRIMARY KEY (scope, key));
```

### P14. Time series and events

```sql
CREATE TABLE metrics (
  device_id  bigint NOT NULL,
  ts         timestamptz NOT NULL,
  value      double precision NOT NULL
) PARTITION BY RANGE (ts);
CREATE TABLE metrics_2026_12 PARTITION OF metrics FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE INDEX ON metrics_2026_12 (device_id, ts DESC);
CREATE INDEX ON metrics_2026_12 USING brin (ts);
-- drop old partitions for retention; rollups into hourly/daily tables or TimescaleDB continuous aggregates
```

### P15. Versioned documents and history (temporal data)

```sql
CREATE TABLE documents (id uuid PRIMARY KEY, current_version int NOT NULL, title text NOT NULL);
CREATE TABLE document_versions (
  document_id uuid REFERENCES documents(id), version int, body text NOT NULL,
  author_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, version)
);
-- prices or settings valid over time:
CREATE TABLE price_history (variant_id uuid, valid tstzrange NOT NULL, price_minor bigint NOT NULL,
  EXCLUDE USING gist (variant_id WITH =, valid WITH &&));
SELECT price_minor FROM price_history WHERE variant_id = $1 AND valid @> now();
```

Bonus patterns: settings as typed jsonb with a schema version; feature flags table (`flag, org_id, enabled, rollout_percent`); notifications inbox per user (`user_id, id, read_at`); job queue (`FOR UPDATE SKIP LOCKED`, week 25); vector chunks (week 49).

---

## 11. Scaling the data layer: the order of operations

```mermaid
flowchart TD
  A[Slow?] --> B[Fix queries and indexes<br/>week 19]
  B --> C[Connection pooling<br/>PgBouncer / provider pooler]
  C --> D[Vertical scale the DB]
  D --> E[Caching for hot reads<br/>week 30]
  E --> F[Read replicas + consistency aware routing<br/>week 32]
  F --> G[Partition big tables by time/tenant<br/>declarative partitioning]
  G --> H[Move specialized workloads out<br/>search, analytics, blobs, vectors]
  H --> I[Shard by tenant or key<br/>Citus / Vitess / app routing, week 33]
  I --> J[Distributed SQL or purpose built stores<br/>for extreme scale]
```

---

## 12. Schema review checklist

- [ ] Every access pattern has a supporting index (verified with EXPLAIN on realistic data).
- [ ] Every FK used in joins or parent deletes is indexed.
- [ ] Money is integer minor units with currency.
- [ ] Timestamps are `timestamptz`.
- [ ] Business rules enforced with constraints (not only app code).
- [ ] Uniqueness accounts for case and soft deletes.
- [ ] Tenant key on every tenant owned table; RLS or equivalent safety net.
- [ ] Concurrency hot spots identified with a locking strategy.
- [ ] Denormalized data has a named sync mechanism.
- [ ] Retention, archival, and deletion (GDPR) planned.
- [ ] Migration path from the current schema is zero downtime.
- [ ] Growth estimate for 1 and 3 years; partitioning or sharding key identified in advance.

## Resources

- Use The Index, Luke: https://use-the-index-luke.com
- PostgreSQL documentation: https://www.postgresql.org/docs/current/
- Prisma Data Guide: https://www.prisma.io/dataguide
- SQL Antipatterns, Bill Karwin (book)
- The Art of PostgreSQL, Dimitri Fontaine (book)
- Designing Data-Intensive Applications, Martin Kleppmann (book)
