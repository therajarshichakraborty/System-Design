# Week 12: Code Architecture (Layered, Clean, Hexagonal, Vertical Slices)

> Phase 1: Low Level Design | Block C: Code Architecture | 12 to 15 hours

## Why this week matters

Patterns organize classes; architecture organizes modules. The goal is the same: keep business rules independent of frameworks, databases, and delivery mechanisms so they are easy to test and cheap to change. This is where DIP (week 4) becomes a whole codebase structure. In HLD terms, this is what lets you later split a modular monolith into services without rewriting.

## Learning outcomes

- Explain layered (n-tier), clean, hexagonal (ports and adapters), onion, and vertical slice architectures, and their shared core idea.
- Structure a TS backend so the domain has zero imports from frameworks or ORMs.
- Enforce dependency rules automatically in CI.
- Choose a pragmatic level of architecture for a given project size.

## Concepts

### 1. Layered architecture (classic n-tier)

```
Presentation (controllers, routes)
      |
Application / Service layer
      |
Domain (sometimes skipped)
      |
Data access (repositories, ORM)
```

Rule: each layer depends only on the layer below. Problem: business logic depends on data access, so the database shape leaks upward, and tests need a database. Still a fine default for simple CRUD apps.

### 2. Hexagonal architecture (ports and adapters), Alistair Cockburn

![Hexagonal architecture](../assets/images/hexagonal-architecture.png)

- The **application core** (domain + use cases) is in the middle and knows nothing about the outside.
- **Ports** are interfaces owned by the core:
  - **Inbound (driving) ports:** what the app offers (use case interfaces).
  - **Outbound (driven) ports:** what the app needs (repositories, payment gateways, clocks, email).
- **Adapters** plug into ports:
  - **Driving adapters:** HTTP controllers, CLI, cron, queue consumers, tests.
  - **Driven adapters:** Postgres repository, Stripe gateway, Resend mailer, in-memory fakes.

The insight: tests are just another driving adapter, and in-memory fakes are just another driven adapter.

### 3. Clean architecture, Robert C. Martin

![Clean architecture](../assets/images/clean-architecture.png)

Same idea, drawn as circles: Entities, Use Cases, Interface Adapters, Frameworks and Drivers. **The Dependency Rule: source code dependencies point only inward.** Inner circles never name anything in outer circles. Data crossing boundaries is in the form the inner circle wants (DTOs, not ORM rows).

Onion architecture (Jeffrey Palermo) is the same family. Do not argue about the names in interviews; explain the dependency rule.

### 4. Vertical slices

Instead of organizing by technical layer (`controllers/`, `services/`, `repositories/`), organize by **feature**:

```
src/features/
  create-project/
    handler.ts       <- HTTP
    command.ts       <- input schema
    use-case.ts      <- logic
    repo.ts          <- data access for this feature
    test.ts
  archive-project/
  list-projects/
```

Each slice is cohesive: one feature change touches one folder. Combine with a shared `domain/` for entities used by many slices. Very effective with Next.js route handlers and server actions.

### 5. A pragmatic TS structure (used in all later POCs)

```
src/
  domain/                 <- entities, value objects, domain errors, domain events
    project.ts
    task.ts
    errors.ts
  application/            <- use cases + ports
    ports.ts              <- ProjectRepository, Clock, IdGenerator, EventPublisher
    create-task.ts
    move-task.ts
  infra/                  <- adapters
    db/schema.ts          <- Drizzle schema
    db/project-repo.ts    <- implements ProjectRepository
    http/routes.ts        <- Hono routes (driving adapter)
    http/mappers.ts       <- DTO <-> domain
    memory/project-repo.ts
  main.ts                 <- composition root
```

Dependency rule as an allowed import table:

| From \ To | domain | application | infra |
|---|---|---|---|
| domain | yes | no | no |
| application | yes | yes | no |
| infra | yes | yes | yes |
| main.ts | yes | yes | yes |

### 6. Enforce it automatically

```js
// .dependency-cruiser.cjs (excerpt)
module.exports = {
  forbidden: [
    { name: 'domain-is-pure', severity: 'error',
      from: { path: '^src/domain' }, to: { path: '^src/(application|infra)|node_modules' } },
    { name: 'app-not-infra', severity: 'error',
      from: { path: '^src/application' }, to: { path: '^src/infra' } },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
};
```

Run `depcruise src` in CI. Architecture that is not enforced decays within months.

### 7. Mapping between layers

The ORM row is not your entity. Map explicitly:

```ts
// infra/db/task-mapper.ts
export const toDomain = (row: TaskRow): Task =>
  Task.rehydrate({ id: TaskId(row.id), title: row.title, status: row.status as TaskStatus, version: row.version });

export const toRow = (t: Task): NewTaskRow => ({ id: t.id, title: t.title, status: t.status, version: t.version });
```

Yes, it is boilerplate. It buys you: schema changes do not ripple into business logic, and entities can enforce invariants (rehydrate vs create).

### 8. How much architecture?

| Project | Recommendation |
|---|---|
| Hackathon, prototype | Next.js route handlers calling Drizzle directly. Fine. |
| Small product, 1 to 2 devs | Vertical slices + shared domain, ports only for external services (payments, email, LLMs). |
| Growing product, complex rules | Full hexagonal for the core domains, CRUD slices for the boring parts. |
| Multiple teams | Modular monolith with module boundaries enforced (week 38), hexagonal inside modules. |

Architecture should be proportional to the cost of change. Over architecting a CRUD app is as much a failure as under architecting a payments system.

## Drills

1. Draw your ShipFlow AI or ReviewRay code structure as hexagonal: list ports and adapters. Which business logic currently imports infrastructure?
2. Explain clean architecture to a rubber duck in 3 minutes without saying "layer".
3. Convert one existing feature to a vertical slice.

## POC: Tasks API in Hexagonal Style

### Problem

A Kanban style tasks API (projects, columns, tasks) built twice over the same core: once with Postgres and once in memory, plus HTTP and CLI driving adapters.

### Requirements

Functional:
- Create project with default columns (Todo, In Progress, Done).
- Create task, move task between columns with position ordering, assign user, set due date.
- WIP limit per column (cannot exceed N tasks in "In Progress").
- List board with tasks ordered by position.

Non functional:
- `domain/` and `application/` have zero imports from `hono`, `drizzle-orm`, or `pg`.
- Same use case test suite runs against both in-memory and Postgres adapters (contract tests).
- dependency-cruiser rules in CI.

### Database design

```sql
CREATE TABLE projects (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE columns (
  id          text PRIMARY KEY,
  project_id  text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL,
  position    int  NOT NULL,
  wip_limit   int  CHECK (wip_limit IS NULL OR wip_limit > 0),
  UNIQUE (project_id, position),
  UNIQUE (project_id, name)
);

CREATE TABLE tasks (
  id          text PRIMARY KEY,
  project_id  text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  column_id   text NOT NULL REFERENCES columns(id),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  position    text NOT NULL,              -- fractional index string, e.g. "a0", "a0V"
  assignee_id text,
  due_at      timestamptz,
  version     int  NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (column_id, position)
);
CREATE INDEX ON tasks (column_id, position);
```

Position ordering: use **fractional indexing** (string keys between neighbours) so moving a task updates one row instead of renumbering a column. This is how Figma and Linear do it.

### Architecture

```mermaid
flowchart LR
  subgraph Driving
    HTTP[Hono routes]
    CLI[CLI commands]
    T[Contract tests]
  end
  subgraph Core
    UC[Use cases: CreateTask, MoveTask, ...]
    D[Domain: Project, Column, Task]
    P[[Ports: ProjectRepo, Clock, IdGen]]
  end
  subgraph Driven
    PG[Drizzle Postgres repo]
    MEM[In-memory repo]
  end
  HTTP --> UC
  CLI --> UC
  T --> UC
  UC --> D
  UC --> P
  PG -.implements.-> P
  MEM -.implements.-> P
```

### Milestones

1. Domain + use cases + in-memory adapter + tests.
2. Postgres adapter with Drizzle + mappers + contract tests passing for both.
3. Hono HTTP adapter + zod DTOs.
4. CLI adapter (`tasks move <id> --to done`).
5. dependency-cruiser in CI, try to break a rule and watch CI fail.

### Acceptance criteria

- [ ] Contract test suite is one file, parameterized by adapter, green for both.
- [ ] Moving a task over the WIP limit returns a domain error mapped to HTTP 409.
- [ ] Moving a task updates exactly one row (check with query logging).
- [ ] CI fails if `domain/` imports `drizzle-orm`.

### Stretch goals

- Add a vertical slice "archive project" next to the hexagonal core and compare.
- Swap Hono for Next.js route handlers without touching `application/`.

## Interview questions

1. What is the dependency rule? Why does it matter?
2. Ports vs adapters: give two examples of each from a real app.
3. Layered vs hexagonal: what concrete problem does hexagonal fix?
4. How do you stop architecture rules from eroding over time?
5. When is clean architecture overkill?

## Common mistakes

- Domain entities that are Drizzle or Prisma models.
- Ports named after technologies (`PostgresUserPort`).
- "Use cases" that are just pass through to repositories (then you do not need them).
- Folders that look hexagonal but imports that do not respect it.

## Rabbit hole

**Core**
- Alistair Cockburn, Hexagonal Architecture: https://alistair.cockburn.us/hexagonal-architecture/
- Uncle Bob, The Clean Architecture: https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html
- Jimmy Bogard, Vertical Slice Architecture: https://www.jimmybogard.com/vertical-slice-architecture/

**Go deeper**
- Herberto Graca, DDD, Hexagonal, Onion, Clean, CQRS: how I put it all together: https://herbertograca.com/2017/11/16/explicit-architecture-01-ddd-hexagonal-onion-clean-cqrs-how-i-put-it-all-together/
- dependency-cruiser: https://github.com/sverweij/dependency-cruiser
- Fractional indexing (Figma's realtime editing post covers it): https://www.figma.com/blog/realtime-editing-of-ordered-sequences/
- Clean Architecture, Robert C. Martin (book)
- Get Your Hands Dirty on Clean Architecture, Tom Hombergs (book, Java but clear)

## Done checklist

- [ ] Own project mapped to ports and adapters
- [ ] Tasks API with two driven and two driving adapters
- [ ] Contract tests + dependency rules in CI
- [ ] Journal entry written
