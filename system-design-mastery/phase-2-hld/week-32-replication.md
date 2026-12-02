# Week 32: Replication

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

Replication keeps copies of data on multiple machines for availability (survive failures), read scaling (serve reads from replicas), and latency (copies near users). It also introduces the core problem of distributed data: copies disagree. Understanding replication lag, failover, and the consistency guarantees you can offer on top is essential for every HLD answer that says "add read replicas".

## Learning outcomes

- Explain single leader, multi leader, and leaderless replication with their trade-offs.
- Explain synchronous vs asynchronous vs semi synchronous replication and durability implications.
- Handle replication lag anomalies: read your writes, monotonic reads, consistent prefix reads.
- Explain failover, split brain, and fencing.
- Explain quorums (N, W, R), sloppy quorums, hinted handoff, read repair, and anti entropy.

## Concepts

### 1. Topologies

![Replication topologies](../assets/images/replication-topologies.png)

| Topology | Writes go to | Pros | Cons | Examples |
|---|---|---|---|---|
| Single leader | One leader | Simple, no write conflicts | Leader is a write bottleneck; failover complexity | Postgres, MySQL, MongoDB replica sets, Redis |
| Multi leader | Any of several leaders (often one per region) | Low write latency per region, tolerates region outage | Write conflicts need resolution | Multi region MySQL setups, CouchDB, collaborative/offline-first apps |
| Leaderless | Any replicas (client or coordinator writes to many) | High availability, no failover | Tunable but weaker consistency, read repair complexity | Cassandra, ScyllaDB, DynamoDB (internally), Riak |

### 2. Sync vs async

| Mode | Leader waits for | Durability | Latency | Availability |
|---|---|---|---|---|
| Synchronous | All (or specific) followers to confirm | No loss if leader dies | Highest | A slow follower blocks writes |
| Asynchronous | Nobody | Recent writes lost on leader failure | Lowest | Best |
| Semi synchronous | At least one follower | Bounded loss | Medium | Good |

Postgres: `synchronous_commit` and `synchronous_standby_names` (for example `ANY 1 (replica1, replica2)` = quorum commit).

### 3. How replication works (Postgres)

- **Physical (streaming) replication:** ship WAL bytes to standbys, which replay them; exact byte copy; replicas are read only.
- **Logical replication:** ship row changes (decoded WAL) per table; can replicate subsets, across versions; foundation of CDC (Debezium, week 36).
- Statement based replication (old MySQL) breaks with non deterministic functions like `now()`.

### 4. Replication lag anomalies and fixes

With async replicas, a replica may be seconds behind.

| Anomaly | Example | Fix |
|---|---|---|
| Read your writes | User updates profile, refreshes, sees old data (read from lagging replica) | Read from leader for the user's own data for N seconds after a write; or track the write's LSN and only read from replicas that have replayed it |
| Monotonic reads | User sees a comment, refreshes, it disappears (hit a more lagged replica) | Pin a user to one replica (hash user id) |
| Consistent prefix | Sees an answer before the question (partitions replicated out of order) | Write causally related data to the same partition, or track causality |

LSN based routing (precise read your writes):

```ts
// after a write, remember the commit LSN
const [{ lsn }] = await primary.execute(sql`SELECT pg_current_wal_lsn()::text AS lsn`);
session.set('minLsn', lsn);

// on read, pick a replica that has caught up
async function replicaFor(minLsn?: string) {
  if (!minLsn) return pickReplica();
  for (const r of shuffledReplicas()) {
    const [{ ok }] = await r.execute(sql`SELECT pg_last_wal_replay_lsn() >= ${minLsn}::pg_lsn AS ok`);
    if (ok) return r;
  }
  return primary;   // fallback
}
```

### 5. Failover

Steps: detect leader failure (heartbeats, timeouts), choose a new leader (most up to date follower, or by consensus), reconfigure clients and other followers, fence the old leader.

What goes wrong:
- **Data loss:** async writes not yet replicated are gone; if the old leader comes back, its extra writes conflict.
- **Split brain:** two nodes both think they are leader and accept writes. Prevent with consensus based leader election (Patroni uses etcd/Consul), fencing (STONITH: shoot the other node in the head), and fencing tokens (week 35).
- **Bad timeouts:** too short causes needless failovers under load spikes (making things worse); too long means longer outages.

Managed services (RDS Multi-AZ, Cloud SQL HA, Neon, Aurora) automate this; you still must handle connection drops and retries in the app.

### 6. Multi leader conflict resolution

Two regions update the same row concurrently. Options:
- **Last write wins (LWW)** by timestamp: simple, loses data silently, clock skew hurts.
- **Merge rules:** union sets, take max of counters, field level merges.
- **CRDTs:** data types that merge automatically and deterministically (week 34).
- **Avoid conflicts:** route all writes for a given record to one "home" leader (user's home region).
- **Application resolution:** store siblings and let the app or user decide (Riak, git merge).

### 7. Leaderless: quorums

N replicas, write to W, read from R. If **W + R > N**, the read set and write set overlap in at least one replica, so a read sees the latest write (with caveats: concurrent writes, sloppy quorums, failed writes partially applied).

| Config (N=3) | Behaviour |
|---|---|
| W=3, R=1 | Fast reads, writes fail if any node down |
| W=1, R=3 | Fast writes, slow reads |
| W=2, R=2 | Balanced, tolerates 1 node down for both |
| W=1, R=1 | Fastest, eventual consistency only |

Repair mechanisms:
- **Read repair:** a read that sees stale replicas writes back the newest version.
- **Anti entropy:** background process compares replicas using **Merkle trees** to find differing ranges efficiently.
- **Hinted handoff:** if a target replica is down, another node stores the write with a hint and hands it off later (with **sloppy quorums**, availability goes up but the W + R > N guarantee no longer strictly holds).

Version tracking: **vector clocks / version vectors** detect concurrent writes (week 34).

### 8. Replication for latency and geography

- Read replicas in other regions (cross region async replicas) for local reads.
- Writes still go to the primary region unless multi leader or distributed SQL.
- Data residency laws can force per region data partitioning instead (partition by user region, week 33).

## Drills

1. Explain to a duck why "just add a read replica" can break a profile edit flow, and three ways to fix it.
2. For N=5, list all W/R combinations that guarantee overlap; pick one for a shopping cart and one for a view counter.
3. Draw a split brain timeline and show how a fencing token prevents corruption.

## POC: Postgres Primary + Replicas with Consistency Aware Routing

### Architecture

```mermaid
flowchart LR
  K[k6] --> APP[app x2<br/>router: writes -> primary,<br/>reads -> replica or primary by LSN]
  APP -->|writes| P[(pg-primary)]
  APP -->|reads| R1[(pg-replica-1)]
  APP -->|reads| R2[(pg-replica-2<br/>artificial delay)]
  P -- WAL stream --> R1
  P -- WAL stream --> R2
```

### Requirements

- docker-compose: Postgres primary + 2 streaming replicas (use the official image with replication settings, or Bitnami Postgres images that support replication via env vars).
- Inject lag on replica 2 with `recovery_min_apply_delay = '2s'`.
- App: a "posts" API (create post, edit post, view post, list my posts).
- Three routing modes behind a strategy: (1) all reads to replicas round robin, (2) read your writes via session timestamp (leader for 5 s after a write), (3) LSN based routing.
- A test script that performs write-then-read 1,000 times and counts stale reads per mode.
- Measure lag: `SELECT now() - pg_last_xact_replay_timestamp()` on replicas, and bytes behind via `pg_stat_replication` on the primary, exported as metrics.
- Failover drill: stop the primary, promote replica 1 (`pg_ctl promote` or `SELECT pg_promote()`), repoint the app, count lost writes (compare a write log kept by the client vs the new primary).
- Sync replication experiment: enable `synchronous_standby_names = 'ANY 1 (...)'` and measure write latency change; repeat the failover drill and count lost writes again.

### Database design

```sql
CREATE TABLE posts (
  id          uuid PRIMARY KEY,
  author_id   uuid NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  version     int NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON posts (author_id, updated_at DESC);

-- client side write log for counting lost writes after failover
CREATE TABLE IF NOT EXISTS write_probe (seq bigint PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
```

### Deliverable table

| Routing mode | Stale reads / 1000 | Read p99 | Primary read load % |
|---|---|---|---|
| Replica round robin | | | |
| Session pinning to leader | | | |
| LSN based | | | |

| Replication mode | Write p99 | Writes lost on failover |
|---|---|---|
| Async | | |
| Sync ANY 1 | | |

### Acceptance criteria

- [ ] Stale reads visible in mode 1, zero in mode 3.
- [ ] Failover completed with documented steps and downtime measured.
- [ ] Async failover loses some recent writes (measured); sync loses zero.

### Stretch goals

- Use Patroni + etcd for automatic failover and run the drill again.
- Logical replication of one table to a separate database (preview of CDC).

## Interview questions

1. Single leader vs multi leader vs leaderless replication?
2. What is replication lag and what anomalies does it cause? How do you fix read your writes?
3. Sync vs async replication: trade-offs for a payments database?
4. What is split brain and how do you prevent it?
5. Explain quorum reads and writes. Does W + R > N guarantee linearizability?
6. How does Cassandra repair inconsistent replicas?

## Common mistakes

- Treating replicas as instantly consistent.
- Failover without fencing.
- Counting on LWW in multi leader setups for important data.
- Routing reads to replicas inside a transaction that also writes.

## Rabbit hole

**Core**
- Designing Data-Intensive Applications, chapter 5 Replication (book)
- PostgreSQL docs, High Availability, Load Balancing, and Replication: https://www.postgresql.org/docs/current/high-availability.html
- Dynamo: Amazon's Highly Available Key-value Store (paper): https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf

**Go deeper**
- Patroni (HA for Postgres): https://patroni.readthedocs.io
- GitHub, MySQL high availability at GitHub (orchestrator, failover lessons): https://github.blog/engineering/infrastructure/mysql-high-availability-at-github/
- Cassandra docs, data consistency and repair: https://cassandra.apache.org/doc/latest/
- Merkle trees: https://en.wikipedia.org/wiki/Merkle_tree
- Martin Kleppmann, distributed systems lecture notes (PDF): https://www.cl.cam.ac.uk/teaching/2122/ConcDisSys/dist-sys-notes.pdf

**Watch**
- Martin Kleppmann, Distributed Systems lecture series (video playlist): https://www.youtube.com/playlist?list=PLeKd45zvjcDFUEv_ohr_HdUFe97RItdiB

## Done checklist

- [ ] Quorum and fencing drills
- [ ] Replication lab with three routing modes and two failover drills
- [ ] Journal entry written
