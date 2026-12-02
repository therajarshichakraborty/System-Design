# Week 25: Engines (In-Memory KV Store, Pub/Sub Broker, Job Scheduler)

> Phase 1: Low Level Design | Block E: Machine Coding | 12 to 15 hours

## Why this week matters

Building small versions of Redis, a message broker, and a cron scheduler is the best preparation for Phase 2. You will understand from the inside what TTL expiry costs, why brokers need acknowledgements and offsets, and why scheduling needs priority queues and persistence. These are also real machine coding questions ("design an in-memory key value store with transactions", "design a pub/sub system", "design a task scheduler").

## Learning outcomes

- Build a KV store with typed values, TTL (lazy + active expiry), snapshots, an append only log, and simple transactions.
- Build an in-process message broker with topics, consumer groups, acknowledgements, retries, and a dead letter queue.
- Build a job scheduler with a min heap, cron expressions, retries with backoff, and at least once execution semantics.
- Speak a text protocol over TCP (a tiny RESP subset) to see network framing.

## Part 1: `mini-redis`

### Requirements

- Commands: `GET`, `SET key value [EX seconds] [NX|XX]`, `DEL`, `EXISTS`, `INCR`, `EXPIRE`, `TTL`, `KEYS pattern` (glob), lists (`LPUSH`, `RPOP`, `LRANGE`), hashes (`HSET`, `HGET`), sorted sets (`ZADD`, `ZRANGE` with scores), `MULTI`/`EXEC` (queued commands executed atomically).
- Expiry: **lazy** (check on access) + **active** (every 100 ms sample 20 keys with TTL, delete expired, repeat if more than 25% were expired; this is Redis's algorithm).
- Persistence: AOF (append each write command to a file, fsync every second), and RDB style snapshot (serialize the whole map). On start: load snapshot, then replay AOF.
- AOF rewrite: compact the log in the background.
- TCP server speaking a minimal RESP protocol so `redis-cli` can connect.

### Design

```mermaid
classDiagram
  class Server { +listen(port) }
  class Parser { +parse(buffer) Command[] }
  class Dispatcher { +execute(cmd, session) Reply }
  class Keyspace { -data: Map~string, Entry~ -expires: Map~string, number~ +get +set +del +expireCycle() }
  class Entry { <<union>> StringValue | ListValue | HashValue | ZSetValue }
  class CommandHandler { <<interface>> +execute(args, ks) Reply }
  class Persistence { <<interface>> +append(cmd) +snapshot(ks) +load() }
  class AofPersistence
  class Session { +inMulti +queued: Command[] }
  Server --> Parser
  Server --> Dispatcher
  Dispatcher --> CommandHandler
  Dispatcher --> Keyspace
  Dispatcher --> Persistence
  Persistence <|.. AofPersistence
```

Command registry (Command + Strategy + OCP):

```ts
const handlers: Record<string, CommandHandler> = {
  GET: { arity: 2, write: false, execute: ([k], ks) => ks.getString(k!) },
  SET: { arity: -3, write: true, execute: (args, ks) => setCommand(args, ks) },
  INCR: { arity: 2, write: true, execute: ([k], ks) => ks.incr(k!) },
  // ...
};
```

Sorted set implementation: Redis uses a skip list + hash map. For your version, a sorted array with binary search insert is acceptable (O(n) insert), and implementing a skip list is the stretch goal (O(log n) expected).

Why Redis is single threaded for command execution: no locks, every command is atomic, CPU is rarely the bottleneck (network and memory are). Same reason your Node implementation is naturally atomic per command (no `await` inside a command execution).

## Part 2: `mini-broker`

### Requirements

- Topics with N partitions; messages are appended to partition logs (arrays with offsets).
- Producers send with an optional key; partition = hash(key) % N (same key, same order).
- Consumer groups: partitions are assigned to consumers in a group (rebalance on join/leave); each group tracks committed offsets per partition.
- Delivery: consumer polls, processes, commits offset (at least once). Uncommitted messages are redelivered after a visibility timeout.
- Retries with max attempts; then move to a dead letter topic with the error.
- Retention: delete messages older than X or beyond Y per partition.

![Kafka partitions](../assets/images/kafka-partitions.png)

```ts
interface Message { offset: number; key?: string; value: unknown; headers: Record<string, string>; timestamp: number; attempts: number }

class Partition {
  private log: Message[] = [];
  private baseOffset = 0;                   // after retention trimming
  append(m: Omit<Message, 'offset'>): number { const off = this.baseOffset + this.log.length; this.log.push({ ...m, offset: off }); return off; }
  read(from: number, max: number): Message[] { const i = from - this.baseOffset; return this.log.slice(Math.max(0, i), Math.max(0, i) + max); }
  trimBefore(offset: number) { const n = offset - this.baseOffset; if (n > 0) { this.log.splice(0, n); this.baseOffset = offset; } }
}

class ConsumerGroup {
  committed = new Map<number, number>();    // partition -> next offset to read
  assignment = new Map<string, number[]>(); // consumerId -> partitions
  rebalance(consumers: string[], partitions: number) {
    this.assignment.clear();
    consumers.forEach(c => this.assignment.set(c, []));
    for (let p = 0; p < partitions; p++) this.assignment.get(consumers[p % consumers.length]!)!.push(p); // round robin
  }
}
```

Queue vs log semantics (critical HLD concept, week 37):

| | Queue (RabbitMQ, SQS) | Log (Kafka) |
|---|---|---|
| After consumption | Message deleted (acked) | Message stays until retention |
| Multiple consumer types | Need separate queues (fanout exchange) | Each group reads independently |
| Replay | No | Yes, reset offsets |
| Ordering | Per queue, weakened by parallel consumers | Per partition |
| Per message ack | Yes | Offset commit (implicit for all earlier) |

Your broker is log based; add a "queue mode" topic type as a stretch to feel the difference.

## Part 3: `mini-cron` (job scheduler)

### Requirements

- Schedule one-off jobs (`runAt`) and recurring jobs (cron expression like `*/5 * * * *`, with time zone).
- Min heap (priority queue) ordered by next run time; a single timer set to the earliest job (never a timer per job).
- Worker pool with concurrency limit; job handlers registered by name.
- Retries with exponential backoff + jitter, max attempts, then failed state.
- Persistence in Postgres so jobs survive restarts; multiple scheduler instances must not run the same job twice: claim with `FOR UPDATE SKIP LOCKED`.
- Missed runs policy after downtime: `skip`, `run_once`, or `catch_up`.

```ts
class MinHeap<T> {
  private a: T[] = [];
  constructor(private less: (x: T, y: T) => boolean) {}
  push(v: T) { this.a.push(v); let i = this.a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (!this.less(this.a[i]!, this.a[p]!)) break; [this.a[i], this.a[p]] = [this.a[p]!, this.a[i]!]; i = p; } }
  pop(): T | undefined {
    const top = this.a[0]; const last = this.a.pop();
    if (this.a.length && last !== undefined) {
      this.a[0] = last; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < this.a.length && this.less(this.a[l]!, this.a[m]!)) m = l;
        if (r < this.a.length && this.less(this.a[r]!, this.a[m]!)) m = r;
        if (m === i) break; [this.a[i], this.a[m]] = [this.a[m]!, this.a[i]!]; i = m; }
    }
    return top;
  }
  peek() { return this.a[0]; }
  get size() { return this.a.length; }
}
```

### Database design

```sql
CREATE TABLE jobs (
  id            uuid PRIMARY KEY,
  name          text NOT NULL,                       -- handler name
  payload       jsonb NOT NULL DEFAULT '{}',
  cron          text,                                -- NULL for one-off
  timezone      text NOT NULL DEFAULT 'UTC',
  run_at        timestamptz NOT NULL,
  status        text NOT NULL CHECK (status IN ('scheduled','running','succeeded','failed','cancelled')),
  attempts      int NOT NULL DEFAULT 0,
  max_attempts  int NOT NULL DEFAULT 5,
  locked_by     text,
  locked_until  timestamptz,
  last_error    text,
  unique_key    text UNIQUE,                         -- dedupe: e.g. 'invoice:org_42:2026-12'
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_due_idx ON jobs (run_at) WHERE status = 'scheduled';

-- claim a batch atomically across many scheduler instances
WITH due AS (
  SELECT id FROM jobs
  WHERE status = 'scheduled' AND run_at <= now()
  ORDER BY run_at
  LIMIT 10
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs j SET status = 'running', locked_by = $1, locked_until = now() + interval '5 minutes', attempts = attempts + 1
FROM due WHERE j.id = due.id
RETURNING j.*;
```

A reaper resets `running` jobs whose `locked_until` passed (worker crashed): this is why execution is **at least once**, and why handlers must be idempotent.

This is how libraries like pg-boss and Graphile Worker work, and conceptually how Inngest and BullMQ work too (with Redis instead of Postgres).

## Drills

1. Timed mock: "Design an in-memory KV store with TTL and transactions" in 75 minutes.
2. Timed mock: "Design a pub/sub system" in 60 minutes.
3. Explain at least once vs at most once vs exactly once delivery with your broker as the example.

## POC: `mini-redis` + `mini-broker` + `mini-cron`

### Acceptance criteria

- [ ] `redis-cli -p 6380 SET a 1 EX 2` then `GET a` works; after 2 s returns nil.
- [ ] Kill -9 mini-redis, restart: data restored from snapshot + AOF.
- [ ] Active expiry keeps memory bounded when inserting 1M keys with 1 s TTL (graph memory over time).
- [ ] Broker: with 3 consumers in a group and 6 partitions, each message is processed by exactly one consumer in the group; killing a consumer triggers rebalance and uncommitted messages are redelivered.
- [ ] Poison message goes to the DLQ after max attempts.
- [ ] Scheduler: two instances running, 1,000 jobs due at the same second, each runs exactly once (count in a results table with a unique constraint).
- [ ] Cron job with timezone `Asia/Kolkata` fires at the right local time across a simulated DST change in another zone (test with `America/New_York`).

### Stretch goals

- Skip list for sorted sets.
- Broker: persistent segments on disk (append only files per partition, index file for offset lookup).
- Scheduler: web dashboard listing jobs and failures.

## Interview questions

1. Design an in-memory key value store with TTL. How do you expire keys efficiently?
2. Why is Redis single threaded and still fast?
3. Design a pub/sub system. How do consumer groups and offsets work?
4. Queue vs log: when do you use each?
5. Design a distributed job scheduler. How do you prevent double execution?
6. What does at least once delivery require from consumers?

## Common mistakes

- A `setTimeout` per key for TTL (millions of timers).
- Ack before processing (message loss on crash).
- Timer per scheduled job.
- No idempotency in job handlers.

## Rabbit hole

**Core**
- Redis EXPIRE docs (how expiry works, lazy and active): https://redis.io/docs/latest/commands/expire/
- Redis persistence (RDB and AOF): https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/
- Redis protocol specification (RESP): https://redis.io/docs/latest/develop/reference/protocol-spec/
- Kafka documentation, design section: https://kafka.apache.org/documentation/#design

**Go deeper**
- Build Your Own Redis (free book): https://build-your-own.org/redis/
- Kafka paper (paper): https://notes.stephenholiday.com/Kafka.pdf
- pg-boss (Postgres job queue for Node): https://github.com/timgit/pg-boss
- Graphile Worker: https://worker.graphile.org
- Skip lists paper, William Pugh (paper): https://15721.courses.cs.cmu.edu/spring2018/papers/08-oltpindexes1/pugh-skiplists-cacm1990.pdf
- CodeCrafters challenges (build Redis, Kafka, etc.): https://codecrafters.io

## Done checklist

- [ ] Two timed mocks scored
- [ ] All three engines with acceptance tests
- [ ] Journal entry written
