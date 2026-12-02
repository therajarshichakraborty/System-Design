# Week 35: Consensus and Coordination (Raft, Leader Election, Distributed Locks)

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

Whenever a distributed system needs a single source of truth (who is the leader, what is the config, who holds the lock, what is the committed order of operations), it needs consensus. etcd (Kubernetes' brain), ZooKeeper (Kafka's old coordinator), CockroachDB, and Kafka's KRaft all use consensus. You will rarely implement it, but you must understand it to use these systems correctly and to avoid the classic distributed lock bugs.

## Learning outcomes

- Explain the consensus problem, why it is hard (FLP, partitions, failures), and the majority quorum idea.
- Explain Raft: leader election, log replication, commit rules, safety, and membership changes at a high level.
- Know when to use a coordination service (etcd, ZooKeeper, Consul) and for what (leader election, config, service discovery, locks).
- Explain why distributed locks are tricky: leases, GC pauses, clock issues, fencing tokens, and the Redlock debate.

## Concepts

### 1. The problem

Get N nodes to agree on a sequence of values (a replicated log) despite crashes and message delays, such that:
- **Safety:** never disagree on a committed value.
- **Liveness:** eventually make progress (when the network behaves).

**Majority quorums:** with 2f + 1 nodes, tolerate f failures. Any two majorities overlap in at least one node, so a new leader always knows about committed entries. 3 nodes tolerate 1 failure, 5 tolerate 2. Even numbers add cost without adding tolerance.

**FLP impossibility:** in a fully asynchronous system, no deterministic algorithm can guarantee consensus if even one process may crash. Real systems use timeouts (partial synchrony) to make progress in practice.

### 2. Raft

![Raft states](../assets/images/raft-states.png)

**Roles:** follower, candidate, leader. **Terms:** monotonically increasing election epochs; each term has at most one leader.

**Leader election:**
1. Followers expect heartbeats (AppendEntries) from a leader. On a randomized election timeout (for example 150 to 300 ms), a follower becomes a candidate, increments the term, votes for itself, and requests votes.
2. A node grants at most one vote per term, and only to a candidate whose log is at least as up to date as its own (last log term, then last log index).
3. Majority of votes -> leader. Randomized timeouts make split votes rare.

**Log replication:**
1. Clients send commands to the leader; the leader appends to its log and sends AppendEntries to followers with the previous entry's index and term (consistency check).
2. Followers reject if their log does not match at that point; the leader backs up and resends until logs match (followers' conflicting entries are overwritten).
3. Once an entry from the **current term** is stored on a majority, it is **committed**; the leader applies it to the state machine and responds to the client. Followers learn the commit index in later messages.

```mermaid
sequenceDiagram
  participant C as Client
  participant L as Leader (term 4)
  participant F1 as Follower 1
  participant F2 as Follower 2
  C->>L: SET x=5
  L->>L: append entry (idx 7, term 4)
  L->>F1: AppendEntries(prev=6/term4, entry 7)
  L->>F2: AppendEntries(prev=6/term4, entry 7)
  F1-->>L: success
  Note over L: majority (L + F1) has entry 7 -> commit
  L->>L: apply x=5 to state machine
  L-->>C: OK
  F2-->>L: success (late)
  L->>F1: heartbeat (commitIndex=7)
  L->>F2: heartbeat (commitIndex=7)
```

**Safety properties:** election safety (one leader per term), leader append only, log matching (same index and term implies identical prefix), leader completeness (committed entries appear in all future leaders' logs), state machine safety.

**Linearizable reads:** a leader might be deposed without knowing it (partitioned). Options: commit a no-op read through the log, ReadIndex (confirm leadership with a heartbeat round before serving), or leases (depend on bounded clock drift).

**Other parts:** log compaction via snapshots, membership changes via joint consensus or single server changes.

Paxos is the older, equivalent family (Multi-Paxos); Raft was designed for understandability. Zab (ZooKeeper) and Viewstamped Replication are close cousins.

### 3. Coordination services

| Service | Model | Used for |
|---|---|---|
| etcd | Raft based KV with watches, leases, transactions | Kubernetes state, leader election, config, service discovery |
| ZooKeeper | Zab, hierarchical znodes, ephemeral + sequential nodes, watches | Kafka (legacy), Hadoop, HBase coordination |
| Consul | Raft + gossip, service catalog, health checks, KV | Service discovery, config, service mesh |

Leader election recipe with etcd: create a key with a **lease** (TTL); whoever creates it first (transaction with `create_revision == 0`) is leader; keep the lease alive with heartbeats; others watch the key and try when it disappears. Keep these clusters small (3 or 5 nodes); they are not general purpose databases.

### 4. Distributed locks: the hard truth

A lock in a distributed system is a **lease** (a lock with a timeout), because a holder may crash. Leases create a danger:

```mermaid
sequenceDiagram
  participant A as Client A
  participant L as Lock service
  participant S as Storage
  participant B as Client B
  A->>L: acquire (lease 10s) -> token 33
  Note over A: long GC pause (15s)
  Note over L: lease expires
  B->>L: acquire -> token 34
  B->>S: write (token 34)
  Note over A: wakes up, thinks it still holds the lock
  A->>S: write (token 33)
  S-->>A: REJECTED: token 33 < 34 (fencing)
```

**Fencing tokens:** the lock service returns a monotonically increasing number with each grant; the protected resource rejects writes with a token lower than the highest it has seen. Without fencing, a lease based lock cannot guarantee mutual exclusion for correctness.

**Redlock debate:** Redis's Redlock acquires locks on a majority of independent Redis nodes. Martin Kleppmann argued it is unsafe for correctness (depends on timing assumptions, no fencing tokens); antirez responded. Practical takeaway:

| Purpose | Recommendation |
|---|---|
| **Efficiency** (avoid doing the same work twice; occasional double work is fine) | Single Redis `SET key value NX PX ttl` is fine |
| **Correctness** (double execution corrupts data or double charges) | Use a consensus based system (etcd, ZooKeeper) with fencing, or better, make the operation safe via database constraints and idempotency |

Redis lock done right for efficiency:

```ts
const token = crypto.randomUUID();
const ok = await redis.set(`lock:${key}`, token, 'PX', 10_000, 'NX');
if (!ok) return; // someone else is working
try { await doWork(); }
finally {
  // release only if we still own it (atomic compare and delete)
  await redis.eval(
    `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`,
    1, `lock:${key}`, token,
  );
}
```

### 5. Leader election patterns in apps

- **DB based:** `pg_try_advisory_lock(42)` held by a session = leader (connection drop releases it). Simple for "only one cron runner".
- **Kubernetes Lease objects** (client-go leader election, or libraries for Node).
- **etcd/Consul sessions.**
- Always make leader work **idempotent**, because brief dual leadership can still happen.

## Drills

1. Walk through a Raft election with 5 nodes where 2 are partitioned; show which side can elect a leader and commit.
2. Explain why a candidate with a shorter log can lose elections even with a higher term.
3. Find every place in your previous POCs where you used a lock; classify efficiency vs correctness; check fencing.

## POC: `raft-lite`

### Problem

Implement Raft leader election and log replication in TypeScript, run it in the deterministic simulator from week 34 (or as 5 real processes), and use it to build a tiny replicated KV store.

### Requirements

- Node states, terms, randomized election timeouts, RequestVote with log up-to-date check.
- AppendEntries with consistency check, conflict resolution, commit index advancement (only current term entries counted for commit).
- State machine: a KV map; client `PUT/GET` via the leader; followers redirect.
- Persistence: `currentTerm`, `votedFor`, and log written to disk (JSON lines is fine) before responding to RPCs.
- Network faults via the simulator: drops, delays, partitions (minority leader isolated), node crashes and restarts.
- Linearizable reads via ReadIndex (confirm leadership with a majority heartbeat).
- A history checker: record client operations with invoke/complete times; verify the history is linearizable for single key registers (implement a simple brute force checker for small histories, or use the approach from Knossos/Porcupine).

### Architecture

```mermaid
flowchart LR
  subgraph Cluster
    N1[node-1] <--> N2[node-2]
    N2 <--> N3[node-3]
    N3 <--> N4[node-4]
    N4 <--> N5[node-5]
    N5 <--> N1
  end
  CL[Clients] --> N1
  SIM[Fault injector<br/>partitions, drops, crashes] -.-> Cluster
  HC[History checker] -.reads ops log.-> CL
```

### Milestones

1. Elections only: stable leader under no faults; re-election after leader crash within 1 s.
2. Log replication and commit; KV state machine.
3. Persistence and restart correctness.
4. Partitions: old leader in minority cannot commit; new leader elected in majority; old leader steps down on heal.
5. Linearizability checker over randomized fault runs.

### Acceptance criteria

- [ ] Never two leaders in the same term across 10,000 randomized simulation runs (assertion).
- [ ] No committed entry is ever lost or changed (assertion comparing state machines).
- [ ] Minority partition cannot commit writes; clients there time out or get redirected.
- [ ] Linearizability checker passes for all recorded histories.

### Stretch goals

- Snapshots and log compaction.
- Implement a fencing token service on top of your Raft KV and use it to protect a "storage" process from a paused client.

## Interview questions

1. What is consensus and why do we need it? Give 3 systems that use it.
2. Explain Raft leader election and how split votes are avoided.
3. When is a log entry committed in Raft?
4. Why does a 5 node cluster tolerate 2 failures but a 4 node cluster tolerates only 1?
5. How would you implement a distributed lock? What are fencing tokens?
6. Is Redlock safe? When would you use a Redis lock anyway?

## Common mistakes

- Using Redis locks for correctness critical sections without fencing.
- Even sized consensus clusters.
- Large etcd/ZooKeeper clusters for "more availability" (slower writes).
- Leader logic that is not idempotent.

## Rabbit hole

**Core**
- The Raft paper, In Search of an Understandable Consensus Algorithm (paper): https://raft.github.io/raft.pdf
- Raft visualization and resources: https://raft.github.io
- The Secret Lives of Data, Raft animated: http://thesecretlivesofdata.com/raft/
- Martin Kleppmann, How to do distributed locking: https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html

**Go deeper**
- antirez, Is Redlock safe?: http://antirez.com/news/101
- Paxos Made Simple, Lamport (paper): https://lamport.azurewebsites.net/pubs/paxos-simple.pdf
- Chubby lock service (paper): https://static.googleusercontent.com/media/research.google.com/en//archive/chubby-osdi06.pdf
- ZooKeeper: Wait-free coordination (paper): https://www.usenix.org/legacy/event/atc10/tech/full_papers/Hunt.pdf
- MIT 6.5840 Distributed Systems (labs implement Raft in Go): https://pdos.csail.mit.edu/6.5840/
- etcd docs, concurrency and leases: https://etcd.io/docs/
- AWS Builders' Library, Leader election in distributed systems: https://aws.amazon.com/builders-library/leader-election-in-distributed-systems/
- Porcupine linearizability checker (Go, read the approach): https://github.com/anishathalye/porcupine

**Watch**
- John Ousterhout, Designing for Understandability: The Raft Consensus Algorithm (video): https://www.youtube.com/watch?v=vYp4LYbnnW8

## Done checklist

- [ ] Election and partition drills on paper
- [ ] Lock audit of past POCs
- [ ] `raft-lite` with KV, faults, and linearizability checks
- [ ] Journal entry written
