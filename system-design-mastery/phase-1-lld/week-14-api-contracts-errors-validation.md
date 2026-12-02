# Week 14: API Contracts, Errors, Validation, and Idempotency

> Phase 1: Low Level Design | Block C: Code Architecture | 12 to 15 hours

## Why this week matters

Your API is the contract other people build on, and the hardest thing to change later. Good API design (resource modeling, status codes, error shapes, pagination, idempotency, versioning) is asked in both LLD and HLD rounds, and getting it right avoids entire categories of production incidents (double charges, broken clients, unbounded queries).

## Learning outcomes

- Design REST resources, URLs, methods, and status codes with consistent semantics.
- Build validation at the edge with zod, a single error format (RFC 9457 problem details), and typed domain errors mapped to HTTP.
- Implement idempotency keys correctly, including the concurrent duplicate request case.
- Implement cursor pagination, filtering, sorting, sparse fields, and rate limit headers.
- Version and evolve APIs without breaking clients; generate OpenAPI from code.

## Concepts

### 1. Resource modeling

| Action | Method + path | Success | Notes |
|---|---|---|---|
| List | `GET /v1/projects?status=active&limit=20&cursor=...` | 200 | Always paginated |
| Create | `POST /v1/projects` | 201 + `Location` | Idempotency-Key header |
| Read | `GET /v1/projects/{id}` | 200 | ETag for caching |
| Replace | `PUT /v1/projects/{id}` | 200 | Idempotent by definition |
| Partial update | `PATCH /v1/projects/{id}` | 200 | `If-Match` for optimistic concurrency |
| Delete | `DELETE /v1/projects/{id}` | 204 | Idempotent: second delete is still 204 or 404, decide and document |
| Nested | `GET /v1/projects/{id}/tasks` | 200 | Nest one level max |
| Action (non CRUD) | `POST /v1/orders/{id}/cancel` | 200 | Verbs as sub resources when state machine transitions matter |

Rules: plural nouns, lowercase kebab-case, no verbs in CRUD paths, IDs opaque strings (`prj_01J...`), timestamps ISO 8601 UTC, money as `{ amount_minor, currency }`.

### 2. Status codes that matter

| Code | Use |
|---|---|
| 200 / 201 / 202 / 204 | OK / Created / Accepted for async processing / No content |
| 400 | Malformed request, validation failed |
| 401 | Not authenticated |
| 403 | Authenticated but not allowed |
| 404 | Not found (also use instead of 403 to avoid leaking existence) |
| 409 | Conflict: state transition invalid, duplicate, version mismatch |
| 412 | Precondition failed (`If-Match` ETag mismatch) |
| 422 | Semantically invalid (some teams use 400 for all validation; be consistent) |
| 429 | Rate limited, include `Retry-After` |
| 500 / 502 / 503 / 504 | Server bug / bad upstream / overloaded or maintenance / upstream timeout |

### 3. One error format: problem details (RFC 9457)

```json
{
  "type": "https://api.example.com/errors/wip-limit-exceeded",
  "title": "WIP limit exceeded",
  "status": 409,
  "detail": "Column 'In Progress' allows 5 tasks, it already has 5.",
  "instance": "/v1/tasks/tsk_01J9Z/move",
  "code": "WIP_LIMIT_EXCEEDED",
  "requestId": "req_7f3a",
  "errors": [{ "path": "columnId", "message": "..." }]
}
```

Map domain errors centrally:

```ts
const httpStatusFor: Record<DomainErrorCode, number> = {
  NOT_FOUND: 404, WIP_LIMIT_EXCEEDED: 409, INVALID_TRANSITION: 409,
  VERSION_CONFLICT: 412, FORBIDDEN: 403, VALIDATION: 400,
};

app.onError((err, c) => {
  if (err instanceof DomainError) {
    return c.json(problem(err, c.req.path, c.get('requestId')), httpStatusFor[err.code]);
  }
  log.error({ err, requestId: c.get('requestId') });
  return c.json({ type: 'about:blank', title: 'Internal error', status: 500, requestId: c.get('requestId') }, 500);
});
```

Never leak stack traces or SQL errors to clients.

### 4. Validation at the edge with zod, one schema to rule them all

```ts
export const CreateTaskBody = z.object({
  title: z.string().trim().min(1).max(200),
  columnId: z.string().regex(/^col_[a-z0-9]{12,}$/),
  dueAt: z.string().datetime().optional(),
  assigneeId: z.string().optional(),
}).strict(); // reject unknown keys

export type CreateTaskBody = z.infer<typeof CreateTaskBody>;
```

With `@hono/zod-openapi` (or `zod-to-openapi`), the same schema validates requests, types handlers, and generates the OpenAPI spec. Single source of truth.

Validation layers:
- **Shape and format** (edge, zod): types, lengths, formats.
- **Business rules** (domain): WIP limit, state transitions.
- **Integrity** (database): constraints, uniques, foreign keys. The last line of defence against races.

### 5. Idempotency keys (the important one)

Network retries mean clients will send the same POST twice. Without idempotency you double charge, double book, double send.

```mermaid
sequenceDiagram
  participant C as Client
  participant API
  participant DB
  C->>API: POST /payments (Idempotency-Key: k1)
  API->>DB: INSERT idempotency_keys (k1, status=in_progress) ON CONFLICT DO NOTHING
  alt inserted (first time)
    API->>API: process payment
    API->>DB: UPDATE idempotency_keys SET status=done, response=...
    API-->>C: 201 response
  else exists and done
    API->>DB: SELECT response
    API-->>C: replay stored response (same status, same body)
  else exists and in_progress
    API-->>C: 409 Conflict "request in progress, retry later"
  end
```

```sql
CREATE TABLE idempotency_keys (
  tenant_id      text NOT NULL,
  key            text NOT NULL,
  request_hash   text NOT NULL,             -- reject same key with a different body (422)
  status         text NOT NULL CHECK (status IN ('in_progress','done')),
  response_code  int,
  response_body  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  locked_until   timestamptz NOT NULL,      -- recover from crashed in_progress requests
  PRIMARY KEY (tenant_id, key)
);
-- clean up keys older than 24 h with a scheduled job
```

Edge cases interviewers love: same key with different payload (reject), crash mid processing (lock expiry then retry), key scope (per tenant or per user), retention window.

### 6. Pagination

| Type | How | Pros | Cons |
|---|---|---|---|
| Offset | `?page=3&size=20` -> `OFFSET 40` | Simple, jump to page | Slow on deep pages (scans and discards), duplicates/skips when data changes |
| Cursor (keyset) | `?cursor=<opaque>&limit=20` -> `WHERE (created_at, id) < ($1, $2)` | Fast at any depth, stable | No random page jumps |

```ts
// opaque cursor = base64url(JSON.stringify({ c: lastCreatedAt, i: lastId }))
const rows = await db.execute(sql`
  SELECT * FROM tasks
  WHERE project_id = ${projectId}
    AND (created_at, id) < (${cursor.c}, ${cursor.i})
  ORDER BY created_at DESC, id DESC
  LIMIT ${limit + 1}
`);
const hasMore = rows.length > limit;
```

Fetch `limit + 1` to know if there is a next page without a COUNT. Index: `(project_id, created_at DESC, id DESC)`. Always cap `limit` (for example max 100).

### 7. Concurrency control over HTTP

- `ETag: "v7"` on GET; client sends `If-Match: "v7"` on PATCH; server returns 412 if the version changed. This is optimistic concurrency at the API level (lost update prevention).

### 8. Versioning and evolution

Strategies: URL (`/v1`), header (`API-Version: 2025-01-01`, Stripe style date versions), or content negotiation. Most important: **additive changes are non breaking** (new optional fields, new endpoints). Breaking: removing or renaming fields, changing types, new required inputs, changing semantics.

Robustness principle for clients: ignore unknown fields. Deprecate with `Deprecation` and `Sunset` headers and measure usage before removing.

### 9. REST vs RPC vs GraphQL (preview, more in week 28)

REST for public resource APIs, RPC (tRPC, gRPC) for internal service to service or tightly coupled frontends, GraphQL for many clients with different data needs. Your choice must be justified by consumers, not fashion.

## Drills

1. Review the API of one of your projects against this week: list every inconsistency.
2. Design the full API (paths, methods, codes, errors) for a hotel booking service on paper in 20 minutes.
3. Write the idempotency middleware sequence from memory, including all 3 branches.

## POC: Production Grade REST API

### Problem

Turn the week 12 Tasks API into a production grade public API.

### Requirements

- Hono + `@hono/zod-openapi`: every route defined by zod schemas; `/openapi.json` and a Swagger or Scalar UI.
- Problem details error format everywhere, typed domain errors mapped centrally.
- Idempotency middleware for all POSTs using the table above, including concurrent duplicates and payload mismatch.
- Cursor pagination on all list endpoints, with filters (`status`, `assigneeId`, `dueBefore`) and sort whitelist.
- ETag + `If-Match` on task PATCH.
- Request ID middleware (accept `X-Request-Id` or generate), structured logs with it.
- Simple per API key fixed window rate limit with `RateLimit-*` and `Retry-After` headers.
- API keys stored hashed (SHA-256), shown once on creation.

### Database additions

```sql
CREATE TABLE api_keys (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  prefix      text NOT NULL,                 -- first 8 chars, shown in UI for identification
  key_hash    text NOT NULL UNIQUE,          -- sha256 of the full key
  scopes      text[] NOT NULL DEFAULT '{}',
  last_used_at timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

### Milestones

1. OpenAPI routes with zod, problem details, request IDs.
2. Cursor pagination + filters + sort, with index proof (`EXPLAIN`).
3. Idempotency middleware with 3 branch tests and a race test (two concurrent identical POSTs).
4. ETags, rate limiting, API keys.
5. Generate a typed client from OpenAPI (`openapi-typescript`) and use it in an integration test.

### Acceptance criteria

- [ ] 50 concurrent identical POSTs with the same key create exactly 1 task.
- [ ] Same key, different body returns 422.
- [ ] PATCH with a stale ETag returns 412.
- [ ] Listing page 500 is as fast as page 1 (cursor), with numbers in the README.
- [ ] No route without an OpenAPI schema (test fails if any).

### Stretch goals

- Add date based versioning with a transformation layer for an old version.
- Add webhooks with HMAC signatures for `task.moved`.

## Interview questions

1. Design the API for a payments service. How do you make `POST /payments` safe to retry?
2. Offset vs cursor pagination: trade-offs and implementation.
3. 401 vs 403 vs 404 for a resource the user cannot access?
4. How do you evolve an API without breaking mobile clients you cannot force-update?
5. What goes in an error response? What must never go in it?
6. How do you prevent lost updates when two users edit the same resource?

## Common mistakes

- 200 OK with `{ "error": ... }` in the body.
- Unbounded list endpoints.
- Idempotency implemented as "check then insert" without a unique constraint (race condition).
- Exposing auto increment IDs (enumeration and business intelligence leaks).

## Rabbit hole

**Core**
- RFC 9457 Problem Details for HTTP APIs: https://www.rfc-editor.org/rfc/rfc9457
- Stripe API reference (the gold standard to imitate): https://docs.stripe.com/api
- Brandur Leach, Implementing Stripe-like idempotency keys in Postgres: https://brandur.org/idempotency-keys

**Go deeper**
- Zalando RESTful API guidelines: https://opensource.zalando.com/restful-api-guidelines/
- Google API Improvement Proposals (AIP): https://google.aip.dev
- Microsoft REST API guidelines: https://github.com/microsoft/api-guidelines
- Use The Index Luke, paging through results (no offset): https://use-the-index-luke.com/no-offset
- Hono Zod OpenAPI: https://hono.dev/examples/zod-openapi
- IETF RateLimit header fields draft: https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/

**Watch**
- Stripe's API versioning approach (blog): https://stripe.com/blog/api-versioning

## Done checklist

- [ ] API review of an old project
- [ ] Production grade API with OpenAPI, problem details, idempotency, cursors, ETags, rate limits
- [ ] Race tests green
- [ ] Journal entry written
