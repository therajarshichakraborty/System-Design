# How to Use This Plan

## 1. The weekly rhythm

Every week file follows the same structure. Here is how to spend a typical 12 to 15 hour week.

| Day | Time | What to do |
|---|---|---|
| Monday | 1.5 h | Read "Why this week matters" and "Concepts" sections 1 and 2. Type out the code samples by hand (do not copy paste). |
| Tuesday | 1.5 h | Concepts sections 3 onward. Draw every diagram on paper from memory after reading it. |
| Wednesday | 1.5 h | Drills. Answer the interview questions in your design journal, out loud, then check against the concepts. |
| Thursday | 1.5 h | POC: write the one page design doc (template: `templates/design-doc-template.md`), draw the architecture and the ER diagram on paper. |
| Friday | 1 h | POC: scaffold the project, write the database schema and migrations, write the first failing tests. |
| Saturday | 3 to 4 h | POC: build milestones 1 to 3. |
| Sunday | 2 to 3 h | POC: finish, measure, break it on purpose, write the README. Then the weekly review (template: `templates/weekly-review-template.md`) and pick next week's rabbit hole. |

## 2. Your design journal

Keep one Markdown file or notebook called `journal.md`. For every week, write:

- **3 things I can now explain** (in your own words, no copy paste)
- **1 trade-off I understand better** (format: "X vs Y: choose X when..., choose Y when...")
- **1 number I measured** (latency, throughput, memory, rows, hit ratio)
- **1 thing that broke** and why
- **1 question I still have** (feeds the rabbit hole)

After 52 weeks this journal is the most valuable artifact you own. It is also excellent interview material ("tell me about a time you debugged...").

## 3. How to read the rabbit holes

Each week ends with a rabbit hole section split into:

- **Core (do these)**: the 2 to 4 links that matter most. Treat them as required reading.
- **Go deeper**: articles, docs, engineering blogs. Pick one.
- **Papers**: the original research. Read the abstract, introduction, and diagrams first. Come back to the full paper during review weeks.
- **Watch**: talks and lectures, good for commutes or tired evenings.

Rule: one deep dive per week. If a link opens five more tabs, write them in your journal under "later" and close them.

## 4. How to do the POCs

Each POC is designed to be finishable in one weekend if you scope correctly. The milestones are ordered by importance: milestone 1 alone should already teach the core concept.

1. Create the folder in your learning repo: `sd-lab/week-NN-short-name/`.
2. Copy `templates/poc-readme-template.md` into it as `README.md`.
3. Fill in the design section before writing code.
4. Build milestone by milestone. Commit after each milestone.
5. Run the acceptance criteria. If something fails, write down why in the README.
6. Stretch goals are optional. Do them during review weeks or if you are ahead.

Suggested repo layout:

```
sd-lab/
  README.md                       <- index of all weeks with links + one line learnings
  docker/                         <- shared docker-compose lab stack (see 03-dev-environment.md)
  week-01-ts-result-kit/
  week-02-library-domain/
  ...
  week-52-capstone-notes/         <- capstone lives in its own repo, this folder links to it
```

This is a plain folder-per-week repo, not a workspace monorepo. Each week has its own `package.json` so nothing is coupled.

## 5. How to practice interviews inside this plan

- **Weeks 1 to 19:** at the end of each week, answer the "Interview questions" section out loud, timed at 3 minutes per question.
- **Weeks 20 to 26:** one full LLD problem per week in 60 to 90 minutes (requirements, class diagram, code, extensibility), using `templates/lld-answer-template.md`.
- **Weeks 27 to 42:** one "mini HLD" per week in 30 minutes on the week's topic.
- **Weeks 43 to 52:** one full HLD mock per week in 45 to 60 minutes using `templates/hld-answer-template.md`. Record yourself. Find a peer for at least 6 mocks.

## 6. Spaced repetition

Make flashcards (Anki or plain Markdown) for:

- Every pattern: intent, structure, when to use, when not to.
- Every number in `reference/numbers-and-estimation.md`.
- Every trade-off in `reference/tradeoffs-catalog.md`.

Ten minutes a day is enough. Cards you get wrong twice become journal entries.

## 7. Review weeks and buffers

The plan intentionally overlaps review into some weeks:

- **Week 11** reviews all patterns through refactoring.
- **Week 26** (LLD capstone) reviews all of Phase 1.
- **Week 42** finishes the building blocks before case studies start.
- **Week 52** (HLD capstone) reviews everything.

If you fall behind by more than 2 weeks, do not try to catch up by skipping POCs. Instead, cut stretch goals and the second POC milestone for a few weeks.

## 8. What "mastery" means here

By the end you should be able to:

- Take any LLD prompt (parking lot, Splitwise, BookMyShow, rate limiter, cache) and produce a clean, extensible, tested TS implementation in 60 to 90 minutes, explaining each pattern you used and why.
- Take any HLD prompt (URL shortener, chat, feed, video, ride hailing, payments, RAG platform, LLM gateway) and drive a 45 minute discussion: requirements, estimates, API, data model, architecture, deep dives, bottlenecks, trade-offs.
- Design a relational schema for any domain at the level of constraints, indexes, and access patterns, and explain how it evolves at 10x and 100x scale.
- Explain the internals behind the tools you use: Postgres MVCC and indexes, Redis data structures, Kafka partitions, Node event loop, vector indexes, LLM serving.
- Point to 50+ POCs and 2 capstones on GitHub that prove all of the above.

## 9. Style rules for your own docs

- Diagrams before prose.
- Short sentences. One idea per bullet.
- Every claim with a number or a link.
- Name the trade-off. Name the failure mode.
