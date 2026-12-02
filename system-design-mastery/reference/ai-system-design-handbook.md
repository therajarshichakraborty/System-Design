# AI System Design Handbook

A consolidated reference for weeks 48 to 51: mental models, reference architectures, design checklists, metrics, and 15 AI system design problems with key ideas.

## 1. Mental model: what makes AI systems different

| Property | Consequence for design |
|---|---|
| Slow (seconds) | Streaming, async jobs, progress UX, timeouts per stage |
| Expensive per call (tokens) | Budgets, caching, model routing, smaller models first, batch APIs |
| Non deterministic | Evals instead of unit tests alone, retries with validation, temperature control |
| Fails silently (wrong but fluent) | Grounding, citations, verification steps, human review for high stakes |
| Provider limits (RPM, TPM) | Queues, token aware rate limiting, multiple providers |
| Reads untrusted text | Prompt injection defences, least privilege tools |
| Data sensitivity | Redaction, retention, tenant isolation, provider data policies |
| Rapidly changing models | Abstraction (gateway), prompt/model versioning, eval regression suites |

## 2. Reference architecture (AI feature in a SaaS)

```mermaid
flowchart TB
  UI[Product UI] --> API[Product API]
  API -->|interactive, stream| GW[LLM gateway]
  API -->|long tasks| Q[(Queue / durable workflows)]
  Q --> ORCH[Workflow or agent runner]
  ORCH --> GW
  ORCH --> TOOLS[Tools / MCP servers]
  API --> RET[Retrieval service]
  ORCH --> RET
  RET --> VDB[(Vector + keyword index)]
  ING[Ingestion pipeline] --> VDB
  GW --> PROVIDERS[Model providers / self hosted]
  GW --> OBS[(Traces, usage ledger, evals)]
  EVALS[Offline eval suites in CI] --> OBS
```

![LLM gateway](../assets/images/llm-gateway.png)

## 3. Latency and cost math

- Latency is about `queue wait + retrieval + TTFT + output_tokens x TPOT + post processing`.
- Cost per request = `input_tokens x input_price + output_tokens x output_price` (minus cached input discounts) + embeddings + reranking + infra.
- Cost per **successful task** is the real metric (failed attempts and retries count).

Levers, in order of impact:
1. Avoid the call (cache, rules, smaller deterministic code paths).
2. Use a smaller model (routing, cascades).
3. Shorten output (instructions, structured outputs, max tokens).
4. Shorten input (better retrieval, fewer chunks, summaries, trimming tool outputs).
5. Prompt caching (stable prefix first).
6. Batch APIs for offline work.
7. Self hosting at high steady volume.

## 4. RAG checklist (week 49)

- [ ] Sources inventoried with owners, update frequency, permissions.
- [ ] Parsing quality checked (tables, code, PDFs).
- [ ] Structure aware chunking with metadata and citations info.
- [ ] Embedding model chosen on your data; versioned; re-embed plan.
- [ ] Hybrid retrieval (BM25 + vectors) with RRF; reranker on top N.
- [ ] Permission filters at retrieval time; tenant isolation.
- [ ] Incremental updates and immediate deletes.
- [ ] Prompt: grounded answers only, "I don't know" allowed, citations required and validated.
- [ ] Golden set with retrieval and generation metrics; CI regression.
- [ ] Latency budget per stage; caching of embeddings and frequent queries.

![RAG pipeline](../assets/images/rag-pipeline.png)

## 5. Agent checklist (week 50)

- [ ] Simplest pattern chosen (single call < chain < routing < orchestrator < agent).
- [ ] Tools: few, well described, validated schemas, concise outputs, read vs write separated.
- [ ] Write/irreversible actions require approval or strict policy.
- [ ] Least privilege credentials per user/tenant.
- [ ] Step cap, token budget, wall clock timeout.
- [ ] Durable execution with checkpoints; idempotent tools.
- [ ] Prompt injection defences (lethal trifecta analysis), output filtering.
- [ ] Trajectory logs; evals for outcome and trajectory; online monitoring.

![Agent loop](../assets/images/agent-loop.png)

## 6. ML system checklist (week 51)

- [ ] Business goal -> ML task -> offline and online metrics + guardrails.
- [ ] Baseline defined and measured.
- [ ] Labels defined (windows), leakage checked, time based splits.
- [ ] Feature store or shared feature definitions (no training/serving skew).
- [ ] Serving mode chosen (batch, online, streaming, hybrid) from latency and freshness needs.
- [ ] Model registry, versioning, shadow/canary rollout.
- [ ] Monitoring: drift, feature freshness, quality on delayed labels, latency, cost.
- [ ] A/B test plan with sample size and guardrails; impression logging.

![Recsys funnel](../assets/images/recsys-funnel.png)

## 7. Metrics catalogue

| Area | Metrics |
|---|---|
| LLM serving | TTFT, TPOT/ITL, tokens/s, requests/s, error rate, 429 rate, cache hit rate, cost/request |
| Retrieval | Recall@k, precision@k, MRR, nDCG, retrieval latency |
| Generation | Faithfulness/groundedness, answer relevance, citation precision, format validity, refusal correctness |
| Agents | Task success rate, steps per task, tool error rate, approval rate, cost per task, safety incidents |
| Recsys | CTR, conversion, watch time, diversity, coverage, novelty, calibration |
| Classification/fraud | Precision, recall, F1, AUC-PR (imbalanced), false positive cost |
| Forecasting | MAE, RMSE, MAPE by horizon, bias |
| Business | Retention, revenue per user, support deflection, time saved |

## 8. Guardrails map

| Layer | Guardrail |
|---|---|
| Input | Auth, rate limits, size limits, PII redaction, moderation, injection heuristics, untrusted content tagging |
| Retrieval | Permission filters, source allowlists, freshness checks |
| Model | System prompt policies, structured outputs, low temperature for tools |
| Tools | Schemas, allowlists, least privilege, approvals, sandboxing, idempotency |
| Output | Schema validation, groundedness checks, secret and PII scanning, link allowlists, moderation |
| Operations | Budgets, kill switches per feature, audit logs, incident playbooks |

## 9. Fifteen AI system design problems

| # | Problem | Key ideas |
|---|---|---|
| 1 | ChatGPT-like assistant | Streaming SSE, conversation store (per user, paginated), context management (summaries), gateway, quotas per plan, GPU serving if self hosted (continuous batching), safety layers |
| 2 | LLM gateway for a company | Unified API, routing, fallbacks, token rate limits, budgets, caching, observability, prompt registry |
| 3 | Enterprise RAG (docs, tickets, code) | Connectors, ACL sync, hybrid retrieval, rerank, citations, evals, freshness |
| 4 | AI code review (ReviewRay) | Webhooks, coalescing, triage model, repo context (symbols + RAG), budgets, comment precision evals, rate limits |
| 5 | Customer support agent | Routing, RAG over help center, tools (order lookup, refunds with approval), handoff to humans, deflection metrics |
| 6 | AI meeting summarizer | Audio upload, speech to text, diarization, long context chunked summarization, async jobs, action item extraction |
| 7 | Text to SQL analytics assistant | Schema retrieval, query validation (read only role, row limits), execution sandbox, result explanation, evals on golden queries |
| 8 | Semantic search for e-commerce | Hybrid search, query understanding, rerank with business signals, latency under 100 ms (no LLM in hot path, or small one) |
| 9 | Content moderation pipeline | Multi stage classifiers (cheap first), human review queues, appeals, precision/recall trade-offs by category |
| 10 | Recommendation feed | Two tower candidates, ranker, re-ranker, feature store, exploration, A/B |
| 11 | Fraud detection for payments | Streaming features, rules + model, sub 100 ms scoring, feedback delay, analyst tooling |
| 12 | Personalized notifications (send time optimization) | Propensity models, frequency caps, bandits, holdouts |
| 13 | Image generation service | GPU queueing, priority tiers, job status, safety filters, CDN for outputs, cost per image |
| 14 | Coding agent platform | Sandboxed execution (containers/microVMs), repo checkout, tools, long running durable runs, approvals for pushes |
| 15 | Weather/demand forecasting service | Ingestion of observations, backtesting, batch inference per region, cached serving, drift monitoring by season |

For each, practice: requirements, estimates (tokens and cost!), architecture, data model, deep dives (latency budget, cost, quality/evals, safety), failure modes.

## 10. Sample estimate: assistant at scale

```
DAU 5M, 10 messages/day -> 50M messages/day -> ~580/s avg, ~2k/s peak
Tokens/message: input 2k (history + system), output 400
Daily tokens: input 100B, output 20B
Self hosted: if one GPU node serves ~3k output tokens/s at acceptable latency (depends heavily on model and hardware)
-> peak output 2k/s x 400 = 800k tokens/s -> ~270 nodes at peak -> autoscaling, multi region, caching, smaller models for simple turns
Hosted: multiply by current prices; compare; consider mixing (small self hosted + frontier API for hard cases)
```

## 11. Resources

- Chip Huyen, AI Engineering (book) and blog: https://huyenchip.com/blog/
- Anthropic, Building effective agents: https://www.anthropic.com/engineering/building-effective-agents
- Eugene Yan, Patterns for Building LLM-based Systems: https://eugeneyan.com/writing/llm-patterns/
- Applied LLMs (What we learned from a year of building with LLMs): https://applied-llms.org
- Hamel Husain on evals: https://hamel.dev/blog/posts/evals/
- OWASP Top 10 for LLM Applications: https://genai.owasp.org/llm-top-10/
- Model Context Protocol: https://modelcontextprotocol.io
- vLLM: https://github.com/vllm-project/vllm
- Designing Machine Learning Systems, Chip Huyen (book)
