# Week 48: AI Systems 1, LLM Fundamentals for System Designers and the LLM Gateway

> Phase 2: High Level Design | Block J: AI Systems | 12 to 15 hours

## Why this week matters

LLM features are now part of most products, and "design an AI feature / a ChatGPT-like service / an LLM platform" is a standard interview topic. LLMs have unusual system properties: slow (seconds), expensive (per token), non deterministic, rate limited by providers, and capable of failing in ways that are not errors (wrong answers). This week gives you the systems model of LLM inference and the most important piece of AI infrastructure: the LLM gateway.

## Learning outcomes

- Explain tokens, context windows, prefill vs decode, the KV cache, and why output tokens dominate latency.
- Estimate latency (TTFT, time per output token), throughput, and cost for an LLM feature.
- Explain serving optimizations: continuous batching, paged KV cache, quantization, speculative decoding, prompt caching.
- Design an LLM gateway: unified API, routing, fallbacks, streaming, rate limits on tokens, budgets, caching, guardrails, observability, and cost attribution.
- Decide between hosted APIs and self hosting.

## Concepts

### 1. The inference model in one page

- Text is split into **tokens** (roughly 3 to 4 characters of English per token; other scripts like Bengali or Hindi often use more tokens per word, which affects cost and latency for Indian language products).
- **Prefill:** the model processes all input tokens in parallel, building the **KV cache** (keys and values for each layer and token). Compute bound. Determines **time to first token (TTFT)**.
- **Decode:** the model generates output tokens one at a time, each step reading the whole KV cache. Memory bandwidth bound. Determines **time per output token (TPOT)**, also called inter token latency.
- Total latency is roughly `TTFT + output_tokens x TPOT`. A 500 token answer at 20 ms/token is 10 s of decode. **Output length is the main latency lever.**
- **Context window:** max input + output tokens. Long contexts cost more (prefill time and KV cache memory) and models can underuse information in the middle of long contexts ("lost in the middle").

```mermaid
sequenceDiagram
  participant C as Client
  participant G as Gateway
  participant M as Model server
  C->>G: prompt (2,000 tokens)
  G->>M: request
  Note over M: PREFILL: process 2,000 tokens in parallel -> KV cache
  M-->>G: token 1 (TTFT ~ 300-800 ms)
  G-->>C: SSE: token 1
  loop DECODE, one token per step (~10-50 ms each)
    M-->>G: token n
    G-->>C: SSE: token n
  end
  M-->>G: done (usage: input 2000, output 400)
```

### 2. Serving optimizations (what providers and vLLM do)

| Technique | What it does |
|---|---|
| Continuous (in-flight) batching | New requests join the running batch between decode steps, so the GPU stays busy; huge throughput gains over static batching |
| Paged attention (vLLM) | KV cache stored in pages like virtual memory, reducing fragmentation so more concurrent sequences fit |
| Prefix / prompt caching | Reuse the KV cache for repeated prompt prefixes (system prompts, documents): lower TTFT and cost. Providers expose this as cached input pricing |
| Quantization | Lower precision weights (8 bit, 4 bit) to fit bigger models and speed decode, with some quality loss |
| Speculative decoding | A small draft model proposes several tokens; the big model verifies them in one step |
| Tensor/pipeline parallelism | Split a model across GPUs |
| Disaggregated prefill/decode | Separate GPU pools for prefill and decode phases |

Throughput vs latency trade-off: bigger batches mean more tokens per second per GPU but slower tokens per user.

### 3. Estimation for LLM features

```
Feature: AI PR review (ReviewRay style)
Requests:          50k PRs/day -> ~0.6/s avg, peaks 10/s (office hours, monorepo bursts)
Input tokens/req:  diff 6k + context 8k + instructions 1k = 15k tokens
Output tokens/req: 800
Tokens/day:        input 750M, output 40M
Cost/day:          input 750M x (price per 1M input) + output 40M x (price per 1M output)
                   e.g. at $3 / $15 per 1M tokens -> $2,250 + $600 = $2,850/day (prompt caching and smaller models cut this a lot)
Latency:           TTFT ~1-3 s for 15k tokens + 800 x 25 ms = ~20 s decode -> must be async (queue + webhook/comment), not a blocking HTTP call
Provider limits:   check tokens-per-minute (TPM) limits; 10 req/s x 15k = 9M input TPM at peak -> need multiple keys/providers, queueing, or batch APIs
```

Prices and limits change often: always look them up when designing. The method is what matters.

### 4. Patterns for LLM features

- **Streaming** responses over SSE for chat UX; perceived latency is TTFT.
- **Async jobs** for long tasks (reviews, reports, agents): queue + progress events + notification.
- **Structured outputs:** JSON schema / tool calling + validation (zod) + retry with the validation error on failure.
- **Model cascades:** try a small cheap model; escalate to a larger model when confidence is low or validation fails.
- **Caching:** exact cache (hash of model + prompt + params), semantic cache (embedding similarity of the query, risky: only for FAQ-like traffic), provider prompt caching (stable prefix first, variable content last).
- **Batch APIs** for offline workloads (lower price, hours of latency).

### 5. The LLM gateway

![LLM gateway](../assets/images/llm-gateway.png)

Why a gateway: every team calling providers directly leads to leaked keys, no cost visibility, inconsistent retries, no fallbacks, and vendor lock in. The gateway centralizes cross cutting concerns (it is an API gateway + adapter + decorators, weeks 6 and 29).

Responsibilities:

| Concern | Design |
|---|---|
| Unified API | One request/response schema (OpenAI-compatible is the de facto standard); adapters per provider |
| Auth and tenancy | Internal API keys per app/tenant; provider keys never leave the gateway |
| Routing | By task type, model alias (`fast`, `smart`, `cheap`), tenant plan, cost, latency SLO, data residency |
| Fallbacks | Ordered chain across providers/models on errors, timeouts, rate limits (429), with circuit breakers per provider |
| Retries | Only on retryable errors, with backoff and jitter; never retry after partial streaming to the client without care |
| Timeouts | Separate TTFT timeout (for example 10 s) and total timeout; streaming idle timeout |
| Rate limiting | Requests/min AND tokens/min per tenant; estimate input tokens before the call (tokenizer), reconcile actual usage after |
| Budgets | Per tenant daily/monthly spend caps; soft alerts and hard stops |
| Caching | Exact match cache; optional semantic cache; preserve provider prompt caching by stable prompt prefixes |
| Guardrails | PII redaction or tokenization before sending, prompt injection heuristics, output filters (week 50) |
| Observability | Traces with prompt/response (sampled and redacted), tokens in/out, cost, TTFT, TPOT, model, cache hit, fallback used |
| Prompt management | Versioned templates; the app sends template id + variables; enables A/B of prompts |
| Usage ledger | Per request usage records for billing your own customers (exact, append only) |

Streaming through the gateway: proxy SSE chunks as they arrive (do not buffer), count tokens on the fly, record usage from the final chunk, handle client disconnects by aborting the upstream request (saves cost).

```ts
// sketch with the Vercel AI SDK + OpenRouter provider
import { streamText } from 'ai';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';

const openrouter = createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY! });

app.post('/v1/chat', async (c) => {
  const tenant = c.get('tenant');
  const body = ChatRequest.parse(await c.req.json());
  await quotas.reserve(tenant.id, estimateTokens(body));            // TPM + budget check
  const route = router.pick(body.modelAlias, tenant);              // ['primary-model', 'fallback-model']
  const result = await withFallback(route, (modelId, signal) =>
    streamText({ model: openrouter(modelId), messages: body.messages, abortSignal: signal, maxOutputTokens: body.maxTokens }));
  c.req.raw.signal.addEventListener('abort', () => result.abort?.());
  result.usage.then(u => usageLedger.record(tenant.id, route.used, u)); // exact usage after stream ends
  return result.toTextStreamResponse();
});
```

(Check the AI SDK docs for exact current APIs; they evolve quickly.)

### 6. Hosted APIs vs self hosting

| | Hosted APIs (OpenAI, Anthropic, Google, via OpenRouter) | Self hosted open weights (vLLM, TGI, SGLang on GPUs) |
|---|---|---|
| Quality | Frontier models | Good and improving, below frontier for hard tasks |
| Ops | None | GPUs, autoscaling, upgrades |
| Cost | Per token, no idle cost | Fixed GPU cost, cheap at high utilization |
| Data control | Provider policies | Full control, on prem possible |
| Latency | Network + provider load | Tunable, co-located |
| Best for | Most products, spiky traffic | Very high steady volume, privacy constraints, fine tuned small models |

## Drills

1. Estimate TTFT, total latency, and daily cost for: a support chatbot (1M messages/day, 1.5k input, 300 output tokens), a meeting summarizer (50k meetings/day, 20k input, 1k output), an autocomplete feature (10M requests/day, 500 input, 20 output). Decide streaming vs async for each.
2. Design the routing policy for a gateway serving free and paid tenants with two model tiers and two providers.
3. Explain why a semantic cache can return wrong answers and where it is safe.

## POC: Your Own LLM Gateway

### Architecture

```mermaid
flowchart LR
  APPS[Your apps / curl / SDK] --> GW[Gateway: Hono on Bun<br/>OpenAI-compatible /v1/chat/completions]
  GW --> RL[(Redis: RPM/TPM buckets,<br/>budgets, exact cache)]
  GW --> PROV1[OpenRouter]
  GW --> PROV2[Direct provider API]
  GW --> MOCK[Mock provider<br/>latency + 429 + 5xx injection]
  GW --> PG[(Postgres: tenants, keys,<br/>prompt templates, usage ledger)]
  GW --> LF[Langfuse or OTel traces]
```

### Requirements

- OpenAI-compatible endpoint (so existing SDKs work by changing base URL), streaming SSE and non streaming.
- Tenants and hashed API keys (week 41), model aliases, routing table in Postgres.
- Fallback chain with per provider circuit breakers (week 39); mock provider for deterministic failure tests.
- Token aware rate limits (RPM, TPM) and budgets per tenant in Redis; pre-call reservation + post-call reconciliation.
- Exact cache with TTL for non streaming deterministic calls (temperature 0); report cache hit ratio.
- Prompt templates versioned in Postgres; `template_id@version` + variables API.
- PII redaction (emails, phone numbers, Aadhaar-like patterns) on input, reversible tokenization option.
- Usage ledger and a cost report endpoint per tenant per day.
- Tracing to Langfuse (self hosted docker) or OTel with prompt/response sampling and redaction.
- Client disconnect aborts the upstream call (verify with the mock provider counting aborted streams).

### Database design

```sql
CREATE TABLE llm_tenants (
  id              uuid PRIMARY KEY,
  name            text NOT NULL,
  plan            text NOT NULL,
  monthly_budget_minor bigint NOT NULL,
  rpm_limit       int NOT NULL,
  tpm_limit       int NOT NULL
);

CREATE TABLE llm_routes (
  alias        text NOT NULL,                       -- 'smart', 'fast', 'cheap'
  plan         text NOT NULL,
  priority     int NOT NULL,                        -- fallback order
  provider     text NOT NULL,
  model_id     text NOT NULL,
  input_price_per_mtok_minor  bigint NOT NULL,
  output_price_per_mtok_minor bigint NOT NULL,
  PRIMARY KEY (alias, plan, priority)
);

CREATE TABLE prompt_templates (
  id         text NOT NULL,
  version    int NOT NULL,
  template   text NOT NULL,
  variables  jsonb NOT NULL,                        -- schema of required variables
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);

CREATE TABLE llm_usage (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       uuid NOT NULL,
  request_id      text NOT NULL UNIQUE,
  alias           text NOT NULL,
  provider        text NOT NULL,
  model_id        text NOT NULL,
  input_tokens    int NOT NULL,
  cached_input_tokens int NOT NULL DEFAULT 0,
  output_tokens   int NOT NULL,
  cost_micro      bigint NOT NULL,                  -- micro currency units for precision
  ttft_ms         int,
  total_ms        int,
  fallback_used   boolean NOT NULL DEFAULT false,
  cache_hit       boolean NOT NULL DEFAULT false,
  status          text NOT NULL,
  at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON llm_usage (tenant_id, at DESC);
```

### Acceptance criteria

- [ ] The official OpenAI JS SDK works against your gateway by changing `baseURL`.
- [ ] Primary provider returning 429/5xx: requests transparently fall back; circuit opens and closes correctly (test with the mock).
- [ ] A tenant over its TPM limit gets 429 with `Retry-After`; budget exhaustion blocks further calls.
- [ ] Streaming: first byte to client within 50 ms of the first upstream token; disconnect aborts upstream.
- [ ] Daily cost report matches the sum of the usage ledger.

### Stretch goals

- Self host a small open weights model with vLLM or Ollama as a third provider and compare TTFT/TPOT.
- Semantic cache with embeddings and a similarity threshold, evaluated on a paraphrase set for false hits.

## Interview questions

1. Why is LLM latency dominated by output tokens? How do you reduce perceived latency?
2. Design an LLM gateway for a company with 20 teams using 3 providers.
3. How do you rate limit LLM usage fairly across tenants?
4. How do you estimate and control LLM costs?
5. Hosted API or self hosted model: how do you decide?
6. What is the KV cache, and how does prompt caching reduce cost?

## Common mistakes

- Blocking HTTP requests for 30 second generations.
- Rate limiting by requests only (one request can be 100k tokens).
- Logging full prompts with PII.
- No fallback when a provider has an outage.
- Putting variable content before stable instructions (kills prompt caching).

## Rabbit hole

**Core**
- Chip Huyen, Building A Generative AI Platform: https://huyenchip.com/2024/07/25/genai-platform.html
- Anyscale, How continuous batching enables 23x throughput in LLM inference: https://www.anyscale.com/blog/continuous-batching-llm-inference
- Vercel AI SDK docs: https://ai-sdk.dev/docs
- OpenRouter docs: https://openrouter.ai/docs

**Go deeper**
- Efficient Memory Management for LLM Serving with PagedAttention, vLLM (paper): https://arxiv.org/abs/2309.06180
- Attention Is All You Need (paper): https://arxiv.org/abs/1706.03762
- Lost in the Middle: How Language Models Use Long Contexts (paper): https://arxiv.org/abs/2307.03172
- vLLM project: https://github.com/vllm-project/vllm
- LiteLLM proxy (open source gateway, compare with yours): https://github.com/BerriAI/litellm
- Langfuse docs (LLM observability): https://langfuse.com/docs
- AI Engineering, Chip Huyen (book)

**Watch**
- Andrej Karpathy, Intro to Large Language Models (video): https://www.youtube.com/watch?v=zjkBMFhNj_g
- Andrej Karpathy, Let's build GPT: from scratch, in code (video): https://www.youtube.com/watch?v=kCc8FmEb1nY

## Done checklist

- [ ] Three LLM feature estimates
- [ ] Gateway with routing, fallbacks, token limits, budgets, cache, tracing
- [ ] Journal entry written
