# Numbers and Estimation Cheat Sheet

Orders of magnitude for back of the envelope estimates. Hardware and prices change; the relative scale stays useful. Measure your own stack (week 27 POC) and update this sheet with your numbers.

![Latency numbers](../assets/images/latency-numbers.png)

## 1. Time and scale conversions

| Quantity | Value |
|---|---|
| Seconds per day | 86,400 (use 10^5) |
| Seconds per month | ~2.6M (use 2.5 x 10^6) |
| Seconds per year | ~31.5M (use 3 x 10^7) |
| 1M requests/day | ~12 req/s |
| 100M requests/day | ~1,200 req/s |
| 1B requests/day | ~12,000 req/s |
| Peak factor | 2x to 5x average (10x+ for events, launches, sales) |

## 2. Data size powers

| Unit | Bytes |
|---|---|
| KB | 10^3 |
| MB | 10^6 |
| GB | 10^9 |
| TB | 10^12 |
| PB | 10^15 |

Typical sizes:

| Item | Size |
|---|---|
| UUID / ULID | 16 B binary, 36 / 26 chars as text |
| bigint id / timestamp | 8 B |
| Tweet-like post with metadata | 0.5 to 1 KB |
| Chat message with metadata | 200 to 500 B |
| User profile row | 1 KB |
| JSON API response (list page) | 5 to 50 KB |
| Web page total | 1 to 3 MB |
| Photo (compressed) | 200 KB to 3 MB |
| 1 minute 1080p video (H.264) | ~50 to 100 MB at source, ~30 to 60 MB encoded |
| Embedding vector 1,024 dims float32 | 4 KB |
| 1M tokens of English text | ~4 MB |

## 3. Latency (orders of magnitude)

| Operation | Time |
|---|---|
| L1 cache reference | ~1 ns |
| Branch mispredict | ~5 ns |
| L2 cache reference | ~4 to 7 ns |
| Mutex lock/unlock | ~20 to 25 ns |
| Main memory reference | ~100 ns |
| Compress 1 KB (fast codec) | ~2 us |
| Send 1 KB over 1 Gbps network | ~10 us |
| SSD random read 4 KB | ~100 to 150 us |
| Read 1 MB sequentially from memory | ~250 us |
| Round trip within same data center | ~0.5 ms |
| Read 1 MB sequentially from SSD | ~1 ms |
| HDD seek | ~10 ms |
| Read 1 MB sequentially from HDD | ~20 ms |
| Round trip Mumbai to Singapore | ~60 to 70 ms |
| Round trip India to US East | ~200 to 250 ms |
| Round trip California to Netherlands | ~150 ms |

Application level rules of thumb:

| Operation | Typical |
|---|---|
| Redis GET (same region) | 0.2 to 1 ms |
| Postgres indexed point read | 1 to 5 ms |
| Postgres simple write with fsync | 1 to 10 ms |
| Kafka produce (acks=all, same region) | 2 to 10 ms |
| S3 GET first byte | 20 to 100 ms |
| New TLS connection (cross region) | 1 to 2 extra RTTs |
| LLM time to first token | 0.3 to 2 s |
| LLM output speed | 20 to 150 tokens/s per stream |

## 4. Throughput rules of thumb (per instance, order of magnitude)

| Component | Capacity |
|---|---|
| Node/Bun HTTP server, simple JSON | 10k to 50k req/s per process on good hardware (much less with real work) |
| Typical API service with DB calls | 500 to 5k req/s per instance |
| Postgres simple indexed reads | 10k to 50k+ queries/s |
| Postgres writes | 5k to 20k rows/s single row txs; 100k+ rows/s with batching/COPY |
| Redis | 100k to 1M ops/s per node (pipelining helps) |
| Kafka broker | 100s of MB/s; millions of small msgs/s per cluster |
| Nginx | 10k+ req/s per core for proxying |
| WebSocket connections per node | 100k to 1M (memory bound) |
| 1 Gbps NIC | ~125 MB/s |
| 10 Gbps NIC | ~1.25 GB/s |
| NVMe SSD | 1 to 7 GB/s sequential, 100k to 1M IOPS |

## 5. Availability

| Nines | Downtime/year | Downtime/month |
|---|---|---|
| 99% | 3.65 days | 7.3 hours |
| 99.9% | 8.77 hours | 43.8 minutes |
| 99.95% | 4.38 hours | 21.9 minutes |
| 99.99% | 52.6 minutes | 4.4 minutes |
| 99.999% | 5.3 minutes | 26 seconds |

- Serial: multiply availabilities. Parallel (redundant): 1 - product of unavailabilities.

## 6. Formulas

```
QPS_avg           = DAU x actions_per_user_per_day / 86,400
QPS_peak          = QPS_avg x peak_factor
Storage/day       = new_items_per_day x item_size
Storage total     = Storage/day x 365 x years x replication_factor (x index overhead 1.2 to 2)
Bandwidth         = QPS x response_size
Cache size        = hot_fraction x daily_unique_items x item_size   (80/20 rule: hot_fraction ~0.2)
Servers           = QPS_peak / per_server_QPS / target_utilization (0.5 to 0.7)
Little's Law      = concurrency = arrival_rate x latency
Kafka partitions  = max(target_throughput / per_partition_throughput, consumer_parallelism) x growth
DB connections    = instances x pool_size  (must stay under max_connections or behind a pooler)
Bloom filter bits = -n ln(p) / (ln 2)^2 ; hash functions k = (m/n) ln 2
Birthday collision probability ~ n^2 / (2N) for n ids in a space of N
LLM cost/day      = requests x (in_tokens x in_price + out_tokens x out_price)
LLM latency       = TTFT + out_tokens x TPOT
```

## 7. Worked mini estimates (practice answers)

**WhatsApp storage per year:** 500M DAU x 50 msgs x 300 B = 7.5 TB/day -> ~2.7 PB/year raw (x3 replication ~8 PB). Media dominates in reality, stored separately.

**Instagram photo storage per year:** 100M uploads/day x 2 MB (with resized variants) = 200 TB/day -> 73 PB/year. Object storage + CDN, tiering for old content.

**Uber location updates:** 2M drivers / 4 s = 500k updates/s x 100 B = 50 MB/s. In memory geo index, stream for history.

**URL shortener:** 100M new links/month -> 40 writes/s; 100:1 reads -> 4k reads/s avg; 6B links in 5 years x 500 B = 3 TB.

**Zomato festival night peak:** 2M orders in 3 hours -> ~185 orders/s, each order ~30 to 50 internal events -> 5k to 10k events/s.

**Search QPS (Google scale):** ~8.5B searches/day -> ~100k/s avg.

## 8. Cost rules of thumb (verify current prices)

- Object storage: cents per GB-month (standard), much cheaper in archive tiers.
- Egress: often the biggest bill for media apps; CDN egress cheaper at volume.
- Managed Postgres: dominated by instance size and storage IOPS.
- Redis: memory cost; compute per GB of RAM.
- LLM APIs: priced per million input/output tokens; output usually several times the input price; cached input discounted.
- GPUs: priced per hour; utilization is everything.

## Resources

- Interactive latency numbers by year: https://colin-scott.github.io/personal_website/research/interactive_latency.html
- Jeff Dean's latency numbers gist: https://gist.github.com/jboner/2841832
- Simon Eskildsen, napkin math: https://github.com/sirupsen/napkin-math
