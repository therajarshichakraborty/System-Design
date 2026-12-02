# Week 34: Consistency Models, CAP/PACELC, Time, and CRDTs

> Phase 2: High Level Design | Block G: Distributed Data | 12 to 15 hours

## Why this week matters

"Is it consistent?" is meaningless without saying which consistency model. Interviewers probe whether you understand what guarantee you are offering (linearizable? read your writes? eventual?), what it costs (latency, availability), and how distributed systems order events without a global clock. CRDTs show up in collaborative editing, offline-first apps, and multi region counters.

## Learning outcomes

- Explain the consistency spectrum from linearizability to eventual consistency, and the session guarantees in between.
- State CAP correctly and use PACELC to explain everyday latency vs consistency trade-offs.
- Explain why physical clocks are unreliable, and how Lamport clocks, vector clocks, and hybrid logical clocks work.
- Implement basic CRDTs (G-Counter, PN-Counter, LWW-Register, OR-Set) and explain where they fit.

## Concepts

### 1. The consistency spectrum

```mermaid
flowchart LR
  L[Linearizable<br/>acts like one copy,<br/>real time order] --> S[Sequential<br/>one global order,<br/>not real time] --> C[Causal<br/>cause before effect<br/>everywhere] --> SG[Session guarantees<br/>read your writes,<br/>monotonic reads] --> E[Eventual<br/>converges if writes stop]
```

| Model | Guarantee | Cost | Example systems |
|---|---|---|---|
| Linearizability (strong) | Every read sees the latest completed write; operations appear atomic at a point in real time | Coordination on every op (consensus or single leader reads) | etcd, ZooKeeper (writes), Spanner, single Postgres leader |
| Sequential | All nodes see operations in the same order, consistent with each client's order | Coordination | Some ordered logs |
| Causal | Causally related ops seen in the same order by everyone; concurrent ops may differ | Track dependencies | MongoDB causal sessions, COPS |
| Read your writes / monotonic reads / monotonic writes / writes follow reads | Per session guarantees | Session routing or tokens | Many replicated systems with sticky routing |
| Eventual | If no new writes, replicas converge | Cheapest | DNS, Cassandra at ONE, S3 historically |

**Linearizability vs serializability:** serializability is about **transactions** (multi object, isolation: result equals some serial order). Linearizability is about **single object recency** in real time. "Strict serializability" is both.

### 2. CAP theorem (stated correctly)

In the presence of a **network partition** (P), a distributed system must choose between **consistency** (C, meaning linearizability) and **availability** (A, every request to a non failing node gets a non error response).

- Partitions are not optional in real networks, so the real choice is **CP or AP during a partition**.
- CP example: a minority partition of an etcd cluster refuses writes.
- AP example: Cassandra at consistency ONE keeps accepting writes on both sides and reconciles later.
- CAP says nothing about the 99.99% of time without partitions, which is why PACELC exists.

### 3. PACELC

![PACELC](../assets/images/cap-pacelc.png)

**If Partition: choose Availability or Consistency; Else: choose Latency or Consistency.**

| System | PA/PC | EL/EC |
|---|---|---|
| DynamoDB (default), Cassandra | PA | EL |
| MongoDB (majority writes/reads) | PC | EC |
| Spanner, CockroachDB | PC | EC |
| Postgres with async replicas (reads on replicas) | PC for writes on primary | EL for replica reads |

Use PACELC in interviews: "For the like counter, PA/EL: eventual is fine and we want low latency. For the wallet balance, PC/EC: we pay latency for correctness."

### 4. Time in distributed systems

Physical clocks drift (tens of ppm) and NTP sync has errors of milliseconds or more; clocks can jump backwards. Consequences:
- **Last write wins** by timestamp can drop a later write if its machine's clock was behind.
- Ordering events across machines by wall clock is unreliable.
- Leases and timeouts assume bounded clock drift (dangerous with GC pauses, week 35).

**Lamport clocks** (logical time):
- Each node keeps a counter. Increment on each event. Send the counter with messages. On receive: `counter = max(local, received) + 1`.
- Guarantees: if A happened before B, then L(A) < L(B). Not the converse: L(A) < L(B) does not mean A caused B.
- Total order: break ties by node id.

**Vector clocks:**
- Each node keeps a vector of counters, one per node. Increment own entry on events; on receive, take element wise max then increment own.
- Compare: V1 <= V2 element wise means V1 happened before V2; if neither is <= the other, they are **concurrent** (a conflict to resolve).
- Used for conflict detection in Dynamo style stores (version vectors).

```ts
type VC = Record<string, number>;
const tick = (v: VC, node: string): VC => ({ ...v, [node]: (v[node] ?? 0) + 1 });
const merge = (a: VC, b: VC): VC => {
  const out: VC = { ...a };
  for (const [k, n] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, n);
  return out;
};
const compare = (a: VC, b: VC): 'before' | 'after' | 'equal' | 'concurrent' => {
  let less = false, greater = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] ?? 0, y = b[k] ?? 0;
    if (x < y) less = true; if (x > y) greater = true;
  }
  return less && greater ? 'concurrent' : less ? 'before' : greater ? 'after' : 'equal';
};
```

**Hybrid logical clocks (HLC):** combine physical time with a logical counter: close to wall clock (human meaningful) while preserving causality. Used by CockroachDB, YugabyteDB, MongoDB.

**TrueTime (Spanner):** GPS and atomic clocks give a bounded uncertainty interval [earliest, latest]; Spanner waits out the uncertainty before committing (commit wait), giving external consistency globally.

### 5. CRDTs (Conflict-free Replicated Data Types)

Data structures where replicas can be updated independently and concurrently, and merging is **commutative, associative, and idempotent**, so all replicas converge without coordination.

| CRDT | State | Merge |
|---|---|---|
| G-Counter (grow only) | Map node -> count | Element wise max; value = sum |
| PN-Counter | Two G-Counters (P and N) | Merge both; value = P - N |
| LWW-Register | (value, timestamp, nodeId) | Keep the highest timestamp (tie break by node) |
| G-Set | Set | Union |
| OR-Set (observed remove) | Elements tagged with unique ids + tombstones | Add wins over concurrent remove |
| RGA / sequence CRDTs | Ordered list with unique ids | Used for collaborative text (Yjs, Automerge) |

```ts
class GCounter {
  constructor(private node: string, private counts: Record<string, number> = {}) {}
  inc(n = 1) { this.counts[this.node] = (this.counts[this.node] ?? 0) + n; }
  value() { return Object.values(this.counts).reduce((a, b) => a + b, 0); }
  merge(other: GCounter) { for (const [k, v] of Object.entries(other.counts)) this.counts[k] = Math.max(this.counts[k] ?? 0, v); }
  state() { return { ...this.counts }; }
}
```

Where CRDTs are used: Redis Enterprise active-active, Riak data types, collaborative editors (Figma uses CRDT-inspired ideas with a central server; Yjs and Automerge are pure CRDT libraries), offline-first mobile apps, multi region counters (likes, views).

CRDT vs Operational Transform (OT): OT (Google Docs) transforms concurrent operations against each other with a central server; CRDTs merge state or ops without a central authority.

### 6. Practical consistency in product design

Most products mix models per data type:

| Data | Model | Why |
|---|---|---|
| Account balance, inventory | Linearizable (single leader, transactions) | Money and oversell |
| User's own profile edits | Read your writes | UX |
| Comments thread | Causal (replies after parents) | Readability |
| Likes count, view count | Eventual (CRDT counters, async aggregation) | Scale, nobody notices off by a few |
| Search index | Eventual (seconds) | Acceptable lag |

## Drills

1. Classify 10 features of an app you use daily by required consistency model.
2. Run vector clock exercises on paper: 3 nodes, 8 events with messages; label every event's vector and mark concurrent pairs.
3. Construct a scenario where LWW with skewed clocks loses a newer write.

## POC: Clock and CRDT Simulator

### Requirements

- A deterministic network simulator in TS: N nodes, message queue with configurable delay, reordering, duplication, drops, and partitions (seeded random for reproducibility).
- Each node runs: a Lamport clock, a vector clock, and a skewed physical clock (configurable drift and offset).
- Scenario 1: a replicated key value register with LWW by physical timestamp vs LWW by HLC vs multi value (siblings) with vector clocks. Show lost updates with LWW under clock skew, and conflict detection with vector clocks.
- Scenario 2: CRDTs: G-Counter, PN-Counter, OR-Set, LWW-Element-Set. Under random partitions and message duplication, verify convergence: after healing and full message exchange, all replicas equal (property test with fast-check over random schedules).
- Scenario 3: a "like counter" service: 3 regions, each with a PN-Counter replica, gossip merge every 500 ms over a real HTTP API (3 Bun processes). Kill one region and bring it back.
- Visualize timelines as Mermaid sequence diagrams generated from the simulation log (small runs).

### Architecture (scenario 3)

```mermaid
flowchart LR
  U1[users in-region A] --> A[(Region A<br/>PN-Counter)]
  U2[users in-region B] --> B[(Region B<br/>PN-Counter)]
  U3[users in-region C] --> C[(Region C<br/>PN-Counter)]
  A <-- gossip state --> B
  B <-- gossip state --> C
  C <-- gossip state --> A
```

### Database design (scenario 3 persistence per region)

```sql
CREATE TABLE crdt_counters (
  counter_key  text NOT NULL,
  node_id      text NOT NULL,
  p            bigint NOT NULL DEFAULT 0,
  n            bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (counter_key, node_id)
);
-- value = sum(p) - sum(n); merge = per node max of p and n
INSERT INTO crdt_counters (counter_key, node_id, p, n) VALUES ($1, $2, $3, $4)
ON CONFLICT (counter_key, node_id)
DO UPDATE SET p = GREATEST(crdt_counters.p, EXCLUDED.p), n = GREATEST(crdt_counters.n, EXCLUDED.n);
```

### Acceptance criteria

- [ ] Simulation reproduces a lost update under LWW with clock skew (seed recorded).
- [ ] Vector clocks flag exactly the concurrent writes (test against a brute force happens-before computation).
- [ ] CRDT convergence property holds for 1,000 random schedules.
- [ ] Scenario 3: after killing and restoring a region, all three return the same count, equal to total likes minus unlikes.

### Stretch goals

- Use Yjs to build a tiny collaborative text box synced over WebSockets and inspect its updates.
- Implement HLC and compare ordering quality vs physical clocks under skew.

## Interview questions

1. Explain CAP. Why is "CA" not a real option for distributed systems?
2. What is PACELC and why is it more useful in practice?
3. Linearizability vs serializability?
4. Why can't we rely on timestamps to order events? What do we use instead?
5. How do vector clocks detect concurrent updates?
6. What is a CRDT? Design a distributed like counter across 3 regions.

## Common mistakes

- Saying "consistent" without a model.
- Claiming a system is "CA".
- LWW for data that matters.
- Assuming NTP makes clocks safe for ordering.

## Rabbit hole

**Core**
- Jepsen, Consistency Models (clickable map): https://jepsen.io/consistency
- Martin Kleppmann, Please stop calling databases CP or AP: https://martin.kleppmann.com/2015/05/11/please-stop-calling-databases-cp-or-ap.html
- crdt.tech (papers, implementations): https://crdt.tech

**Go deeper**
- Lamport, Time, Clocks, and the Ordering of Events in a Distributed System (paper): https://lamport.azurewebsites.net/pubs/time-clocks.pdf
- Daniel Abadi, Consistency Tradeoffs in Modern Distributed Database System Design (PACELC paper): https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf
- Shapiro et al., A comprehensive study of CRDTs (paper): https://inria.hal.science/inria-00555588/document
- Spanner (paper): https://static.googleusercontent.com/media/research.google.com/en//archive/spanner-osdi2012.pdf
- Yjs docs: https://docs.yjs.dev
- Automerge: https://automerge.org

**Watch**
- Martin Kleppmann, CRDTs: The Hard Parts (video): https://www.youtube.com/watch?v=x7drE24geUw
- Martin Kleppmann distributed systems lectures, clocks and ordering (video playlist): https://www.youtube.com/playlist?list=PLeKd45zvjcDFUEv_ohr_HdUFe97RItdiB

## Done checklist

- [ ] Feature consistency classification
- [ ] Vector clock paper exercise
- [ ] Simulator with 3 scenarios and convergence property tests
- [ ] Journal entry written
