# System Design Mastery: 52 Weeks, LLD to HLD to AI Systems

A complete, week by week program to go from "I can build full stack apps in JS/TS" to "I can design, defend, and build production systems at scale", covering Low Level Design (LLD), High Level Design (HLD), database design, backend infrastructure, and AI system design.

![52 week roadmap](assets/images/roadmap-52-weeks.png)

---

## Who this is for

You already ship projects in JavaScript/TypeScript (Next.js, APIs, a database, maybe a queue). You want to stop guessing and start designing from first principles. Every week here has:

1. **Concepts** explained with TypeScript code, diagrams, and the trade-offs that matter.
2. **A POC project** (proof of concept) sized for one week, with requirements, architecture, database design, API, folder structure, milestones, and acceptance criteria.
3. **Drills and interview questions** so the knowledge becomes recall, not recognition.
4. **A rabbit hole** of curated links (docs, papers, engineering blogs, talks) for when you want to go deeper.
5. **A done checklist** so you know when to move on.

## The plan at a glance

| Phase | Weeks | Focus | Output |
|---|---|---|---|
| 1. Low Level Design | 1 to 26 | TypeScript design, OOP, SOLID, all GoF patterns, refactoring, clean/hexagonal architecture, DDD, API contracts, testing, database modeling, Node runtime, concurrency, DB performance, 20+ machine coding problems | 25 POCs + LLD capstone (mini Jira) |
| 2. High Level Design | 27 to 52 | Estimation, networking, load balancing, caching, storage engines, replication, sharding, consistency, consensus, sagas, queues, microservices, reliability, observability, security, search/geo, 10+ classic case studies, LLM gateways, RAG, agents, ML/recsys systems | 25 POCs + HLD capstone (ReviewRay at scale) |

Full week list with POCs: [00-start-here/02-roadmap-52-weeks.md](00-start-here/02-roadmap-52-weeks.md)

## Folder map

```
system-design-mastery/
  README.md                         <- you are here
  SYSTEM-DESIGN-MASTERY-COMPLETE.md <- every file in this pack, concatenated in order (the jumbo file)
  00-start-here/
    01-how-to-use-this-plan.md      <- weekly rhythm, study method, rules
    02-roadmap-52-weeks.md          <- all 52 weeks, POCs, milestones
    03-dev-environment.md           <- toolchain + docker-compose lab stack
    04-progress-tracker.md          <- checkbox tracker for the whole year
  phase-1-lld/                      <- weeks 01 to 26
  phase-2-hld/                      <- weeks 27 to 52
  reference/
    database-design-handbook.md     <- modeling, normalization, indexing, 15 schema patterns
    lld-interview-playbook.md       <- framework + 30 problems with core classes
    hld-interview-playbook.md       <- framework + component catalog + 40 problems
    ai-system-design-handbook.md    <- LLM, RAG, agents, evals, ML serving, 15 problems
    numbers-and-estimation.md       <- latency, throughput, storage math, formulas
    patterns-cheatsheet.md          <- every pattern in one page with TS skeletons
    tradeoffs-catalog.md            <- the 40 trade-offs you will be asked about
    glossary.md                     <- 200+ terms
  templates/                        <- design doc, ADR, interview answer, weekly review, POC README
  resources/
    master-resource-list.md         <- books, papers, blogs, channels, courses, repos
    papers-reading-order.md         <- 30 papers in the order to read them
  assets/images/                    <- 32 architecture and concept diagrams (PNG)
  assets/diagrams/                  <- PNG renders of all 96 Mermaid diagrams + GALLERY.md
```

## How to read the files

- Diagrams come in two forms: **PNG images** in `assets/images/` (embedded in the weeks) and **Mermaid** code blocks. Mermaid renders natively on GitHub, in Obsidian, in Notion, and in VS Code with the "Markdown Preview Mermaid Support" extension. If your viewer does not render Mermaid, every Mermaid diagram is also pre-rendered as a PNG in `assets/diagrams/` (browse them all in `assets/diagrams/GALLERY.md`). Best experience: push this folder to a private GitHub repo or open it as an Obsidian vault.
- Code is TypeScript unless noted. SQL is PostgreSQL.
- Links marked **(paper)** are research papers, **(video)** are talks or lectures, **(book)** are books worth buying or borrowing.

## Default stack for the POCs

Chosen to match a modern TS builder stack, while still forcing you to learn the underlying primitives.

| Concern | Default | Why |
|---|---|---|
| Language | TypeScript (strict) | Types are design. |
| Runtime | Bun for most POCs, Node 22 LTS for runtime internals weeks | Bun is fast to iterate; Node is what libuv/event loop material describes. |
| HTTP | Hono | Tiny, runs on Bun and Node, no magic. |
| Database | PostgreSQL 16+ in Docker locally, Neon for deploys | One database you will know deeply. |
| ORM / SQL | Drizzle plus raw SQL | You must be able to read and write the SQL Drizzle generates. |
| Cache / locks / queues | Redis (or Valkey), BullMQ | The Swiss army knife of HLD. |
| Event streaming | Redpanda (Kafka API, single binary) | Kafka semantics without the JVM pain. |
| Background jobs (product) | Inngest, compared against BullMQ | You will know when to use which. |
| Object storage | MinIO (S3 API) | Local S3. |
| AI | Vercel AI SDK + OpenRouter, pgvector then Pinecone, Langfuse | Provider-agnostic, observable. |
| Tests | Vitest or bun test, fast-check, Testcontainers | Design for testability. |
| Load tests | k6, autocannon | Numbers beat opinions. |
| Observability | OpenTelemetry, Prometheus, Grafana, Tempo, Loki, Winston or pino | Measure everything. |
| Diagrams | Pen and paper first, then Excalidraw, Mermaid, dbdiagram.io | Think before you type. |

## The 10 rules of this program

1. **Paper first.** Every POC starts with a hand drawn diagram and a one page design doc (template in `templates/`). No code before the design.
2. **Write the trade-off.** Every decision gets one line: "Chose X over Y because Z, cost is W."
3. **Measure, then claim.** Never say "faster" or "scales" without a number from a benchmark you ran.
4. **Break it on purpose.** Kill a container, add latency, drop a network link. A system you have not broken is a system you do not understand.
5. **Explain it out loud.** Every Sunday, explain the week's topic in 5 minutes to a rubber duck, a friend, or a recording.
6. **One rabbit hole per week, max.** Depth is good, drowning is not. Pick one link from the rabbit hole and go all in.
7. **Ship to GitHub.** Every POC is a folder in one learning repo (`sd-lab/week-NN-name`) with a README using the POC template. Capstones get their own repos.
8. **Review on a schedule.** Weeks 13, 26, 39, 52 are partly review. Use the progress tracker.
9. **Interview drill weekly** from week 20 on: one LLD or HLD problem, timed, out loud.
10. **Do not skip the database sections.** Most real systems fail at the data layer.

## Time budget

About **12 to 15 hours per week**: roughly 1.5 hours on weekdays (concepts, drills) plus 4 to 6 hours on the weekend (POC build). If you have a heavy week (exams, placements, events), do the concepts and drills and push the POC; the plan has slack in review weeks.

Start here: [00-start-here/01-how-to-use-this-plan.md](00-start-here/01-how-to-use-this-plan.md)
