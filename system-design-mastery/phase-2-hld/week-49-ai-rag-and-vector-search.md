# Week 49: AI Systems 2, Retrieval Augmented Generation and Vector Search

> Phase 2: High Level Design | Block J: AI Systems | 12 to 15 hours

## Why this week matters

RAG is the most common production LLM architecture: answer questions grounded in your own data (docs, code, tickets, PDFs) with citations, without fine tuning. Designing it well is a real systems problem: ingestion pipelines, chunking, embeddings, vector indexes, hybrid retrieval, reranking, permissions, freshness, latency, cost, and above all evaluation. "Design a RAG system for company documents" is a top AI system design question.

## Learning outcomes

- Explain embeddings, similarity metrics, and approximate nearest neighbour (ANN) indexes (HNSW, IVF, PQ) with their recall/latency/memory trade-offs.
- Design ingestion: parsing, cleaning, chunking strategies, metadata, deduplication, incremental updates, deletes.
- Build hybrid retrieval (BM25 + vectors) with reciprocal rank fusion, metadata filtering, and reranking.
- Handle multi tenancy and document level permissions in retrieval.
- Evaluate retrieval (recall@k, MRR, nDCG) and generation (faithfulness, relevance, citation accuracy) with golden datasets and LLM-as-judge.

## Concepts

### 1. Architecture

![RAG pipeline](../assets/images/rag-pipeline.png)

Two pipelines:
- **Offline ingestion:** sources -> parse -> clean -> chunk -> enrich (metadata, optional contextual summaries) -> embed (batched) -> index (vector + keyword + metadata store).
- **Online query:** question -> (rewrite) -> retrieve (hybrid, filtered by permissions) -> fuse -> rerank -> build prompt with top chunks -> generate with citations -> log for evaluation.

### 2. Embeddings

- An embedding model maps text to a vector (for example 384 to 3,072 dimensions) where semantic similarity is geometric closeness.
- Similarity: cosine (most common), dot product (same as cosine for normalized vectors), Euclidean.
- Choices: hosted (OpenAI, Cohere, Voyage, Google) vs open (BGE, E5, GTE, nomic) via sentence-transformers or a serving endpoint. Compare on your domain, not only leaderboards (MTEB).
- Store the **model name and version** with every vector: changing models means re-embedding everything (plan for it: dual write to a new index, backfill, switch).
- Storage math: 10M chunks x 1,024 dims x 4 bytes = 41 GB of raw float32 vectors, before index overhead. Quantization (int8, binary) and dimension reduction (Matryoshka embeddings) cut this a lot.

### 3. ANN indexes

| Index | Idea | Pros | Cons |
|---|---|---|---|
| Flat (exact) | Compare with every vector | Perfect recall | O(n), fine up to ~100k vectors |
| IVF (inverted file) | Cluster vectors (k-means), search only nearest clusters (`nprobe`) | Memory efficient, fast build | Recall depends on nprobe; needs training on data |
| HNSW | Multi layer proximity graph; greedy search from top layer down | Excellent recall/latency, incremental inserts | Memory heavy, slow to build, deletes are tricky |
| PQ (product quantization) | Compress vectors into codes | Huge memory savings | Lower recall; often combined (IVF-PQ) |
| DiskANN | Graph index on SSD | Billion scale on one machine | Complexity |

HNSW knobs: `M` (links per node, memory and recall), `ef_construction` (build quality), `ef_search` (query recall vs latency).

pgvector:

```sql
CREATE EXTENSION vector;
CREATE TABLE chunks (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL,
  doc_id       uuid NOT NULL,
  ordinal      int NOT NULL,
  content      text NOT NULL,
  heading_path text,                                  -- "Guide > Install > Linux"
  embedding    vector(1024) NOT NULL,
  embed_model  text NOT NULL,
  tsv          tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  acl          text[] NOT NULL,                       -- groups allowed to read
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_id, ordinal)
);
CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);
CREATE INDEX ON chunks USING gin (tsv);
CREATE INDEX ON chunks (tenant_id, doc_id);

SET hnsw.ef_search = 100;
SELECT id, content, 1 - (embedding <=> $1) AS score
FROM chunks
WHERE tenant_id = $2 AND acl && $3                    -- filtered ANN: watch recall with selective filters
ORDER BY embedding <=> $1
LIMIT 50;
```

Filtering pitfall: ANN index returns top K, then filters remove most of them (post filtering) and you get few results. Solutions: iterative scans (pgvector 0.8+ supports iterative index scans), partition indexes per tenant, pre filtering engines (Qdrant, Weaviate, Pinecone namespaces/metadata filters), or separate indexes for big tenants.

pgvector vs managed vector DBs (Pinecone, Qdrant, Weaviate, Milvus): start with pgvector (one database, transactions, joins with permissions, good to ~10M vectors per node with tuning); move to a dedicated vector DB for very large scale, heavy filtering, or serverless scaling needs.

### 4. Chunking

| Strategy | Notes |
|---|---|
| Fixed size with overlap (for example 500 tokens, 50 overlap) | Simple baseline, breaks semantic units |
| Structure aware (by headings, paragraphs, code functions, table rows) | Best default for docs and code |
| Recursive splitting (paragraph -> sentence -> word until size fits) | Good general purpose |
| Semantic chunking (split where embedding similarity drops) | Sometimes better, costlier |
| Parent-child (small chunks for retrieval, return the larger parent section for context) | Precise retrieval + enough context |
| Contextual retrieval (prepend an LLM written one-line context of the document to each chunk before embedding and BM25) | Notable retrieval gains at ingestion cost |

Always keep metadata: source, title, heading path, URL, timestamps, author, permissions, language, code language, line numbers (for citations).

### 5. Hybrid retrieval and fusion

Vectors capture meaning but miss exact tokens (error codes, function names, SKUs). BM25 catches exact terms but misses paraphrases. Use both and fuse with **Reciprocal Rank Fusion**:

```ts
// RRF: score(d) = sum over lists of 1 / (k + rank_in_list(d)), k ~ 60
export function rrf(lists: string[][], k = 60): string[] {
  const score = new Map<string, number>();
  for (const list of lists) list.forEach((id, i) => score.set(id, (score.get(id) ?? 0) + 1 / (k + i + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
```

### 6. Reranking and query processing

- **Rerankers** (cross encoders: Cohere Rerank, BGE reranker, Voyage, or an LLM as reranker) score (query, chunk) pairs jointly; much more accurate than embedding similarity but slower: rerank the top 30 to 100 into the final top 5 to 10.
- **Query rewriting:** resolve conversation context ("what about its pricing?" -> "pricing of ShipFlow AI"), expand acronyms, split multi part questions (multi query), HyDE (embed a hypothetical answer).
- **Routing:** decide whether to retrieve at all, and from which index (code vs docs vs tickets).

### 7. Generation with citations

- Prompt: instructions (answer only from sources, say "I don't know" otherwise, cite as [n]), then numbered sources, then the question.
- Validate citations: every cited [n] must exist; optionally check that the cited chunk supports the sentence (faithfulness check with a small model).
- Token budget: chunks x chunk size + instructions + answer must fit; order sources by relevance (put the best at the start or end, not buried in the middle).

### 8. Freshness, updates, deletes, permissions

- Incremental ingestion: content hash per document and per chunk; re-embed only changed chunks; tombstone deleted docs immediately (a deleted HR doc must never be retrieved again).
- Event driven ingestion: source webhooks (GitHub push, Notion updates) -> queue -> ingestion workers (BullMQ/Inngest with concurrency and rate limits for embedding APIs).
- Permissions: enforce at retrieval time (ACL filters), not by trusting the LLM to hide things. Mirror source permissions (sync groups), and re-check on access for sensitive sources.
- Multi tenancy: tenant id filter on every query, or namespace/index per tenant.

### 9. Evaluation (the part most teams skip)

| Layer | Metric | How |
|---|---|---|
| Retrieval | Recall@k, MRR, nDCG | Golden set of (question, relevant chunk ids), created by hand or LLM generated then human checked |
| Generation | Faithfulness (claims supported by sources), answer relevance, citation precision | LLM-as-judge with rubrics, spot checked by humans |
| End to end | Task success, thumbs up rate, escalation rate | Online feedback |
| System | Latency per stage, cost per query, cache hit rate | Traces |

Run evals in CI when you change chunking, models, prompts, or retrieval parameters; track regressions like tests. Start with 50 to 100 good golden questions; that beats 10,000 random ones.

### 10. Latency budget example (target p95 under 3 s to first token)

| Stage | Budget |
|---|---|
| Query rewrite (small model) | 300 ms |
| Embed query | 50 ms |
| Hybrid retrieval (parallel vector + BM25) | 80 ms |
| Rerank top 50 | 200 ms |
| Prompt build | 10 ms |
| LLM TTFT (5k token prompt) | 800 ms to 1.5 s |

## Drills

1. Design RAG for a 2M page internal wiki with per team permissions: ingestion, storage size estimate, retrieval, evaluation plan.
2. Compute memory for HNSW over 50M vectors of 768 dims (float32 vectors + about M x 2 x 4 bytes of links per vector at M=16), and how int8 quantization changes it.
3. Write 20 golden questions with expected source chunks for this curriculum pack.

## POC: Production Style RAG over This Curriculum and Your Repos

### Architecture

```mermaid
flowchart LR
  SRC[Sources: this Markdown pack,<br/>your GitHub repos via API,<br/>PDF notes] --> ING[Ingestion workers<br/>BullMQ/Inngest]
  ING --> PARSE[Parse: markdown AST,<br/>code by function,<br/>PDF text]
  PARSE --> CHUNK[Structure aware chunking<br/>+ contextual header]
  CHUNK --> EMB[Batch embeddings<br/>via gateway week 48]
  EMB --> PGV[(Postgres + pgvector + tsvector)]
  Q[Question] --> API[RAG API] --> RW[Rewrite] --> HY[Hybrid retrieve + RRF] --> RR[Rerank] --> GEN[Generate w/ citations<br/>stream SSE] --> UI[Chat UI]
  API --> EVAL[(Eval runs + traces)]
```

### Requirements

- Ingest this entire curriculum folder (heading aware chunks; code blocks kept whole) and at least two of your GitHub repos (functions/classes as chunks with file path and line ranges).
- Incremental re-ingestion on content hash change; deletes propagate.
- Hybrid retrieval with RRF; reranker (hosted or local BGE reranker); parent-child expansion for markdown sections.
- Answers stream with clickable citations (file + heading or line range).
- Per source ACL demo: a "private" repo only visible to one API key.
- Evaluation harness: 50 golden questions (from the drill + more), metrics: recall@5, recall@10, MRR for retrieval; faithfulness and citation precision via LLM-as-judge; run as `bun run eval` producing a report table; compare 4 configs: vector only, BM25 only, hybrid, hybrid + rerank; and 2 chunk sizes.
- Optional: try Pinecone (your preferred managed store) as an alternative backend behind a `VectorStore` port and compare latency and cost.

### Acceptance criteria

- [ ] Eval report shows hybrid + rerank beating vector only on recall@5 (or explain if not).
- [ ] Asking about a deleted document returns "I don't know", not stale content.
- [ ] The private repo never appears in answers for other keys (test).
- [ ] p95 time to first token under 3 s locally with a hosted LLM.
- [ ] Every answer sentence that cites [n] maps to an existing source.

### Stretch goals

- Contextual retrieval (LLM generated chunk context) and measure the gain.
- Agentic retrieval (the model decides to search again with a refined query) as a bridge to week 50.

## Interview questions

1. Design a RAG system for a company's internal documents with permissions.
2. How do vector indexes like HNSW work? What are the trade-offs vs IVF?
3. Why hybrid search? How do you combine scores from BM25 and vectors?
4. How do you evaluate a RAG system?
5. How do you keep the index fresh and handle deletions?
6. How do you reduce hallucinations and enforce citations?

## Common mistakes

- No evaluation set, so every change is a guess.
- Fixed size chunking that splits code functions and tables in half.
- Relying on the LLM to respect permissions.
- Forgetting embedding model versioning.
- Stuffing 50 chunks into the prompt instead of reranking to the best few.

## Rabbit hole

**Core**
- Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks (paper): https://arxiv.org/abs/2005.11401
- Anthropic, Introducing Contextual Retrieval: https://www.anthropic.com/news/contextual-retrieval
- pgvector README: https://github.com/pgvector/pgvector
- Hamel Husain, Your AI Product Needs Evals: https://hamel.dev/blog/posts/evals/

**Go deeper**
- HNSW (paper): https://arxiv.org/abs/1603.09320
- Pinecone Learn (vector search series, FAISS, HNSW explained): https://www.pinecone.io/learn/
- FAISS: https://github.com/facebookresearch/faiss
- Reciprocal Rank Fusion (paper): https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf
- MTEB leaderboard: https://huggingface.co/spaces/mteb/leaderboard
- Ragas (RAG evaluation): https://docs.ragas.io
- Eugene Yan, Patterns for Building LLM-based Systems and Products: https://eugeneyan.com/writing/llm-patterns/
- What We Learned from a Year of Building with LLMs: https://applied-llms.org

**Watch**
- Jerry Liu and others on production RAG; search "advanced RAG techniques" talks from AI Engineer conferences (video): https://www.youtube.com/@aiDotEngineer

## Done checklist

- [ ] Wiki RAG design and HNSW memory drills
- [ ] 50 question golden set
- [ ] RAG POC with hybrid retrieval, rerank, citations, ACLs, and an eval report comparing configs
- [ ] Journal entry written
