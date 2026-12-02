# Week 40: Observability, Deployment, and Infrastructure

> Phase 2: High Level Design | Block H: Architecture and Operations | 12 to 15 hours

## Why this week matters

You cannot operate what you cannot see, and you cannot change what you cannot deploy safely. Senior engineers design systems with observability (logs, metrics, traces), SLOs, alerting, and safe rollouts from day one. In interviews, "how would you monitor this?" and "how would you roll this out?" separate good answers from great ones. This week also covers the infrastructure vocabulary (containers, Kubernetes, IaC) every backend engineer needs.

## Learning outcomes

- Instrument services with OpenTelemetry for traces, metrics, and logs, correlated by trace id.
- Apply RED (rate, errors, duration) for services and USE (utilization, saturation, errors) for resources.
- Define SLOs, error budgets, and multi window burn rate alerts.
- Explain deployment strategies (rolling, blue-green, canary, feature flags, dark launches) and safe database migrations.
- Explain containers, Kubernetes primitives, autoscaling, and infrastructure as code at a working level.
- Run an incident: detect, mitigate, communicate, postmortem.

## Concepts

### 1. The three pillars (plus profiles)

![Observability pipeline](../assets/images/observability-pipeline.png)

| Signal | What | Strength | Weakness | Tools |
|---|---|---|---|---|
| Metrics | Numeric time series with labels | Cheap, aggregatable, great for alerts and dashboards | Low detail, cardinality limits | Prometheus, Grafana, Datadog |
| Logs | Discrete events with context | Rich detail, debugging | Expensive at volume, hard to aggregate | Loki, ELK/OpenSearch, CloudWatch |
| Traces | A request's path across services as spans | Find where time goes, cross service causality | Sampling, instrumentation effort | Tempo, Jaeger, Honeycomb |
| Profiles | CPU/memory by function over time | Find hot code | Overhead, newer | Pyroscope, Parca |

Correlate them: every log line includes `trace_id` and `span_id`; metrics have exemplars pointing to traces.

### 2. OpenTelemetry (OTel)

- Vendor neutral APIs and SDKs; the **Collector** receives, processes (batch, sample, redact), and exports to any backend.
- Auto instrumentation for HTTP, fetch, pg, redis, kafka clients; manual spans for business steps.
- **Context propagation** via the W3C `traceparent` header across HTTP and in message headers across queues.

```ts
import { trace, SpanStatusCode } from '@opentelemetry/api';
const tracer = trace.getTracer('checkout');

export async function placeOrder(cmd: PlaceOrder) {
  return tracer.startActiveSpan('placeOrder', async (span) => {
    span.setAttributes({ 'order.items': cmd.items.length, 'tenant.id': cmd.tenantId });
    try {
      const r = await doWork(cmd);
      return r;
    } catch (e) {
      span.recordException(e as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally { span.end(); }
  });
}
```

Sampling: head based (decide at the start, cheap, may miss rare errors) vs tail based (decide after the trace completes, in the Collector: keep all errors and slow traces, sample the rest).

### 3. What to measure

**RED** for every service endpoint: Rate (req/s), Errors (rate or ratio), Duration (latency histograms, p50/p95/p99).
**USE** for every resource: Utilization, Saturation (queue length, wait time), Errors. CPU, memory, disk, network, connection pools, thread pools, event loop.
**Four golden signals** (Google SRE): latency, traffic, errors, saturation.
**Business metrics:** orders/min, signups, payment success rate. Often the best alert signals.
**Node specific:** event loop lag, GC pauses, heap used, active handles.
**Queue specific:** consumer lag, age of oldest message, DLQ size.

Use **histograms** for latency (not averages); keep label **cardinality** bounded (never user id or request id as a metric label).

### 4. SLOs and alerting

- SLI example: `good = requests with status < 500 and duration < 300ms; SLI = good / total`.
- SLO: 99.9% over 30 days -> error budget = 0.1%.
- **Burn rate** = how fast you consume the budget. Burn rate 1 = exactly exhaust the budget in 30 days.
- **Multi window, multi burn rate alerts** (Google SRE workbook): page if burn rate > 14.4 over 1 h AND over 5 min (2% of budget in an hour); ticket if burn rate > 1 over 3 days. This catches fast and slow burns with few false alarms.
- Alert on **symptoms** users feel (SLO burn), not causes (CPU 80%). Causes go on dashboards.
- Every page must be actionable, with a runbook link.

### 5. Deployment strategies

| Strategy | How | Rollback | Cost |
|---|---|---|---|
| Recreate | Stop old, start new | Redeploy old | Downtime |
| Rolling | Replace instances gradually | Roll back gradually | Mixed versions during rollout |
| Blue-green | Full new environment, switch traffic at once | Switch back instantly | 2x resources during switch |
| Canary | Send 1% -> 10% -> 50% -> 100% to the new version, watching SLOs | Shift traffic back | Needs good metrics and automation |
| Feature flags | Deploy code dark, enable per user/tenant/percentage | Toggle off | Flag debt, testing combinations |
| Shadow / dark launch | Mirror production traffic to the new version, discard responses | n/a | Extra load; careful with side effects |

Rules: deploys must be **backward compatible** with the previous version (both run at once during rollout); **decouple deploy from release** with feature flags; automate canary analysis against SLO metrics.

**Database migrations with zero downtime** (week 16 expand/migrate/contract): never deploy code that requires a schema change in the same step as the change; schema changes must work with old and new code.

### 6. CI/CD pipeline

```mermaid
flowchart LR
  PR[Pull request] --> CI[CI: typecheck, lint, unit,<br/>integration w/ Testcontainers,<br/>contract tests, build image,<br/>SBOM + vuln scan]
  CI --> MERGE[Merge to main]
  MERGE --> STG["Deploy to staging<br/>migrations (expand)"]
  STG --> E2E[E2E + smoke tests]
  E2E --> CAN[Canary 5% prod]
  CAN -->|SLOs healthy 15 min| FULL[100% rollout]
  CAN -->|burn rate high| RB[Auto rollback]
```

### 7. Containers and Kubernetes (working vocabulary)

- **Container:** process isolation via namespaces + cgroups, packaged as an image (layers). Multi stage Dockerfiles keep images small; run as non root; one process per container.
- **Kubernetes primitives:** Pod (one or more containers), Deployment (desired replicas, rolling updates), Service (stable virtual IP + load balancing), Ingress / Gateway API (HTTP routing), ConfigMap and Secret, HorizontalPodAutoscaler, StatefulSet (stable identity and storage for databases, Kafka), DaemonSet (one per node: log agents), Job / CronJob, PersistentVolume, Namespace, resource requests and limits, probes (startup, liveness, readiness).
- **Control loop:** you declare desired state; controllers reconcile actual state toward it.
- When not to use Kubernetes: small teams with simple apps are often better on managed platforms (Vercel, Railway, Fly.io, Cloud Run, ECS Fargate).

### 8. Infrastructure as code

Terraform / OpenTofu, Pulumi (TypeScript!), AWS CDK, SST. Benefits: reproducible environments, review infra changes like code, drift detection. State management and secrets handling are the hard parts.

### 9. Incidents

1. **Detect** (alert or report), declare an incident, assign an incident commander.
2. **Mitigate first** (rollback, flag off, scale, failover), investigate later.
3. **Communicate** (status page, stakeholders, regular updates).
4. **Resolve** and monitor.
5. **Blameless postmortem:** timeline, impact, root causes (plural), what went well, action items with owners. Measure MTTD and MTTR.

## Drills

1. Write SLIs and SLOs for: a public API, a background job system, a chat delivery path, an LLM feature (time to first token, success rate).
2. Compute burn rates: SLO 99.9% over 30 days; in the last hour the error ratio was 2%. Page or not?
3. Write a blameless postmortem for a real bug you shipped in the past.

## POC: Fully Observable 3 Service System

### Architecture

```mermaid
flowchart LR
  K[k6] --> GW[gateway]
  GW --> ORD[orders svc]
  ORD --> PG[(Postgres)]
  ORD -->|outbox -> Redpanda| NOT[notifier svc]
  GW & ORD & NOT -->|OTLP| COL[OTel Collector<br/>tail sampling]
  COL --> PROM[(Prometheus)] & TEMPO[(Tempo or Jaeger)] & LOKI[(Loki)]
  PROM & TEMPO & LOKI --> GRAF[Grafana]
  PROM --> AM[Alertmanager] --> SLACK[Slack/Discord webhook]
```

### Requirements

- Reuse services from week 36 or 38 (or build a small orders flow).
- OTel SDK in all three (auto + manual spans), trace context across HTTP and Redpanda message headers.
- Structured logs (Winston or pino) with `trace_id`, shipped to Loki; click from a trace to its logs in Grafana.
- Metrics: RED per route, Node runtime metrics (event loop lag, heap, GC), Postgres pool usage, consumer lag, business metric (orders placed/min).
- Dashboards: service overview (RED), runtime (USE), SLO dashboard (SLI, error budget remaining, burn rate).
- Alert rules: multi window burn rate for the orders API; consumer lag > 60 s; DLQ non empty.
- Tail sampling: keep 100% of error and slow (> 500 ms) traces, 5% of the rest.
- Deployment drill: run two versions of `orders` (v1, v2 with a deliberate latency bug behind a flag) using Nginx weighted upstreams as a canary (95/5), watch the SLO dashboard catch it, roll back.
- Write an incident report for the drill using the postmortem template.

### Acceptance criteria

- [ ] One trace shows gateway -> orders -> Postgres -> Redpanda -> notifier spans with correct parent/child links.
- [ ] Clicking a slow trace shows the related logs.
- [ ] Burn rate alert fires within 5 minutes of the canary bug at 5% traffic (tune the canary error rate so it does).
- [ ] Dashboards exported as JSON in the repo; docker-compose brings the whole stack up with one command.

### Stretch goals

- Deploy to a local Kubernetes (kind/k3d) with Argo Rollouts doing an automated canary with Prometheus analysis.
- Continuous profiling with Pyroscope; find a hot function.

## Interview questions

1. How would you monitor this system? What are your top 5 metrics and alerts?
2. Metrics vs logs vs traces: when do you use each?
3. What is an SLO and how do you alert on it without alert fatigue?
4. Blue-green vs canary vs feature flags?
5. How do you deploy a schema change with zero downtime?
6. Walk me through how you handled a production incident.

## Common mistakes

- Alerts on CPU instead of user symptoms.
- Logging everything at INFO, nothing useful at ERROR.
- High cardinality metric labels (user ids) exploding Prometheus.
- No trace propagation through queues.
- Deploys coupled to schema changes.

## Rabbit hole

**Core**
- OpenTelemetry docs (JS): https://opentelemetry.io/docs/languages/js/
- Google SRE book, Monitoring Distributed Systems: https://sre.google/sre-book/monitoring-distributed-systems/
- Google SRE workbook, Alerting on SLOs: https://sre.google/workbook/alerting-on-slos/

**Go deeper**
- Brendan Gregg, The USE Method: https://www.brendangregg.com/usemethod.html
- Grafana, The RED Method: https://grafana.com/blog/2018/08/02/the-red-method-how-to-instrument-your-services/
- Prometheus docs: https://prometheus.io/docs/introduction/overview/
- Martin Fowler, Feature Toggles: https://martinfowler.com/articles/feature-toggles.html
- Martin Fowler, Blue Green Deployment: https://martinfowler.com/bliki/BlueGreenDeployment.html
- Kubernetes concepts: https://kubernetes.io/docs/concepts/
- Google, Dapper tracing (paper): https://research.google/pubs/dapper-a-large-scale-distributed-systems-tracing-infrastructure/
- Observability Engineering, Majors, Fong-Jones, Miranda (book)
- Google SRE book, Postmortem Culture: https://sre.google/sre-book/postmortem-culture/
- Pulumi with TypeScript: https://www.pulumi.com/docs/

**Watch**
- Liz Fong-Jones, observability talks (video): https://www.youtube.com/results?search_query=liz+fong-jones+observability

## Done checklist

- [ ] SLO and burn rate drills
- [ ] Own postmortem written
- [ ] Observable 3 service system with canary drill and incident report
- [ ] Journal entry written
