# Design Doc: <System or Feature Name>

| Field | Value |
|---|---|
| Author | |
| Status | Draft / In review / Approved / Superseded |
| Date | |
| Reviewers | |
| Related ADRs | |

## 1. Context and problem

What is broken or missing today? Who feels the pain? Two to five sentences. Include a number if you have one ("checkout p99 is 2.4 s", "we lose 3% of webhooks").

## 2. Goals and non goals

**Goals**
- G1:
- G2:

**Non goals** (explicitly out of scope, so reviewers stop asking)
- NG1:

## 3. Requirements

### Functional
- FR1:
- FR2:

### Non functional
| Attribute | Target |
|---|---|
| Availability | e.g. 99.9% monthly |
| Latency | e.g. p99 < 200 ms for reads |
| Throughput | e.g. 5k writes/s peak |
| Durability | e.g. no acknowledged write lost |
| Consistency | e.g. read your writes for the author, eventual for others |
| Security / compliance | e.g. tenant isolation, PII encrypted |
| Cost | e.g. < $X / month at launch scale |

## 4. Capacity estimates

| Quantity | Formula | Value |
|---|---|---|
| DAU | | |
| Requests/s (avg) | DAU x actions per day / 86,400 | |
| Requests/s (peak) | avg x peak factor (2 to 10) | |
| Storage per year | records/day x size x 365 | |
| Bandwidth | req/s x payload size | |
| Cache memory | hot set x object size | |

## 5. API design

```http
POST /v1/resources
Idempotency-Key: <uuid>
Content-Type: application/json

{ ... }

201 Created
{ ... }
```

List every endpoint or message with request, response, errors, and auth.

## 6. Data model

- ER diagram (link or embed).
- DDL for every table with constraints and indexes.
- Access patterns table:

| Access pattern | Query | Index used | Frequency |
|---|---|---|---|
| | | | |

## 7. Architecture

Diagram first. Then a numbered walk through of the main flows (write path, read path).

## 8. Detailed design and deep dives

For each tricky part: the options considered, the choice, and why.

| Decision | Options | Choice | Reason | Cost of the choice |
|---|---|---|---|---|
| | | | | |

## 9. Failure modes

| Failure | Detection | Impact | Mitigation |
|---|---|---|---|
| DB primary down | | | |
| Queue backlog | | | |
| Downstream API slow | | | |
| Region outage | | | |

## 10. Observability

- Key metrics (RED for services, USE for resources):
- SLOs and alerts:
- Dashboards:
- Trace spans that matter:

## 11. Security and privacy

- AuthN / AuthZ model:
- Data classification and encryption:
- Abuse cases (rate limits, input validation, injection):

## 12. Rollout plan

- Migration steps (expand, migrate, contract):
- Feature flags:
- Rollback plan:

## 13. Alternatives considered

Why not the obvious other design? Two to three alternatives, each with a reason for rejection.

## 14. Open questions

- Q1:
