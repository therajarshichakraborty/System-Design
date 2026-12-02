# Papers Reading Order

Thirty papers, ordered so each builds on the previous. Read the abstract, introduction, figures, and conclusion first (30 minutes). Return for the full paper during review weeks. Log each in the progress tracker with a one line takeaway.

## How to read a paper (three pass method)

1. **Pass 1 (10 min):** title, abstract, intro, section headings, figures, conclusion. Can you state the problem and the main idea?
2. **Pass 2 (1 hour):** read fully, skip proofs, note terms you do not know, sketch the architecture diagram.
3. **Pass 3 (optional, hours):** re-derive the key ideas, find weaknesses, compare to systems you use.

Guide: S. Keshav, How to Read a Paper: http://ccr.sigcomm.org/online/files/p83-keshavA.pdf

## Phase 1 companions (weeks 1 to 26)

| # | Paper | Week | Why |
|---|---|---|---|
| 1 | A Behavioral Notion of Subtyping, Liskov and Wing (1994): https://www.cs.cmu.edu/~wing/publications/LiskovWing94.pdf | 3 | The real meaning of LSP |
| 2 | On the Criteria To Be Used in Decomposing Systems into Modules, Parnas (1972): https://dl.acm.org/doi/10.1145/361598.361623 | 4, 12 | Information hiding, the origin of modular design |
| 3 | A Critique of ANSI SQL Isolation Levels, Berenson et al. (1995): https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/tr-95-51.pdf | 18 | Isolation anomalies precisely |
| 4 | Serializable Snapshot Isolation in PostgreSQL, Ports and Grittner (2012): https://drkp.net/papers/ssi-vldb12.pdf | 18 | How Postgres serializable works |
| 5 | Skip Lists: A Probabilistic Alternative to Balanced Trees, Pugh (1990): https://15721.courses.cs.cmu.edu/spring2018/papers/08-oltpindexes1/pugh-skiplists-cacm1990.pdf | 25 | Redis sorted sets, memtables |

## Phase 2 core (weeks 27 to 47)

| # | Paper | Week | Why |
|---|---|---|---|
| 6 | The Tail at Scale, Dean and Barroso (2013): https://research.google/pubs/the-tail-at-scale/ | 27 | Why p99 dominates at fanout |
| 7 | Bitcask: A Log-Structured Hash Table (2010): https://riak.com/assets/bitcask-intro.pdf | 31 | Simplest storage engine, great first paper |
| 8 | The Log-Structured Merge-Tree, O'Neil et al. (1996): https://www.cs.umb.edu/~poneil/lsmtree.pdf | 31 | LSM origins |
| 9 | Bigtable, Chang et al. (2006): https://static.googleusercontent.com/media/research.google.com/en//archive/bigtable-osdi06.pdf | 31 | Wide column model |
| 10 | Dynamo: Amazon's Highly Available Key-value Store (2007): https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf | 32, 33 | Leaderless replication, consistent hashing, vector clocks, quorums |
| 11 | Cassandra: A Decentralized Structured Storage System (2009): https://www.cs.cornell.edu/projects/ladis2009/papers/lakshman-ladis2009.pdf | 31, 32 | Dynamo + Bigtable hybrid |
| 12 | Consistent Hashing and Random Trees, Karger et al. (1997): https://www.cs.princeton.edu/courses/archive/fall09/cos518/papers/chash.pdf | 33 | Consistent hashing origin |
| 13 | A Fast, Minimal Memory, Consistent Hash Algorithm (jump hash), Lamping and Veach (2014): https://arxiv.org/abs/1406.2294 | 33 | Elegant alternative |
| 14 | Time, Clocks, and the Ordering of Events in a Distributed System, Lamport (1978): https://lamport.azurewebsites.net/pubs/time-clocks.pdf | 34 | Logical time, foundational |
| 15 | Consistency Tradeoffs in Modern Distributed Database System Design (PACELC), Abadi (2012): https://www.cs.umd.edu/~abadi/papers/abadi-pacelc.pdf | 34 | Beyond CAP |
| 16 | A Comprehensive Study of Convergent and Commutative Replicated Data Types, Shapiro et al. (2011): https://inria.hal.science/inria-00555588/document | 34 | CRDTs |
| 17 | In Search of an Understandable Consensus Algorithm (Raft), Ongaro and Ousterhout (2014): https://raft.github.io/raft.pdf | 35 | Consensus you can implement |
| 18 | Paxos Made Simple, Lamport (2001): https://lamport.azurewebsites.net/pubs/paxos-simple.pdf | 35 | The classic |
| 19 | The Chubby Lock Service, Burrows (2006): https://static.googleusercontent.com/media/research.google.com/en//archive/chubby-osdi06.pdf | 35 | Coordination service design |
| 20 | ZooKeeper: Wait-free Coordination for Internet-scale Systems (2010): https://www.usenix.org/legacy/event/atc10/tech/full_papers/Hunt.pdf | 35 | Coordination primitives |
| 21 | Sagas, Garcia-Molina and Salem (1987): https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf | 36 | Long lived transactions |
| 22 | Life beyond Distributed Transactions, Pat Helland: https://queue.acm.org/detail.cfm?id=3025012 | 36 | Entities, idempotency, scale |
| 23 | Kafka: a Distributed Messaging System for Log Processing (2011): https://notes.stephenholiday.com/Kafka.pdf | 37 | The log |
| 24 | Spanner: Google's Globally-Distributed Database (2012): https://static.googleusercontent.com/media/research.google.com/en//archive/spanner-osdi2012.pdf | 34 | TrueTime, external consistency |
| 25 | Scaling Memcache at Facebook (2013): https://www.usenix.org/system/files/conference/nsdi13/nsdi13-final170_update.pdf | 30 | Caching at scale, leases, invalidation |
| 26 | Dapper, a Large-Scale Distributed Systems Tracing Infrastructure (2010): https://research.google/pubs/dapper-a-large-scale-distributed-systems-tracing-infrastructure/ | 40 | Distributed tracing origin |
| 27 | Zanzibar: Google's Consistent, Global Authorization System (2019): https://www.usenix.org/conference/atc19/presentation/pang | 41 | ReBAC at scale |
| 28 | TAO: Facebook's Distributed Data Store for the Social Graph (2013): https://www.usenix.org/conference/atc13/technical-sessions/presentation/bronson | 45 | Social graph serving |

## Phase 2 AI (weeks 48 to 51)

| # | Paper | Week | Why |
|---|---|---|---|
| 29 | Attention Is All You Need (2017): https://arxiv.org/abs/1706.03762 + Efficient Memory Management for LLM Serving with PagedAttention (2023): https://arxiv.org/abs/2309.06180 | 48 | Transformers and LLM serving |
| 30 | Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (2020): https://arxiv.org/abs/2005.11401 + HNSW (2016): https://arxiv.org/abs/1603.09320 + Deep Neural Networks for YouTube Recommendations (2016): https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/45530.pdf | 49, 51 | RAG, vector search, recommenders |

## Bonus shelf

- MapReduce (2004): https://static.googleusercontent.com/media/research.google.com/en//archive/mapreduce-osdi04.pdf
- The Google File System (2003): https://static.googleusercontent.com/media/research.google.com/en//archive/gfs-sosp2003.pdf
- Hidden Technical Debt in Machine Learning Systems (2015): https://papers.nips.cc/paper/2015/hash/86df7dcfd896fcaf2674f757a2463eba-Abstract.html
- ReAct: Synergizing Reasoning and Acting in Language Models (2022): https://arxiv.org/abs/2210.03629
- Lost in the Middle (2023): https://arxiv.org/abs/2307.03172
- Maglev: A Fast and Reliable Software Network Load Balancer (2016): https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/
- Distributed reading list (Dan Creswell): https://dancres.github.io/Pages/
