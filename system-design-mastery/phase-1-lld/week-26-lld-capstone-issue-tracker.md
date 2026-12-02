# Week 26: LLD Capstone (Mini Jira) and Phase 1 Review

> Phase 1: Low Level Design | Capstone | 15 to 20 hours

## Why this week matters

The capstone proves you can combine everything from Phase 1 into one coherent, well designed, tested product: TypeScript modeling, SOLID, patterns, hexagonal architecture, DDD aggregates, a real API, a real schema, concurrency control, and performance. It becomes a portfolio piece, and it is the foundation you will scale in Phase 2 thinking. Give it its own repository.

## The product: `trackr`, a mini Jira

### Functional requirements

1. **Workspaces and members** with roles (owner, admin, member, viewer) and fine grained permissions.
2. **Projects** with keys (`SHIP`) and sequential issue numbers (`SHIP-42`).
3. **Issues** with type (bug, story, task, epic), title, description (markdown), priority, assignee, reporter, labels, due date, story points, parent (epic) and sub tasks.
4. **Configurable workflows per project**: statuses and allowed transitions with guards (for example "cannot move to Done unless all sub tasks are Done", "only admins can reopen") and post functions (for example "on Done, set resolution and resolved_at").
5. **Comments** with mentions (`@name`) and edit history.
6. **Watchers and notifications** (in app + email stub), digest batching (one email per 10 minutes per user).
7. **Activity log** per issue and **audit log** per workspace.
8. **Search** with a mini query language: `project = SHIP AND status != Done AND assignee = me ORDER BY priority DESC`.
9. **Boards** (Kanban) with fractional ordering and WIP limits.
10. **Plugins**: a plugin API for custom field types and automation rules ("when issue created with label `security`, assign to user X and set priority P1").
11. **Webhooks** with HMAC signatures and retries.

### Non functional requirements

- Hexagonal architecture with enforced dependency rules.
- Every write is idempotent (Idempotency-Key) and every update uses optimistic concurrency (ETag / version).
- p95 under 100 ms for issue read, search, and board views with 1M issues seeded.
- 85%+ coverage on domain and application layers, property tests for workflow engine and ordering.
- OpenAPI documented, typed client generated.
- Zero cross workspace data leaks (RLS + tests).

## Architecture

```mermaid
flowchart TB
  subgraph Driving adapters
    HTTP[Hono REST API + OpenAPI]
    CLI[trackr CLI]
    WH_IN[Inbound webhooks e.g. GitHub]
    JOBS[Job runner: digests, webhooks, automation]
  end
  subgraph Application
    UC1[Issue use cases]
    UC2[Workflow use cases]
    UC3[Search use case]
    UC4[Notification use cases]
  end
  subgraph Domain
    ISS[Issue aggregate]
    WF[Workflow engine: State + Chain of guards + Command post functions]
    PERM[Permission policy: Strategy]
    QL[Query language: Interpreter + Visitor]
    EV[Domain events]
  end
  subgraph Driven adapters
    PG[(Postgres via Drizzle)]
    OUT[Outbox table]
    MAIL[Email adapter]
    HOOK[Webhook sender with HMAC]
  end
  HTTP --> UC1 & UC2 & UC3 & UC4
  CLI --> UC1
  WH_IN --> UC1
  JOBS --> UC4
  UC1 --> ISS
  UC2 --> WF
  UC3 --> QL
  UC1 & UC2 --> PERM
  ISS --> EV
  UC1 --> PG
  UC1 --> OUT
  JOBS --> MAIL
  JOBS --> HOOK
```

### Pattern map (you must be able to point to each in code)

| Need | Pattern |
|---|---|
| Workflow statuses with behaviour | State + transition table |
| Transition guards | Chain of Responsibility / Specification |
| Post functions and automation actions | Command |
| Notifications, watchers, webhooks | Observer via domain events + outbox |
| Permission checks | Strategy (role based now, attribute based later) + Proxy around use cases |
| Search query language | Interpreter (parser) + Visitor (compile AST to SQL) |
| Custom field types | Plugin architecture + Factory registry |
| Issue creation with many options | Builder |
| Email providers | Adapter |
| Retry, timeout, logging on webhooks | Decorator |
| Issue hierarchy (epic, story, subtask) | Composite (progress roll up) |

### Workflow engine design

```ts
interface TransitionDef {
  from: StatusId; to: StatusId; name: string;
  guards: Guard[];            // all must pass
  postFunctions: PostFn[];    // executed after transition, inside the same transaction
}
interface Guard { check(ctx: TransitionCtx): Result<void, GuardFailure> }
interface PostFn { run(ctx: TransitionCtx): void }

const allSubtasksDone: Guard = {
  check: ({ issue }) => issue.subtasks.every(s => s.category === 'done') ? Ok(undefined) : Err({ code: 'SUBTASKS_OPEN' }),
};
const onlyRoles = (...roles: Role[]): Guard => ({
  check: ({ actor }) => roles.includes(actor.role) ? Ok(undefined) : Err({ code: 'ROLE_REQUIRED', roles }),
});
```

Workflows are stored as data (JSON) per project, validated by zod, and compiled into `TransitionDef`s with guard and post function **registries** (plugins can register new ones).

### Query language

```
query    := expr (ORDER BY field (ASC|DESC))?
expr     := term ((AND|OR) term)*
term     := NOT? (comparison | '(' expr ')')
comparison := field op value | field IN '(' value (',' value)* ')'
op       := = | != | > | < | >= | <= | ~      (~ = text contains)
```

Parse to an AST (discriminated union), validate fields against the schema (including custom fields), and compile with a visitor into parameterized SQL (never string concatenate user input).

## Database design

```mermaid
erDiagram
  WORKSPACES ||--o{ MEMBERS : has
  USERS ||--o{ MEMBERS : joins
  WORKSPACES ||--o{ PROJECTS : owns
  PROJECTS ||--|| WORKFLOWS : uses
  WORKFLOWS ||--o{ STATUSES : defines
  WORKFLOWS ||--o{ TRANSITIONS : defines
  PROJECTS ||--o{ ISSUES : contains
  ISSUES ||--o{ ISSUES : "parent of"
  ISSUES ||--o{ COMMENTS : has
  ISSUES }o--o{ LABELS : tagged
  ISSUES ||--o{ ISSUE_WATCHERS : watched
  ISSUES ||--o{ CUSTOM_FIELD_VALUES : has
  PROJECTS ||--o{ CUSTOM_FIELDS : defines
  ISSUES ||--o{ ISSUE_ACTIVITY : logs
  WORKSPACES ||--o{ OUTBOX : emits
  WORKSPACES ||--o{ WEBHOOK_SUBSCRIPTIONS : has
```

```sql
CREATE TABLE workflows (
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL,
  name          text NOT NULL,
  definition    jsonb NOT NULL,           -- statuses, transitions, guard and post function configs
  version       int NOT NULL DEFAULT 1
);

CREATE TABLE issues (
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL,
  project_id    uuid NOT NULL REFERENCES projects(id),
  number        int NOT NULL,
  type          text NOT NULL CHECK (type IN ('bug','story','task','epic','subtask')),
  title         text NOT NULL,
  description   text,
  status_id     text NOT NULL,
  status_category text NOT NULL CHECK (status_category IN ('todo','in_progress','done')),
  priority      smallint NOT NULL CHECK (priority BETWEEN 1 AND 5),
  assignee_id   uuid,
  reporter_id   uuid NOT NULL,
  parent_id     uuid REFERENCES issues(id),
  story_points  numeric(4,1),
  rank          text NOT NULL,            -- fractional index for board ordering
  due_at        timestamptz,
  resolved_at   timestamptz,
  search_tsv    tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(description,''))) STORED,
  version       int NOT NULL DEFAULT 1,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, number)
);
CREATE INDEX ON issues (workspace_id, project_id, status_category, priority DESC);
CREATE INDEX ON issues (workspace_id, assignee_id) WHERE status_category <> 'done';
CREATE INDEX ON issues (project_id, status_id, rank);
CREATE INDEX ON issues USING gin (search_tsv);
CREATE INDEX ON issues (parent_id);

CREATE TABLE custom_fields (
  id          uuid PRIMARY KEY,
  project_id  uuid NOT NULL REFERENCES projects(id),
  key         text NOT NULL,
  type        text NOT NULL,              -- registered by plugins: 'number','select','user','date', ...
  config      jsonb NOT NULL DEFAULT '{}',
  UNIQUE (project_id, key)
);

CREATE TABLE custom_field_values (
  issue_id    uuid NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  field_id    uuid NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value       jsonb NOT NULL,
  PRIMARY KEY (issue_id, field_id)
);
CREATE INDEX ON custom_field_values USING gin (value);

CREATE TABLE outbox (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  uuid NOT NULL,
  topic         text NOT NULL,             -- 'issue.transitioned'
  payload       jsonb NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz
);
CREATE INDEX ON outbox (id) WHERE processed_at IS NULL;

CREATE TABLE webhook_deliveries (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subscription_id uuid NOT NULL,
  outbox_id       bigint NOT NULL REFERENCES outbox(id),
  attempt         int NOT NULL,
  status_code     int,
  error           text,
  next_retry_at   timestamptz,
  delivered_at    timestamptz,
  UNIQUE (subscription_id, outbox_id, attempt)
);
```

Custom fields use a typed EAV with jsonb values. Discuss the trade-off (flexibility vs query complexity) in your design doc; it is a great interview story.

## Milestones (suggested 2 weekends)

1. Design doc (template), ADRs for: architecture style, ID strategy, custom fields storage, workflow as data, search approach.
2. Domain: Issue aggregate, workflow engine, permission policies, with property tests ("no sequence of valid transitions reaches a status outside the workflow", "board ranks always strictly ordered").
3. Persistence + RLS + seed of 1M issues.
4. API with idempotency, ETags, OpenAPI, problem details.
5. Query language parser + SQL compiler + tests for injection safety.
6. Outbox + job runner: notifications with digests, webhooks with HMAC and retries, automation rules plugin.
7. Performance pass with `query-lab` techniques, README with numbers.
8. Record a 10 minute video walkthrough of the architecture (portfolio gold).

## Acceptance criteria

- [ ] A workspace admin defines a new workflow via API; issues follow it immediately; guards and post functions enforced.
- [ ] Two users moving the same issue concurrently: one succeeds, the other gets 412.
- [ ] `project = SHIP AND status != Done AND assignee = me` returns correct results under 100 ms on 1M issues.
- [ ] Malicious query strings (`'; DROP TABLE issues; --`) are parsed as text values or rejected, never executed.
- [ ] Webhook receiver down for 10 minutes: deliveries retried with backoff and eventually delivered, in order per issue.
- [ ] dependency-cruiser passes; domain has zero infra imports.
- [ ] A new custom field type (for example "URL") added as a plugin without touching core.

## Phase 1 review checklist

Go through each and rate yourself 1 to 5 in the progress tracker:

- [ ] TS type modeling (unions, branded types, generics)
- [ ] SOLID, explained with your own examples
- [ ] All 23 GoF patterns + JS native patterns
- [ ] Refactoring catalog and code smells
- [ ] Clean / hexagonal architecture
- [ ] DDD aggregates and bounded contexts
- [ ] API design, idempotency, pagination
- [ ] Testing strategy, property based tests
- [ ] Schema design, normalization, constraints
- [ ] Node runtime and streams
- [ ] Concurrency and isolation levels
- [ ] Indexing and query plans
- [ ] 12 machine coding problems solved under time

Redo the 3 lowest rated topics' drills before week 27.

## Interview questions (capstone defence)

1. Walk me through the architecture of your project. Why hexagonal?
2. How does your workflow engine work? How would a customer add a new guard?
3. How do you store custom fields? What are the trade-offs?
4. How do you guarantee notifications are sent exactly once? (Trick: you cannot; at least once + idempotent consumers.)
5. How does your search query language avoid SQL injection?
6. What would you change to support 10,000 workspaces and 1 billion issues? (Bridge to Phase 2.)

## Rabbit hole

**Core**
- Atlassian, Jira workflow concepts (to borrow vocabulary): https://support.atlassian.com/jira-cloud-administration/docs/work-with-issue-workflows/
- Linear's engineering posts on sync and performance: https://linear.app/blog
- Specification pattern: https://en.wikipedia.org/wiki/Specification_pattern

**Go deeper**
- Crafting Interpreters (parser design): https://craftinginterpreters.com
- Webhooks best practices (Standard Webhooks spec): https://www.standardwebhooks.com
- PostgreSQL full text search: https://www.postgresql.org/docs/current/textsearch.html
- Entity Attribute Value model trade-offs: https://en.wikipedia.org/wiki/Entity%E2%80%93attribute%E2%80%93value_model

## Done checklist

- [ ] Capstone repo public with README, design doc, ADRs, video
- [ ] All acceptance criteria green
- [ ] Phase 1 review ratings filled
- [ ] Q2 self assessment in the progress tracker
- [ ] Journal entry written
