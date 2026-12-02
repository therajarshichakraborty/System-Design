# Week 17: Node.js Runtime Internals (Event Loop, Streams, Workers)

> Phase 1: Low Level Design | Block D: Runtime and Concurrency | 12 to 15 hours

## Why this week matters

You cannot reason about throughput, latency, or concurrency in a JS backend without understanding the event loop. Why does one slow JSON.parse freeze every request? Why does a 2 GB file crash your server? Why does `Promise.all` over 10,000 items exhaust connections? This week answers those from first principles. Use Node 22 LTS for this week (Bun has a different internal design, compare at the end).

## Learning outcomes

- Explain the Node architecture: V8, libuv, the event loop phases, the thread pool, and microtask queues.
- Predict the output order of mixed `setTimeout`, `setImmediate`, `process.nextTick`, and promises.
- Detect and fix event loop blocking; measure event loop lag.
- Use streams with backpressure and async iteration for constant memory processing.
- Offload CPU work with worker threads; scale across cores with cluster or multiple processes.

## Concepts

### 1. Architecture

```mermaid
flowchart TB
  JS[Your JS code] --> V8[V8: parse, JIT compile, execute, GC]
  JS --> B[Node bindings: fs, net, crypto, zlib, dns]
  B --> UV[libuv]
  UV --> EP[OS async I/O: epoll / kqueue / IOCP<br/>network sockets]
  UV --> TP[Thread pool, default 4 threads<br/>fs, dns.lookup, crypto.pbkdf2, zlib]
```

Key fact: **your JavaScript runs on one thread**. Network I/O is truly asynchronous through the OS. File system operations, DNS lookups via `dns.lookup`, and some crypto/zlib use the libuv **thread pool** (size `UV_THREADPOOL_SIZE`, default 4, max 1024).

### 2. Event loop phases

![Node event loop](../assets/images/node-event-loop.png)

| Phase | Runs |
|---|---|
| timers | Expired `setTimeout` / `setInterval` callbacks |
| pending callbacks | Some deferred system callbacks (for example TCP errors) |
| idle, prepare | Internal |
| poll | Retrieve new I/O events, run I/O callbacks; block here waiting for I/O if nothing else is scheduled |
| check | `setImmediate` callbacks |
| close callbacks | `socket.on('close')` and similar |

Between each callback (in modern Node), the **microtask queues** drain fully: first `process.nextTick` queue, then the Promise microtask queue.

```ts
setTimeout(() => console.log('timeout'), 0);
setImmediate(() => console.log('immediate'));
Promise.resolve().then(() => console.log('promise'));
process.nextTick(() => console.log('nextTick'));
console.log('sync');
// sync, nextTick, promise, then timeout/immediate (order of these two
// is non deterministic from the main module; inside an I/O callback, immediate always first)
```

Danger: recursive `process.nextTick` or promise chains can **starve** the event loop, since microtasks run before moving to the next phase.

### 3. Blocking the loop

Anything synchronous and slow blocks **every** concurrent request:
- `JSON.parse`/`JSON.stringify` of large payloads (10 MB+).
- Sync crypto (`pbkdf2Sync`, `bcrypt` sync variants).
- Regex with catastrophic backtracking (ReDoS).
- Sorting or transforming huge arrays.
- `fs.readFileSync` in request paths.

Measure lag:

```ts
import { monitorEventLoopDelay } from 'node:perf_hooks';
const h = monitorEventLoopDelay({ resolution: 20 });
h.enable();
setInterval(() => {
  console.log({ p50: h.percentile(50) / 1e6, p99: h.percentile(99) / 1e6, max: h.max / 1e6 }); // ms
  h.reset();
}, 5000);
```

Healthy servers have p99 lag under about 10 to 50 ms. Expose it as a metric (week 40) and use it for load shedding (week 39).

Fixes: chunk work with `setImmediate` yields, move CPU work to worker threads, stream instead of buffering, use async crypto APIs, cap payload sizes.

### 4. Concurrency vs parallelism in Node

- **Concurrency:** many operations in progress, interleaved on one thread (I/O bound work). Node is excellent at this: 10k concurrent sockets is routine.
- **Parallelism:** many operations executing at the same instant on multiple cores (CPU bound). Needs worker threads, child processes, or multiple instances.

### 5. Bounding concurrency

```ts
// Unbounded: opens 10,000 DB queries at once, exhausts the pool, times out
await Promise.all(ids.map(id => fetchUser(id)));

// Bounded: at most 16 in flight
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return results;
}
```

(`p-limit` and `p-map` are the standard libraries.)

### 6. Streams and backpressure

Streams process data in chunks so memory stays constant regardless of input size. **Backpressure** is the mechanism that slows the producer when the consumer is slower.

```mermaid
flowchart LR
  R[Readable: file 2 GB] -->|chunks 64 KB| T[Transform: parse CSV rows]
  T -->|objects| B[Transform: batch 1000 rows]
  B --> W[Writable: COPY into Postgres]
  W -. "write() returns false -> pause upstream" .-> R
```

```ts
import { pipeline } from 'node:stream/promises';
import { createReadStream } from 'node:fs';
import { parse } from 'csv-parse';

await pipeline(
  createReadStream('big.csv'),
  parse({ columns: true }),
  async function* batch(source) {
    let buf: Row[] = [];
    for await (const row of source) {
      buf.push(row);
      if (buf.length === 1000) { yield buf; buf = []; }
    }
    if (buf.length) yield buf;
  },
  async function* write(batches) {
    for await (const b of batches) { await insertBatch(b); yield; } // awaiting = natural backpressure
  },
);
```

Rules: use `pipeline` (handles errors and cleanup), never `.pipe()` without error handling; respect `write()` return value and the `drain` event if writing manually; prefer async iteration for readability.

`highWaterMark` controls buffer size (default 64 KB for byte streams in recent Node versions, 16 objects for object mode).

### 7. Worker threads

```ts
// main.ts
import { Worker } from 'node:worker_threads';
function runHash(input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./hash-worker.js', import.meta.url), { workerData: input });
    w.once('message', resolve); w.once('error', reject);
  });
}
```

Creating a worker per task is expensive (tens of ms, its own V8 isolate). Use a **pool** (Piscina) sized to CPU cores. Transfer large buffers with `transferList` or share with `SharedArrayBuffer` + `Atomics`.

### 8. Using all cores

| Option | How | Notes |
|---|---|---|
| `node:cluster` | Primary forks N workers sharing a port | Simple, same machine |
| Multiple containers/processes behind a load balancer | Kubernetes replicas, PM2 | Standard in production |
| Worker threads | For CPU heavy tasks inside a process | Shared memory possible |

Stateless services (week 29) make multi process scaling trivial.

### 9. Memory and GC basics

- V8 heap: new space (young generation, scavenged often) and old space (mark-sweep-compact). Long GC pauses add latency spikes.
- Common leaks: unbounded caches (use LRU with max size), listeners never removed, closures retaining large objects, global arrays of requests.
- Tools: `--inspect` + Chrome DevTools heap snapshots, `process.memoryUsage()`, `--max-old-space-size`, clinic.js (doctor, flame, bubbleprof).

### 10. Bun vs Node (short)

Bun uses JavaScriptCore instead of V8 and its own event loop and I/O layer written in Zig, not libuv. The programming model (single JS thread, async I/O, microtasks) is the same, but timing details and performance characteristics differ. Benchmark both for your workload instead of trusting marketing.

## Drills

1. Predict output order for 10 snippets mixing timers, immediates, nextTick, promises, and I/O callbacks. Verify by running.
2. Write a ReDoS regex, prove it blocks the server with a load test, fix it.
3. Explain why `UV_THREADPOOL_SIZE` matters for a server doing lots of `fs` and `bcrypt` work.

## POC: `stream-etl`

### Problem

Import a 2 GB CSV (generate it: 20 million rows of fake orders) into Postgres with constant memory, maximal throughput, and a responsive health endpoint during the import.

### Requirements

Functional:
- CLI: `etl import orders.csv --batch 5000 --concurrency 4`.
- Parse, validate (zod per row, collect bad rows into `rejects.csv` with reasons), transform (normalize currency, compute totals), load.
- Load strategies to compare: (a) single row INSERT, (b) multi row INSERT batches, (c) `COPY FROM STDIN` via `pg-copy-streams`.
- Progress reporting (rows/s, ETA) without slowing the pipeline.
- A concurrent HTTP server on the same process serving `/health` and `/metrics` (event loop lag p99).

Non functional:
- RSS memory stays under 200 MB for the whole run.
- Health endpoint p99 under 50 ms during import (if CPU heavy validation blocks it, move validation to a Piscina worker pool).
- Resumable: if killed, restart continues from the last committed batch (store checkpoint offset in a table).

### Database design

```sql
CREATE UNLOGGED TABLE orders_staging (LIKE orders INCLUDING DEFAULTS); -- fast load, then INSERT ... SELECT

CREATE TABLE etl_checkpoints (
  job_id        text PRIMARY KEY,
  file_sha256   text NOT NULL,
  rows_done     bigint NOT NULL,
  bytes_offset  bigint NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
```

Discuss: why load into an UNLOGGED staging table without indexes, then move rows into the real table and build indexes after? (Indexes and WAL dominate load cost.)

### Milestones

1. Data generator script (itself a stream, so it does not buffer 2 GB).
2. Naive version (readFile + JSON) to watch it crash or bloat; record memory.
3. Streaming pipeline with batching and backpressure; compare the three load strategies.
4. Worker pool for validation; measure event loop lag before and after.
5. Checkpointing and resume.

### Acceptance criteria

- [ ] Table in README: rows/s and peak RSS for each load strategy.
- [ ] Event loop lag p99 during import under 50 ms.
- [ ] `kill -9` mid run then restart: no duplicates, no gaps (verify with counts and a unique key).
- [ ] Rejected rows file contains row number and reason.

### Stretch goals

- Run the same pipeline on Bun and compare.
- Parallelize by splitting the file into byte ranges aligned to newlines.

## Interview questions

1. Node is single threaded. How does it handle 10,000 concurrent connections?
2. What runs in the libuv thread pool? When would you increase its size?
3. Explain backpressure. What happens without it?
4. How do you find out if your event loop is blocked in production?
5. Worker threads vs cluster vs more containers: when to use each?
6. Order of `process.nextTick` vs `Promise.then` vs `setImmediate`?

## Common mistakes

- Unbounded `Promise.all`.
- `.pipe()` chains without error handling (leaked file descriptors).
- CPU heavy work in request handlers.
- Assuming async means parallel.

## Rabbit hole

**Core**
- Node.js docs, The Node.js Event Loop: https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick
- Node.js docs, Backpressuring in Streams: https://nodejs.org/en/learn/modules/backpressuring-in-streams
- Node.js docs, Don't Block the Event Loop: https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop

**Go deeper**
- libuv design overview: https://docs.libuv.org/en/v1.x/design.html
- Node streams API: https://nodejs.org/api/stream.html
- Worker threads API: https://nodejs.org/api/worker_threads.html
- Piscina (worker pool): https://github.com/piscinajs/piscina
- Node.js best practices (huge, curated): https://github.com/goldbergyoni/nodebestpractices
- pg-copy-streams: https://github.com/brianc/node-pg-copy-streams
- Postgres docs, Populating a Database (bulk load tips): https://www.postgresql.org/docs/current/populate.html

**Watch**
- Philip Roberts, What the heck is the event loop anyway? (video): https://www.youtube.com/watch?v=8aGhZQkoFbQ
- Jake Archibald, In The Loop (video): https://www.youtube.com/watch?v=cCOL7MC4Pl0
- Bert Belder, Everything You Need to Know About Node.js Event Loop (video): https://www.youtube.com/watch?v=PNa9OMajw9w

## Done checklist

- [ ] 10 ordering snippets predicted and verified
- [ ] ReDoS demonstrated and fixed
- [ ] `stream-etl` with three load strategies, worker pool, resume
- [ ] Journal entry written
