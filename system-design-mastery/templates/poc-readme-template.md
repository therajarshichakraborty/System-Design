# Week NN POC: <name>

> One sentence: what this POC proves.

## Concepts exercised

- 
- 

## Design

### Requirements
- Functional:
- Non functional:

### Architecture

Embed your exported diagram here, for example: `![architecture](docs/architecture.png)`

### Data model

Embed your ER diagram here, for example: `![erd](docs/erd.png)`

```sql
-- key tables and indexes
```

### Key decisions

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| | | | |

## Run it

```bash
docker compose up -d
bun install
bun run db:migrate
bun run dev
bun test
k6 run bench/load.js
```

## Results

| Scenario | p50 | p95 | p99 | Throughput | Errors |
|---|---|---|---|---|---|
| | | | | | |

Machine: CPU __, cores __, RAM __, OS __

## Breaking it

| Experiment | What happened | What I learned |
|---|---|---|
| Killed X during load | | |

## Acceptance criteria

- [ ] 
- [ ] 

## What I would do next

- 
