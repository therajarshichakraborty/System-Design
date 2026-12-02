# Week 51: AI Systems 4, ML System Design, Recommendation Systems, and Model Serving

> Phase 2: High Level Design | Block J: AI Systems | 12 to 15 hours

## Why this week matters

Before LLMs, "AI system design" meant ML systems: recommendations, ranking, fraud detection, forecasting, search ranking. Those are still the systems behind every feed, marketplace, and ad platform, and ML system design interviews ask exactly them. You also have a research background in forecasting (LSTM, ARIMA), so this week connects that to production: features, training pipelines, serving, monitoring, and experiments.

## Learning outcomes

- Apply an ML system design framework: problem framing, metrics, data, features, model, serving, monitoring, iteration.
- Explain feature stores (online/offline), point in time correctness, and training/serving skew.
- Design a two stage (or multi stage) recommender: candidate generation, ranking, re-ranking; handle cold start and feedback loops.
- Compare batch vs online inference; serve models with low latency (ONNX, model servers, caching).
- Monitor data and concept drift; run A/B tests with correct statistics and guardrail metrics.

## Concepts

### 1. ML system design framework

```mermaid
flowchart LR
  P[1. Frame the problem<br/>business goal -> ML task] --> M[2. Metrics<br/>offline + online + guardrails]
  M --> D[3. Data<br/>sources, labels, volume,<br/>leakage risks]
  D --> F[4. Features<br/>user, item, context,<br/>cross features]
  F --> MO[5. Model<br/>baseline first]
  MO --> S[6. Serving<br/>batch vs online,<br/>latency budget]
  S --> MON[7. Monitoring<br/>drift, quality, cost]
  MON --> EXP[8. Experiments<br/>A/B, iterate]
  EXP --> P
```

Framing example: "increase watch time" -> rank videos by predicted probability of a long watch for this user in this context. Offline metrics: AUC, log loss, nDCG@10, recall@k. Online metrics: watch time per session, retention. Guardrails: latency, diversity, creator fairness, reports of harmful content.

**Always start with a baseline** (popularity, recency, simple heuristics, logistic regression). Many ML projects fail because the baseline was never beaten or never measured.

### 2. Data and features

- **Labels:** explicit (ratings) vs implicit (clicks, watch time, purchases); define windows (clicked within 30 minutes of impression).
- **Leakage:** features that would not be known at prediction time (future data). Use **point in time joins**: for each training example at time t, join feature values as of t.
- **Feature types:** user (history embeddings, demographics, activity counts), item (category, age, popularity, embeddings), context (time, device, location), cross (user-category affinity).
- **Feature store:**
  - **Offline store** (warehouse/lake: Parquet, BigQuery, ClickHouse) for training with point in time correctness.
  - **Online store** (Redis, DynamoDB) with latest feature values for serving at low latency.
  - **Same feature definitions** compute both, avoiding **training/serving skew** (a feature computed differently in Python training and TS serving code is a classic silent bug).
  - Streaming features (counts in the last 10 minutes) via stream processors (Kafka + Flink, or simpler consumers).

### 3. Recommendation systems: the funnel

![Recsys funnel](../assets/images/recsys-funnel.png)

| Stage | Input -> output | Methods | Latency budget |
|---|---|---|---|
| Candidate generation | Millions -> ~1,000 | Two tower embeddings + ANN (week 49 indexes!), collaborative filtering (matrix factorization), item to item co-occurrence, follows, trending, geo | 20 to 50 ms |
| Ranking | ~1,000 -> ~100 scored | GBDT (LightGBM/XGBoost) or deep models with rich features, multi task (click, like, watch time) | 30 to 80 ms |
| Re-ranking | ~100 -> ~20 | Diversity (MMR), freshness, business rules, dedupe, filtering seen/blocked items, ads insertion | 5 to 10 ms |

**Two tower model:** a user tower and an item tower produce embeddings; trained so that dot product predicts interaction. Item embeddings are precomputed and indexed in ANN; the user embedding is computed at request time; ANN finds candidate items. This scales to billions of items.

**Cold start:** new users (onboarding questions, popular in region, quick exploration), new items (content based features, boost with exploration budget).

**Exploration vs exploitation:** epsilon greedy or contextual bandits (Thompson sampling) so the system keeps learning about items it would otherwise never show.

**Feedback loops and biases:** position bias (top items get clicked because they are on top: log positions, use inverse propensity weighting), popularity bias (rich get richer), filter bubbles. Log **impressions**, not only clicks, so you know what was shown and not clicked.

### 4. Serving

| Mode | How | When |
|---|---|---|
| Batch inference | Precompute predictions daily/hourly for all users or entities, store in a KV store | Daily recommendations emails, weather forecasts per city, slow changing scores |
| Online inference | Compute at request time with fresh features | Feed ranking, fraud scoring at checkout, search ranking |
| Streaming inference | Score events as they arrive | Fraud on transactions, anomaly detection |
| Hybrid | Precompute candidates in batch, rank online | Most recommenders |

Serving infrastructure:
- Export models to **ONNX** and serve via ONNX Runtime (has Node bindings: serve directly from your TS service for small models), or a model server (Triton, TorchServe, BentoML, Ray Serve, KServe) behind an internal API.
- Batch requests to the model (score 1,000 candidates in one call), cache predictions where possible, use CPU for GBDTs and GPUs for big deep models/LLMs.
- **Model registry** (MLflow) with versioning, lineage (which data and code), and staged rollouts (shadow -> canary -> full).

### 5. Monitoring ML in production

- **Data drift:** input feature distributions shift (PSI, KL divergence, KS tests per feature).
- **Concept drift:** relationship between features and labels changes (fraud patterns evolve, seasonality: monsoon changes weather patterns your forecasting model learned).
- **Prediction drift:** output distribution changes.
- **Quality:** delayed labels arrive later; track online metrics and offline metrics on recent data.
- **Operational:** latency, error rate, feature freshness (stale features are a silent killer), cost.
- Retraining: scheduled (weekly) or triggered by drift; always evaluate against the current model before promotion.

### 6. Experiments (A/B testing)

- Randomize by user (hash of user id + experiment id) for consistency; log exposure.
- Define the **primary metric**, **guardrail metrics** (latency, crashes, revenue), and **minimum detectable effect** before starting; compute sample size (power analysis).
- Run full weeks (weekly seasonality); do not peek and stop early (or use sequential testing methods).
- Watch for novelty effects, network effects (marketplaces: interference between groups; use switchback or cluster randomization), and Simpson's paradox across segments.

```ts
// deterministic assignment
import { createHash } from 'node:crypto';
export function variant(userId: string, experiment: string, split = [50, 50]): number {
  const h = createHash('sha256').update(`${experiment}:${userId}`).digest().readUInt32BE(0) % 100;
  let acc = 0;
  for (let i = 0; i < split.length; i++) { acc += split[i]!; if (h < acc) return i; }
  return split.length - 1;
}
```

### 7. Forecasting systems (bridge to your research)

Designing a production weather (or demand) forecasting service:
- Ingest observations (stations, satellites, APIs) into a time series store; quality checks for missing/outlier readings.
- Train per region or global models (LSTM, ARIMA baselines, gradient boosting with lag features); backtesting with rolling origin evaluation, never random splits for time series.
- **Batch inference** every hour per grid cell or city; store forecasts in Postgres/Timescale or a KV store; serve via cached API with `Cache-Control` per forecast run.
- Monitor forecast error (MAE/RMSE by horizon) as observations arrive; alert on degradation; retrain on drift (seasonal shifts).

### 8. Where LLMs fit

LLMs now appear inside classic ML systems: generating item embeddings and features from text, explaining recommendations, zero shot classification for cold start, and as rerankers. Their cost/latency usually keeps them out of the per request hot path for high QPS ranking; use them offline or in later, smaller stages.

## Drills

1. Timed 45 minute ML design mock: "Design YouTube recommendations" (framework steps 1 to 8).
2. Timed: "Design fraud detection for UPI payments" (streaming features, latency budget, class imbalance, feedback delay).
3. Compute the sample size for detecting a 2% relative lift on a 10% click through rate with 80% power at 5% significance (use an online calculator, then explain the inputs).

## POC: Two Stage Recommender + Feature Store + Experiment Harness

### Problem

Build "recommended items" for a dataset: MovieLens (classic and easy) or your own domain (GitHub repos from stars data, ShipFlow tasks). Train in Python (you know TensorFlow; PyTorch or LightGBM also fine), serve in TypeScript.

### Architecture

```mermaid
flowchart LR
  subgraph OFF["Offline (Python)"]
    DATA[(Interactions + items<br/>Parquet / DuckDB)] --> FE[Feature pipelines<br/>point-in-time joins]
    FE --> TT[Train two tower or MF<br/>-> item embeddings]
    FE --> RK[Train ranker<br/>LightGBM -> ONNX]
    TT --> IDX[Build ANN index<br/>pgvector / FAISS]
    RK --> REG[(Model registry:<br/>versions + metrics)]
  end
  subgraph ON["Online (Bun + TS)"]
    REQ[GET /recs?user=] --> CG[Candidate gen:<br/>ANN + popular + recent]
    CG --> FS[(Online features<br/>Redis)]
    FS --> SC[Ranker via onnxruntime-node]
    SC --> RR[Re-rank: diversity MMR,<br/>filter seen]
    RR --> RESP[Response + impression log]
  end
  RESP --> LOG[(Impressions / clicks<br/>Redpanda -> DuckDB)]
  LOG --> DATA
  AB[Experiment service<br/>hash assignment] --> REQ
```

### Requirements

- Baseline: popularity (overall and per genre/category); measure offline recall@20 and nDCG@10 with a time based split.
- Candidate generation: matrix factorization or two tower embeddings + ANN (pgvector HNSW from week 49) + popular + "because you liked X" item to item.
- Ranker: LightGBM with user, item, and cross features; export to ONNX; score in TS with `onnxruntime-node`.
- Feature store: offline features computed with point in time correctness (DuckDB SQL is great for this); online features materialized to Redis with a freshness timestamp; a skew check comparing online vs offline values for a sample of users.
- Re-ranking with MMR diversity and filtering of already seen items.
- Serving latency p99 under 50 ms for 500 candidates.
- Experiment harness: deterministic assignment, exposure logging, a simulated user model (synthetic click behaviour) to run an A/B between baseline and the two stage model; compute CTR difference with confidence intervals.
- Drift monitor: PSI on 5 key features between training data and the last day of serving logs.

### Database design (online side)

```sql
CREATE TABLE item_embeddings (
  item_id     bigint PRIMARY KEY,
  model_ver   text NOT NULL,
  embedding   vector(64) NOT NULL
);
CREATE INDEX ON item_embeddings USING hnsw (embedding vector_ip_ops);

CREATE TABLE experiments (
  id          text PRIMARY KEY,
  variants    jsonb NOT NULL,          -- [{"name":"control","weight":50,"config":{...}}, ...]
  status      text NOT NULL CHECK (status IN ('draft','running','stopped')),
  started_at  timestamptz,
  primary_metric text NOT NULL,
  guardrails  jsonb NOT NULL
);

CREATE TABLE impressions (            -- or a stream + columnar store at scale
  request_id  text NOT NULL,
  user_id     bigint NOT NULL,
  item_id     bigint NOT NULL,
  position    smallint NOT NULL,
  experiment  text,
  variant     text,
  model_ver   text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, position)
);
CREATE TABLE clicks (
  request_id  text NOT NULL,
  item_id     bigint NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
```

### Acceptance criteria

- [ ] Offline table: baseline vs candidate gen only vs full two stage on recall@20 and nDCG@10.
- [ ] Online p99 under 50 ms with ONNX scoring.
- [ ] Skew check shows online and offline feature values match for sampled users (or explains differences).
- [ ] A/B report with CTR per variant, confidence interval, and guardrail latency.
- [ ] PSI report for 5 features.

### Stretch goals

- Contextual bandit (Thompson sampling) for a "new items" slot.
- Serve your weather forecasting model (from your research) as a batch inference service with hourly precomputed forecasts and an error monitor.

## Interview questions

1. Design a recommendation system for an e-commerce home page.
2. What is training/serving skew and how does a feature store prevent it?
3. Batch vs online inference: how do you choose?
4. How do you handle cold start for new users and new items?
5. How do you know a new model is better? Walk through an A/B test.
6. How do you detect and handle model drift?

## Common mistakes

- No baseline.
- Random train/test splits on time dependent data (leakage).
- Logging clicks without impressions.
- Different feature code paths for training and serving.
- Stopping A/B tests as soon as they look significant.

## Rabbit hole

**Core**
- Chip Huyen, Designing Machine Learning Systems (book) and ML interviews book (free): https://huyenchip.com/ml-interviews-book/
- Eugene Yan, System Design for Recommendations and Search: https://eugeneyan.com/writing/system-design-for-discovery/
- Deep Neural Networks for YouTube Recommendations (paper): https://static.googleusercontent.com/media/research.google.com/en//pubs/archive/45530.pdf

**Go deeper**
- Rules of Machine Learning, Martin Zinkevich (Google): https://developers.google.com/machine-learning/guides/rules-of-ml
- Hidden Technical Debt in Machine Learning Systems (paper): https://papers.nips.cc/paper/2015/hash/86df7dcfd896fcaf2674f757a2463eba-Abstract.html
- Uber, Meet Michelangelo: Uber's Machine Learning Platform: https://www.uber.com/blog/michelangelo-machine-learning-platform/
- Feast feature store docs: https://docs.feast.dev
- ONNX Runtime for JavaScript: https://onnxruntime.ai/docs/get-started/with-javascript/
- Meta, Instagram Explore recommender system: https://ai.meta.com/blog/powered-by-ai-instagrams-explore-recommender-system/
- Twitter's recommendation algorithm source: https://github.com/twitter/the-algorithm
- Trustworthy Online Controlled Experiments, Kohavi, Tang, Xu (book)
- MovieLens datasets: https://grouplens.org/datasets/movielens/

**Watch**
- Stanford CS329S Machine Learning Systems Design (course page with materials): https://stanford-cs329s.github.io

## Done checklist

- [ ] Two timed ML design mocks
- [ ] Sample size drill
- [ ] Recommender with feature store, ONNX serving, A/B harness, drift report
- [ ] Journal entry written
