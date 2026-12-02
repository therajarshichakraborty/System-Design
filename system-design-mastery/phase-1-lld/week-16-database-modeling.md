# Week 16: Database Design 1 (Modeling, Keys, Constraints, Normalization)

> Phase 1: Low Level Design | Block C: Code Architecture | 12 to 15 hours

## Why this week matters

Code is easy to change; data is not. A bad schema outlives every refactor and leaks into every query, API, and report. Most "scaling problems" are actually modeling problems. This week turns you into someone who designs schemas deliberately: entities, relationships, keys, constraints, normalization, and the patterns you will reuse in every project. Keep `reference/database-design-handbook.md` open alongside.

## Learning outcomes

- Turn requirements into an ER diagram with correct cardinalities and optionality.
- Choose primary keys (natural vs surrogate, bigserial vs UUIDv7 vs ULID) with reasons.
- Use constraints as executable business rules (NOT NULL, CHECK, UNIQUE, FK, EXCLUDE, partial unique).
- Normalize to 3NF/BCNF and denormalize deliberately with a reason.
- Model many-to-many, polymorphic relations, soft deletes, audit trails, multi tenancy, and enums.
- Run migrations safely (expand, migrate, contract).

## Concepts

### 1. From requirements to ER diagram

Steps:
1. List entities (nouns with identity).
2. List relationships with **cardinality** (1:1, 1:N, M:N) and **optionality** (must or may).
3. List attributes; mark identifiers.
4. Find M:N and turn them into **junction tables** (which often have attributes of their own: role, joined_at).
5. Write access patterns: the queries the app will run, with frequency. Schema serves queries.

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : has
  ORGANIZATIONS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ TASKS : contains
  TASKS ||--o{ COMMENTS : has
  USERS ||--o{ COMMENTS : writes
  TASKS }o--o{ LABELS : tagged
  USERS ||--o{ TASKS : "assigned (optional)"
```

Crow's foot reading: `||--o{` means "exactly one to zero or many".

### 2. Keys

| Key type | Example | Pros | Cons |
|---|---|---|---|
| Natural key | email, ISBN, GSTIN | Meaningful, no extra column | Changes in real life (emails change), sometimes not truly unique |
| Surrogate integer (`bigint identity`) | 1, 2, 3 | Small (8 bytes), fast joins, ordered inserts | Enumerable, leaks volume, hard to generate before insert, painful to merge across shards |
| UUIDv4 | random 128 bit | Generate anywhere, unguessable | Random inserts fragment B-tree indexes (write amplification), 16 bytes |
| UUIDv7 / ULID | time ordered 128 bit | Generate anywhere, mostly sequential inserts, sortable by time | 16 bytes, leaks creation time |
| Prefixed string IDs | `usr_01J9...` | Self describing in logs and APIs | Larger as text; store as uuid internally and add prefix at the edge if size matters |

Recommendation for most new projects: UUIDv7 (or ULID) as the primary key, prefixed at the API layer, plus UNIQUE constraints on natural keys (email per tenant).

### 3. Constraints are business rules the database enforces

```sql
CREATE TABLE bookings (
  id          uuid PRIMARY KEY,
  room_id     uuid NOT NULL REFERENCES rooms(id),
  guest_id    uuid NOT NULL REFERENCES users(id),
  stay        daterange NOT NULL,
  status      text NOT NULL CHECK (status IN ('held','confirmed','cancelled')),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  CHECK (NOT isempty(stay)),
  -- no two active bookings for the same room may overlap:
  EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (status <> 'cancelled')
);
-- requires: CREATE EXTENSION btree_gist;
```

That `EXCLUDE` constraint makes double booking impossible even under concurrent requests. Application checks race; constraints do not.

Constraint toolbox:
- `NOT NULL` by default; nullable only with a reason.
- `CHECK` for ranges, enums, cross column rules.
- `UNIQUE` including composite and **partial unique** (`CREATE UNIQUE INDEX ON users (lower(email)) WHERE deleted_at IS NULL`).
- `FOREIGN KEY` with explicit `ON DELETE` (`RESTRICT` default, `CASCADE` for owned children, `SET NULL` for optional links).
- `EXCLUDE` for no-overlap rules.
- Deferrable constraints for cyclic or batch updates.

### 4. Normalization (what each normal form prevents)

| Form | Rule | Prevents |
|---|---|---|
| 1NF | Atomic values, no repeating groups (`tag1, tag2, tag3` columns) | Unqueryable lists |
| 2NF | No partial dependency on part of a composite key | Repeating data per key part |
| 3NF | No transitive dependency (non key depends on non key) | Update anomalies (`zip -> city` stored in orders) |
| BCNF | Every determinant is a candidate key | Rare remaining anomalies |

Anomalies to explain in interviews: **update** (change in many places), **insert** (cannot add X without Y), **delete** (deleting Y loses X).

Mnemonic: "the key, the whole key, and nothing but the key".

### 5. Denormalization, deliberately

Denormalize when a read pattern is hot and the join or aggregate is expensive, and you have a plan to keep copies consistent.

| Technique | Example | Consistency mechanism |
|---|---|---|
| Counter cache | `projects.task_count` | Same transaction or trigger |
| Snapshot | `order_lines.unit_price_minor` | Intentionally frozen (not a copy, a historical fact) |
| Duplicated column | `tasks.org_id` (also derivable via project) | Set on insert, immutable; enables tenant filtering and RLS |
| Materialized view | Dashboard aggregates | `REFRESH MATERIALIZED VIEW CONCURRENTLY` on schedule |
| JSONB document | Settings, flexible attributes | App level validation |

### 6. Relationship patterns

- **1:N:** FK on the many side + index on that FK (Postgres does not auto index FKs).
- **M:N:** junction table with composite PK `(task_id, label_id)` plus reverse index `(label_id, task_id)`.
- **1:1:** FK with UNIQUE, or same PK in both tables (split rarely used or large columns).
- **Self reference:** `parent_id` (trees, week 7) or junction table (follows, friendships).
- **Polymorphic association** (comments on tasks OR projects): avoid `commentable_type + commentable_id` (no FK possible). Better: exclusive arcs (`task_id NULL, project_id NULL, CHECK (num_nonnulls(task_id, project_id) = 1)`) or separate junction tables.

### 7. Enums: three options

| Option | Pros | Cons |
|---|---|---|
| `text` + `CHECK (status IN (...))` | Easy to change in a migration | Repeated per table |
| Postgres `ENUM` type | Compact, typed | Removing values is painful |
| Lookup table + FK | Can hold metadata (label, order) | Extra join |

Default: `text` + CHECK, mirrored by a TS union.

### 8. Soft delete, audit, timestamps

- `created_at`, `updated_at` (trigger or ORM) on every table.
- Soft delete via `deleted_at timestamptz NULL` affects every query and every unique index (use partial unique indexes). Often better: move deleted rows to an archive table, or rely on an audit log.
- Audit trail table: `(id, table_name, row_id, actor_id, action, before jsonb, after jsonb, at)`, written by triggers or the app.

### 9. Multi tenancy (preview, full in week 41)

![Multi tenancy models](../assets/images/multitenancy-models.png)

For most SaaS: **pool model** with `org_id` on every tenant owned table, composite indexes starting with `org_id`, and Postgres Row Level Security as a safety net.

### 10. Migrations without downtime: expand, migrate, contract

Renaming `tasks.title` to `tasks.name` safely:
1. **Expand:** add `name` (nullable). Deploy code that writes both.
2. **Migrate:** backfill `name = title` in batches.
3. Deploy code that reads `name`.
4. **Contract:** stop writing `title`, then drop it.

Dangerous operations on large tables: adding a column with a volatile default (older Postgres), creating indexes without `CONCURRENTLY`, adding NOT NULL without a validated CHECK first, changing column types. Always set `lock_timeout` in migrations.

## Drills

1. Normalize this table step by step to 3NF: `orders(order_id, customer_name, customer_email, customer_city, city_pincode, product_ids_csv, product_names_csv, total)`.
2. Design schemas on paper (20 minutes each): a hospital appointment system, a GitHub-like repo/issues/PR system, a college course registration system.
3. For each, write the 5 most frequent queries and the index each needs.

## POC: Multi Tenant SaaS Schema (ShipFlow style)

### Problem

Design and implement the database for a multi tenant project management SaaS: organizations, users, memberships with roles, projects, tasks, comments, labels, attachments, invitations, activity feed, and audit log. Implement in Drizzle with migrations and seed data.

### Requirements

- A user can belong to many orgs with a role per org (`owner`, `admin`, `member`, `viewer`).
- Every tenant owned row carries `org_id`; no query can return another org's data (RLS as a safety net).
- Email unique case insensitively among non deleted users.
- Task keys per project like `SHIP-123` (sequential per project, gapless enough for humans).
- Labels many-to-many with tasks; label names unique per org.
- Comments on tasks only (no polymorphism this week).
- Invitations by email with expiry and single use tokens (store hash).
- Activity feed per project (append only).
- Audit log for membership and permission changes.

### Schema (core excerpt)

```sql
CREATE TABLE organizations (
  id          uuid PRIMARY KEY,
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id          uuid PRIMARY KEY,
  email       text NOT NULL,
  name        text NOT NULL,
  deleted_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_active_uq ON users (lower(email)) WHERE deleted_at IS NULL;

CREATE TABLE memberships (
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  joined_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);
CREATE INDEX ON memberships (user_id);

CREATE TABLE projects (
  id            uuid PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key           text NOT NULL CHECK (key ~ '^[A-Z]{2,6}$'),
  name          text NOT NULL,
  next_task_no  int  NOT NULL DEFAULT 1,
  archived_at   timestamptz,
  UNIQUE (org_id, key)
);

CREATE TABLE tasks (
  id           uuid PRIMARY KEY,
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number       int  NOT NULL,
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description  text,
  status       text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','in_review','done','cancelled')),
  priority     smallint NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  assignee_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  due_at       timestamptz,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX ON tasks (org_id, project_id, status);
CREATE INDEX ON tasks (org_id, assignee_id) WHERE status NOT IN ('done','cancelled');

CREATE TABLE labels (
  id      uuid PRIMARY KEY,
  org_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name    text NOT NULL,
  color   text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  UNIQUE (org_id, lower(name))
);

CREATE TABLE task_labels (
  task_id   uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  label_id  uuid NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, label_id)
);
CREATE INDEX ON task_labels (label_id);

CREATE TABLE comments (
  id          uuid PRIMARY KEY,
  org_id      uuid NOT NULL,
  task_id     uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES users(id),
  body        text NOT NULL,
  edited_at   timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON comments (task_id, created_at);

CREATE TABLE invitations (
  id          uuid PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email       text NOT NULL,
  role        text NOT NULL CHECK (role IN ('admin','member','viewer')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz,
  invited_by  uuid NOT NULL REFERENCES users(id)
);
CREATE UNIQUE INDEX ON invitations (org_id, lower(email)) WHERE accepted_at IS NULL;

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id      uuid NOT NULL,
  actor_id    uuid,
  action      text NOT NULL,                  -- 'membership.role_changed'
  target_type text NOT NULL,
  target_id   text NOT NULL,
  before      jsonb,
  after       jsonb,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_log (org_id, at DESC);
```

Note: `UNIQUE (org_id, lower(name))` must be written as a unique index (`CREATE UNIQUE INDEX ... ON labels (org_id, lower(name))`) because table constraints cannot contain expressions. Fixing that is part of the exercise.

Task numbering: allocate `number` with `UPDATE projects SET next_task_no = next_task_no + 1 WHERE id = $1 RETURNING next_task_no - 1` inside the insert transaction (row lock serializes allocation per project, which is acceptable because it is per project, not global).

### Milestones

1. ER diagram on paper, then dbdiagram.io export, plus access patterns table.
2. Drizzle schema + generated migrations + review the generated SQL line by line.
3. Seed script: 50 orgs, 2,000 users, 500 projects, 200k tasks, 500k comments (use `COPY` or batched inserts).
4. RLS policies on tenant tables, connection sets `app.org_id` per request; prove a cross tenant query returns nothing.
5. Write the 10 main queries; run `EXPLAIN ANALYZE` on each (deep tuning is week 19).
6. Practice one expand/migrate/contract migration (rename `tasks.title` to `tasks.name`).

### Acceptance criteria

- [ ] Inserting a second active user with `Foo@x.com` when `foo@x.com` exists fails.
- [ ] 100 concurrent task creations in one project produce numbers 1 to 100 with no duplicates.
- [ ] With RLS enabled and `app.org_id` set to org A, `SELECT * FROM tasks` returns only org A tasks.
- [ ] Every FK column used in joins has an index (write a query against `pg_catalog` to check).

### Stretch goals

- Add attachments (metadata in Postgres, bytes in MinIO) and a polymorphic "watchers" feature using exclusive arcs.
- Generate the ER diagram from the live database with SchemaSpy or `dbml` export.

## Interview questions

1. Design the schema for a multi tenant SaaS. How do you guarantee tenant isolation?
2. UUID vs auto increment primary keys: trade-offs.
3. Explain 1NF, 2NF, 3NF with an example of an anomaly each prevents.
4. When do you denormalize? How do you keep it consistent?
5. How do you prevent double booking at the database level?
6. How do you rename a column on a 500 million row table with zero downtime?

## Common mistakes

- Missing indexes on foreign keys.
- Nullable everything.
- Storing comma separated lists.
- Unique on `email` without case normalization.
- Polymorphic `*_type/*_id` columns with no referential integrity.
- Business rules only in app code, none in the database.

## Rabbit hole

**Core**
- PostgreSQL docs, Constraints: https://www.postgresql.org/docs/current/ddl-constraints.html
- Prisma Data Guide, data modeling section (ORM neutral, excellent): https://www.prisma.io/dataguide
- Drizzle ORM docs: https://orm.drizzle.team/docs/overview

**Go deeper**
- Database normalization (Wikipedia, with worked examples): https://en.wikipedia.org/wiki/Database_normalization
- SQL Antipatterns, Bill Karwin (book): polymorphic associations, EAV, comma lists, all explained.
- RFC 9562 (UUIDv7): https://www.rfc-editor.org/rfc/rfc9562
- PostgreSQL Row Security Policies: https://www.postgresql.org/docs/current/ddl-rowsecurity.html
- Braintree/PayPal, Safe operations for high volume PostgreSQL: https://www.braintreepayments.com/blog/safe-operations-for-high-volume-postgresql/
- dbdiagram.io: https://dbdiagram.io

**Watch**
- CMU 15-445 Intro to Database Systems, lectures on relational model and SQL (video): https://15445.courses.cs.cmu.edu

## Done checklist

- [ ] Normalization drill and three paper schemas
- [ ] Multi tenant schema in Drizzle with seed data, RLS, and access patterns
- [ ] Expand/migrate/contract practiced
- [ ] Journal entry written
