# Dev Environment and Lab Stack

Set this up once in week 1. You will reuse it all year.

## 1. Tools to install

| Tool | Version | Used for |
|---|---|---|
| Node.js | 22 LTS or newer | Runtime internals weeks, tooling |
| Bun | latest | Default POC runtime and test runner |
| pnpm | latest | Package manager for Node based POCs |
| Docker + Docker Compose | latest | Every infra dependency |
| PostgreSQL client (`psql`) | 16+ | Talking to the database directly |
| `redis-cli` | 7+ | Inspecting Redis |
| k6 | latest | Load testing (JS scripts) |
| autocannon | latest (`npm i -g autocannon`) | Quick HTTP benchmarks |
| Excalidraw | web | Architecture diagrams |
| dbdiagram.io or DrawSQL | web | ER diagrams |
| Obsidian or VS Code | latest | Reading this pack with Mermaid rendering |
| ffmpeg | latest | Week 46 video POC |
| An LLM API key | OpenRouter | Weeks 48 to 52 |

## 2. Strict TypeScript baseline

Every POC starts from this `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "useUnknownInCatchVariables": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src", "test"]
}
```

Why these flags matter for design:

- `noUncheckedIndexedAccess`: `arr[0]` is `T | undefined`. Forces you to handle missing data, which is exactly what distributed systems are full of.
- `exactOptionalPropertyTypes`: `{ a?: string }` no longer accepts `{ a: undefined }`. Makes "absent" vs "explicitly empty" a real distinction, which matters for PATCH APIs.
- `noImplicitOverride`: inheritance becomes explicit, which reduces fragile base class bugs.

## 3. Standard POC skeleton

```
week-NN-name/
  README.md               <- from templates/poc-readme-template.md
  package.json
  tsconfig.json
  docker-compose.yml      <- only if this week needs extra services
  drizzle.config.ts       <- if a database is used
  src/
    domain/               <- pure TS, no imports from infra
    application/          <- use cases
    infra/                <- db, http, queues, external APIs
    main.ts               <- composition root (wires everything)
  test/
  bench/                  <- k6 or autocannon scripts
  docs/
    design.md             <- the one page design doc
    erd.png               <- exported ER diagram
    architecture.png      <- exported architecture diagram
```

## 4. Shared lab stack (docker-compose)

Put this in `sd-lab/docker/docker-compose.yml`. Start only what you need: `docker compose up -d postgres redis`.

```yaml
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: lab
      POSTGRES_PASSWORD: lab
      POSTGRES_DB: lab
    ports: ["5432:5432"]
    command: ["postgres", "-c", "shared_preload_libraries=pg_stat_statements", "-c", "log_min_duration_statement=200"]
    volumes: ["pgdata:/var/lib/postgresql/data"]

  pgvector:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_USER: lab
      POSTGRES_PASSWORD: lab
      POSTGRES_DB: vectors
    ports: ["5433:5432"]

  redis:
    image: redis:7
    ports: ["6379:6379"]

  redpanda:
    image: redpandadata/redpanda:latest
    command:
      - redpanda start --overprovisioned --smp 1 --memory 1G --reserve-memory 0M
      - --node-id 0 --check=false
      - --kafka-addr PLAINTEXT://0.0.0.0:9092
      - --advertise-kafka-addr PLAINTEXT://localhost:9092
    ports: ["9092:9092"]

  redpanda-console:
    image: redpandadata/console:latest
    environment:
      KAFKA_BROKERS: redpanda:9092
    ports: ["8080:8080"]
    depends_on: [redpanda]

  minio:
    image: minio/minio:latest
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: lab
      MINIO_ROOT_PASSWORD: labpassword
    ports: ["9000:9000", "9001:9001"]

  prometheus:
    image: prom/prometheus:latest
    volumes: ["./prometheus.yml:/etc/prometheus/prometheus.yml"]
    ports: ["9090:9090"]

  grafana:
    image: grafana/grafana:latest
    ports: ["3001:3000"]

  jaeger:
    image: jaegertracing/all-in-one:latest
    ports: ["16686:16686", "4318:4318"]

volumes:
  pgdata:
```

Note: image tags move. If something fails to start, check the image's docs and pin a version.

## 5. Benchmarking hygiene

Numbers are only useful if they are comparable.

- Close other heavy apps. Plug in your laptop.
- Warm up for 10 to 30 seconds before measuring.
- Report **p50, p95, p99** latency and **throughput**, never just averages.
- Run each benchmark 3 times and report the median run.
- Write the machine specs in the POC README (CPU, cores, RAM, OS).
- Change one variable at a time.

A minimal k6 script you will reuse:

```js
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-arrival-rate',
      startRate: 50, timeUnit: '1s',
      preAllocatedVUs: 200, maxVUs: 2000,
      stages: [
        { target: 200, duration: '30s' },
        { target: 1000, duration: '1m' },
        { target: 2000, duration: '1m' },
      ],
    },
  },
  thresholds: { http_req_duration: ['p(95)<200', 'p(99)<500'], http_req_failed: ['rate<0.01'] },
};

export default function () {
  const res = http.get(`${__ENV.BASE_URL}/health`);
  check(res, { 'status 200': (r) => r.status === 200 });
}
```

## 6. Logging baseline

Use structured JSON logs from day one (Winston or pino). Every log line in an HTTP handler should carry `requestId`, `route`, `userId` (if any), `tenantId` (if any), and `durationMs`. In week 40 you will connect these to traces.

## 7. Diagram tooling conventions

- Boxes: services. Cylinders: data stores. Parallelograms or amber boxes: queues and streams.
- Solid arrows: synchronous calls. Dashed arrows: asynchronous messages.
- Label every arrow with what flows over it (protocol, payload, or event name).
- Number arrows when order matters (1, 2, 3...).
