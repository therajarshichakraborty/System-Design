# Week 52: HLD Capstone (ReviewRay at Scale), Mock Interviews, and What Next

> Phase 2: High Level Design | Capstone | 15 to 20 hours

## Why this week matters

The capstone ties backend HLD and AI system design together on a product you already own: an AI pull request reviewer (ReviewRay). You will write a full design doc for scaling it to 100,000 installations, implement the critical paths, and defend it in mock interviews. Together with the LLD capstone, this is your portfolio proof of system design mastery.

## Part 1: Capstone, ReviewRay at Scale

### Product recap

A GitHub App that reviews pull requests with AI: on PR opened or updated, it reads the diff and relevant repository context, generates review comments (bugs, security, performance, style), posts them on the PR, and learns from developer feedback (resolved, thumbs down, dismissed).

### Requirements

Functional:
1. Install on orgs/repos (GitHub App), configure per repo rules (paths to ignore, severity threshold, custom guidelines file).
2. Review on `pull_request` opened/synchronize events; incremental review of new commits only.
3. Repository aware context: retrieve related code (callers, definitions, tests), project conventions, previous review feedback.
4. Post inline comments + a summary; re-review on request (`/reviewray review` comment command).
5. Feedback loop: track reactions/resolutions per comment; suppress comment types a team consistently rejects.
6. Dashboard: reviews, accepted rate, cost, latency per repo; billing per org (seats or usage).

Non functional:
- Scale target: 100k installations, 2M repos, peak 50 PR events/s (bursty: Monday mornings, CI rebases trigger floods).
- Latency: first review comments within 2 minutes of the event p95 (small PRs within 30 s).
- Reliability: never miss an event (GitHub retries webhooks only briefly; you must ack fast and persist); never post duplicate reviews.
- Cost: LLM cost per review bounded per plan; overall gross margin target.
- Security: customer code is sensitive. Least privilege tokens, tenant isolation, no training on customer code, data retention controls, audit logs, region choice for enterprise.
- Respect GitHub API rate limits per installation.

### Estimates (fill in and adjust with your own numbers)

```
PR events:          100k installs x 30 PR events/day avg = 3M/day -> ~35/s avg, 50-200/s peaks
Reviews:            after dedupe/coalescing of rapid pushes, ~1.5M reviews/day
Diff size:          median 300 lines, p99 10k lines -> chunked review for large PRs
LLM tokens:         input ~20k (diff + context + instructions), output ~1.5k per review
                    -> 30B input + 2.25B output tokens/day: cost is THE design driver
Cost levers:        prompt caching of stable repo context, small model triage first, skip trivial files,
                    incremental review, per plan budgets
Index:              2M repos x avg 5k chunks = 10B chunks (!) -> only index active repos, lazy indexing,
                    per repo indexes, aggressive tiering; or retrieve via code navigation (symbols) instead of full embedding
GitHub API:         ~5k requests/hour per installation (check current limits) -> per installation token buckets
```

### Reference architecture

```mermaid
flowchart TB
  GH[GitHub webhooks] --> EDGE[Webhook ingress<br/>verify HMAC, dedupe delivery id,<br/>persist, ack < 1 s]
  EDGE --> LOG[(Event log: Redpanda<br/>keyed by repo)]
  LOG --> COAL[Coalescer<br/>debounce rapid pushes per PR 30 s]
  COAL --> ORCH[Review orchestrator<br/>durable workflows: Inngest/Temporal]
  ORCH --> TRIAGE[Triage: small model<br/>skip / light / full review]
  ORCH --> CTX[Context service<br/>code graph + RAG per repo]
  CTX --> IDX[(Per repo index:<br/>pgvector / Pinecone namespaces,<br/>symbol graph)]
  ORCH --> GWY[LLM gateway<br/>routing, budgets, caching,<br/>fallbacks, usage ledger]
  ORCH --> POST[GitHub writer<br/>per installation rate limiter,<br/>idempotent comment posting]
  POST --> GHAPI[GitHub API]
  GHAPI -.reactions, resolutions.-> FB[Feedback collector] --> FDB[(Feedback store)]
  FDB --> CTX
  ORCH --> DB[(Postgres: tenants, repos,<br/>reviews, comments, billing)]
  INDEXER[Indexer workers<br/>on push to default branch] --> IDX
  LOG --> INDEXER
  DASH[Next.js dashboard] --> DB
  OBS[OTel + Langfuse + SLO alerts] -.-> ORCH & GWY & POST
```

### Data model (core)

```sql
CREATE TABLE installations (
  id                bigint PRIMARY KEY,            -- GitHub installation id
  account_login     text NOT NULL,
  plan              text NOT NULL,
  region            text NOT NULL DEFAULT 'default',
  monthly_budget_minor bigint NOT NULL,
  suspended_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE repositories (
  id                bigint PRIMARY KEY,            -- GitHub repo id
  installation_id   bigint NOT NULL REFERENCES installations(id),
  full_name         text NOT NULL,
  default_branch    text NOT NULL,
  config            jsonb NOT NULL DEFAULT '{}',   -- parsed .reviewray.yml
  index_status      text NOT NULL DEFAULT 'none' CHECK (index_status IN ('none','indexing','ready','stale')),
  indexed_sha       text,
  last_activity_at  timestamptz
);
CREATE INDEX ON repositories (installation_id);

CREATE TABLE webhook_events (
  delivery_id     text PRIMARY KEY,               -- X-GitHub-Delivery, dedupe
  event           text NOT NULL,
  installation_id bigint,
  payload         jsonb NOT NULL,
  received_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id              uuid PRIMARY KEY,
  repo_id         bigint NOT NULL REFERENCES repositories(id),
  pr_number       int NOT NULL,
  head_sha        text NOT NULL,
  base_sha        text NOT NULL,
  mode            text NOT NULL CHECK (mode IN ('skip','light','full','incremental')),
  status          text NOT NULL CHECK (status IN ('queued','running','posted','failed','cancelled','budget_exceeded')),
  tokens_in       int NOT NULL DEFAULT 0,
  tokens_out      int NOT NULL DEFAULT 0,
  cost_micro      bigint NOT NULL DEFAULT 0,
  started_at      timestamptz,
  posted_at       timestamptz,
  UNIQUE (repo_id, pr_number, head_sha)            -- one review per commit: idempotency
);

CREATE TABLE review_comments (
  id              uuid PRIMARY KEY,
  review_id       uuid NOT NULL REFERENCES reviews(id),
  github_comment_id bigint UNIQUE,
  path            text NOT NULL,
  line            int,
  category        text NOT NULL,                   -- 'bug','security','perf','style','test'
  severity        smallint NOT NULL,
  body            text NOT NULL,
  fingerprint     text NOT NULL,                   -- hash(path, category, normalized issue) to avoid reposting
  feedback        text CHECK (feedback IN ('accepted','resolved','dismissed','thumbs_down')),
  UNIQUE (review_id, fingerprint)
);
CREATE INDEX ON review_comments (category, feedback);
```

### Deep dives to write in the design doc (each with options, choice, and cost)

1. **Webhook ingestion that never loses events:** ack fast, persist, dedupe by delivery id, replay tool, reconcile with GitHub's "redeliver" API and periodic sweeps for missed PR updates.
2. **Coalescing and ordering:** debounce pushes per PR; cancel in-flight reviews for outdated head SHAs; per repo partitioning to keep ordering without global locks.
3. **Context retrieval at 2M repos:** lazy indexing only for active repos, per repo namespaces, symbol graph (tree-sitter) + embeddings hybrid, incremental re-index on default branch pushes, eviction of inactive repo indexes to cold storage.
4. **LLM cost control:** triage model, skip generated/vendored/lock files, prompt caching with stable prefixes (instructions + repo conventions), incremental diffs, per plan budgets, batch API for non urgent re-reviews, model routing by file risk.
5. **Quality and evals:** golden PR dataset with known bugs (seeded bugs in real repos), precision of comments (avoid noise), LLM-as-judge with calibration, online accept rate per category, auto suppress categories with low acceptance per repo.
6. **GitHub rate limits:** per installation token buckets, batch review comments into one review API call, backoff on secondary rate limits, prioritize interactive commands.
7. **Security and privacy:** installation tokens scoped and short lived, code never logged, encryption at rest, data retention TTL for diffs and contexts, tenant isolation in indexes (namespace per installation), prompt injection via PR descriptions/code comments (treat repo content as untrusted, never let it trigger privileged actions, no outbound links in comments except allowlisted).
8. **Multi region and enterprise:** region pinned installations, separate data planes, BYO LLM key option.
9. **Observability and SLOs:** SLI "review posted within 2 minutes for PRs under 1k lines"; burn rate alerts; per stage latency; cost per review dashboards.
10. **Failure modes table:** GitHub outage, LLM provider outage (fallback chain, degrade to light review), index lag, queue backlog on Monday spikes (autoscale workers on lag, shed light reviews first).

### Implementation scope (pick the critical paths, do them well)

1. Webhook ingress + event log + dedupe + replay (from weeks 36, 37, 41).
2. Coalescer + durable review workflow with cancellation on new SHAs (week 50 patterns).
3. Triage + full review via your LLM gateway (week 48) with budgets.
4. Per repo context retrieval using your RAG (week 49) + a tree-sitter symbol lookup for definitions/callers.
5. Idempotent comment posting with fingerprints and per installation rate limiting (week 39).
6. Eval harness: 30 PRs with seeded bugs; metrics: bug recall, comment precision, cost per review, p95 latency.
7. Dashboard (Next.js) with reviews, acceptance rate, and cost per repo.
8. Load test: replay 10k synthetic PR events in 10 minutes against mocked GitHub and a mock LLM; show backlog drain, no duplicates, SLO dashboard.

### Acceptance criteria

- [ ] Design doc complete using `templates/design-doc-template.md`, with at least 6 ADRs.
- [ ] Duplicate webhook deliveries and rapid pushes never produce duplicate reviews (test).
- [ ] Killing workers mid review resumes without double posting.
- [ ] Budget exhaustion produces a graceful "budget reached" status, not failures.
- [ ] Eval report with bug recall and comment precision across 2 configurations (cost vs quality trade-off).
- [ ] Load test report: max sustained events/s, backlog drain time, p95 time to comment with the mock LLM.
- [ ] 15 minute recorded architecture walkthrough.

## Part 2: Mock Interview Gauntlet

Do at least 6 full mocks this week and next (with peers if possible; record the rest). Use the templates and score with the rubrics.

| # | Type | Prompt | Time |
|---|---|---|---|
| 1 | LLD | Design a rate limiter library + a parking lot extension under time pressure | 75 min |
| 2 | HLD | Design Instagram (feed, media, stories) | 45 min |
| 3 | HLD | Design a distributed job scheduler (cron at scale) | 45 min |
| 4 | HLD | Design Google Docs collaborative editing | 45 min |
| 5 | AI | Design a customer support AI agent for an e-commerce company | 45 min |
| 6 | AI/ML | Design a RAG platform for 10k enterprise tenants | 45 min |
| 7 | HLD | Design a stock exchange order matching engine (bonus, hard) | 60 min |
| 8 | Behavioural + design | Walk through your LLD and HLD capstones and their trade-offs | 30 min |

After each: write the 3 biggest gaps and add them to your journal; redo the weakest topic's drills.

## Part 3: Portfolio and Next Steps

Portfolio checklist:
- [ ] `sd-lab` repo README listing all 50+ POCs with a one line learning and a key number each.
- [ ] LLD capstone repo (trackr) with README, design doc, ADRs, video.
- [ ] HLD capstone design doc published (blog post or GitHub Pages) + implementation repo.
- [ ] 3 to 5 blog posts from your journal (for example "Zero double bookings under 1,000 concurrent buyers", "What I learned building an LSM tree in TypeScript", "Building an LLM gateway with token aware rate limits").
- [ ] Resume bullets rewritten with numbers from your POCs.

Keep growing after week 52:
- Read one engineering blog post per week and write a 5 line summary.
- Read the remaining papers in `resources/papers-reading-order.md`.
- Contribute to an open source infra project you used (Hono, Drizzle, BullMQ, pgvector clients, OTel JS).
- Re-do 2 POCs in a different language (Go is the natural next step for infra work).
- MIT 6.5840 labs for deep distributed systems practice.

## Final self assessment

Rate 1 to 5 and compare with your week 26 and week 39 ratings in the tracker:

| Area | Rating |
|---|---|
| Requirements and estimation | |
| Networking, LB, gateways | |
| Caching | |
| Storage engines and DB selection | |
| Replication and partitioning | |
| Consistency, consensus, transactions | |
| Messaging and streaming | |
| Architecture styles, CQRS, event sourcing | |
| Reliability, observability, security | |
| Classic case studies (10+) | |
| LLM systems, RAG, agents | |
| ML systems and recommendations | |
| Communicating designs under time pressure | |

## Rabbit hole

**Core**
- GitHub Apps docs (webhooks, installation tokens, rate limits): https://docs.github.com/en/apps
- GitHub REST API rate limits: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- tree-sitter: https://tree-sitter.github.io/tree-sitter/

**Go deeper**
- Google, Modern Code Review: A Case Study at Google (paper): https://research.google/pubs/modern-code-review-a-case-study-at-google/
- Sourcegraph, how code search and code intelligence work (blog): https://sourcegraph.com/blog
- Hello Interview problem breakdowns (for mock prompts): https://www.hellointerview.com/learn/system-design/problem-breakdowns/overview
- System Design Interview Vol 2, Alex Xu (book): stock exchange, distributed email, S3-like storage, and more.

## Done checklist

- [ ] Capstone design doc + ADRs
- [ ] Critical paths implemented with tests, evals, and load test
- [ ] 6+ mock interviews logged in the tracker
- [ ] Portfolio checklist complete
- [ ] Q4 self assessment
- [ ] Final journal entry: what changed in how you think about systems
