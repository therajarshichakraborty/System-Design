# Week 42: Search, Geospatial Indexing, and Object Storage

> Phase 2: High Level Design | Block H: Architecture and Operations | 12 to 15 hours

## Why this week matters

Three specialized building blocks show up in most case studies: full text search (product search, typeahead, log search), geospatial queries ("nearby drivers", "restaurants within 3 km"), and object storage (images, videos, files, backups). This week finishes the building blocks before the case studies begin.

## Learning outcomes

- Explain inverted indexes, tokenization, analyzers, BM25 relevance, and how search engines distribute and update indexes.
- Choose between Postgres full text search, Meilisearch/Typesense, and Elasticsearch/OpenSearch.
- Explain geohash, quadtrees, S2, and H3; implement "nearby" queries with PostGIS, Redis GEO, or H3.
- Design object storage usage: buckets, keys, presigned URLs, multipart uploads, lifecycle tiers, CDN, consistency.

## Part 1: Search

### Inverted index

```mermaid
flowchart LR
  D1["doc1: Red running shoes"] --> AN[Analyzer:<br/>tokenize, lowercase,<br/>stopwords, stem]
  D2["doc2: Blue running jacket"] --> AN
  AN --> IDX["Inverted index<br/>red -> [doc1]<br/>run -> [doc1, doc2]<br/>shoe -> [doc1]<br/>blue -> [doc2]<br/>jacket -> [doc2]"]
  Q["query: running shoes"] --> AN2[Same analyzer] --> LOOKUP["run AND shoe<br/>-> intersect postings -> doc1"]
  IDX --> LOOKUP
```

- **Postings lists:** for each term, sorted doc ids (+ positions for phrase queries, + term frequencies for scoring). Compressed (delta encoding).
- **Analyzer:** tokenizer + filters (lowercase, stop words, stemming or lemmatization, synonyms, n-grams for partial matches, language specific handling for Hindi/Bengali scripts).
- **Ranking:** BM25 (term frequency saturation + inverse document frequency + length normalization), then boosts (popularity, recency), then optional learning to rank or semantic rerankers (week 49).
- **Segments:** Lucene writes immutable segments (like LSM SSTables!) and merges them; updates are delete + reinsert; near realtime refresh (about 1 s) makes new docs searchable.

### Distributed search (Elasticsearch/OpenSearch)

- Index split into **shards** (document partitioned = local indexes), each with replicas.
- Query: coordinator scatters to one copy of every shard, each returns top K, coordinator merges (scatter gather, week 33). Deep pagination is expensive (each shard returns from + size); use `search_after`.
- Not a source of truth: feed it from Postgres via CDC or the outbox; rebuild indexes from the source with aliases for zero downtime reindex.

### Choosing

| Option | Use when |
|---|---|
| Postgres FTS (`tsvector`, GIN) + `pg_trgm` | Up to millions of docs, simple relevance, want one database |
| Meilisearch / Typesense | Product/site search with typo tolerance and great defaults, small team |
| Elasticsearch / OpenSearch | Large scale, complex relevance, aggregations/facets, log analytics |
| Vector + hybrid search | Semantic search, RAG (week 49) |

### Typeahead (preview of week 45)

Prefix search over popular queries: tries with top-K per node, or Redis sorted sets per prefix, or search engine edge n-grams. Latency target under 50 ms; heavy caching; update popularity offline.

## Part 2: Geospatial

### The problem

"Find drivers within 2 km of this point" over millions of moving points. A naive `WHERE distance(...) < 2000` scans everything. You need a spatial index.

### Techniques

| Technique | Idea | Pros | Cons |
|---|---|---|---|
| Geohash | Interleave lat/lng bits, base32 string; shared prefix = nearby (usually) | Works in any KV or B-tree (prefix queries) | Edge effects: neighbours across cell boundaries have different prefixes (query the 8 neighbouring cells too); cells distorted near poles |
| Quadtree | Recursively split space into 4 until each cell has at most K points | Adapts to density (cities vs rural) | In memory structure, rebalancing with moving points |
| R-tree (PostGIS GiST) | Bounding box tree | General shapes, polygons, nearest neighbour (`<->`) | Database bound |
| S2 (Google) | Sphere mapped to cube faces, Hilbert curve cell ids | Hierarchical, good coverings for regions | Square-ish cells of varying shape |
| H3 (Uber) | Hexagonal hierarchical grid, 16 resolutions | Uniform neighbour distances (all 6 neighbours equidistant), great for aggregation (surge pricing per hex) | Approximate parent/child containment |

```ts
// H3 nearby search sketch with Redis sets per cell
import { latLngToCell, gridDisk } from 'h3-js';
const RES = 9;                                   // ~0.1 km2 cells
async function updateDriver(id: string, lat: number, lng: number) {
  const cell = latLngToCell(lat, lng, RES);
  const prev = await redis.hget('driver:cell', id);
  const m = redis.multi();
  if (prev && prev !== cell) m.srem(`cell:${prev}`, id);
  m.sadd(`cell:${cell}`, id).hset('driver:cell', id, cell).hset(`driver:${id}`, { lat, lng, ts: Date.now() });
  await m.exec();
}
async function nearby(lat: number, lng: number, rings = 2) {
  const cells = gridDisk(latLngToCell(lat, lng, RES), rings);
  const ids = (await Promise.all(cells.map(c => redis.smembers(`cell:${c}`)))).flat();
  return ids; // then filter by exact distance + freshness, rank by ETA
}
```

Redis also has native GEO commands (`GEOADD`, `GEOSEARCH ... BYRADIUS`) backed by geohash encoded sorted sets: simplest option for "nearby" at moderate scale.

PostGIS:

```sql
CREATE EXTENSION postgis;
CREATE TABLE places (id bigint PRIMARY KEY, name text, geom geography(Point, 4326));
CREATE INDEX ON places USING gist (geom);
SELECT id, name FROM places
WHERE ST_DWithin(geom, ST_MakePoint($lng, $lat)::geography, 3000)
ORDER BY geom <-> ST_MakePoint($lng, $lat)::geography
LIMIT 20;
```

Static points (restaurants): PostGIS or a search engine with geo queries. Fast moving points (drivers updating every 4 s): in memory index (Redis GEO/H3 sets) with TTLs; persist history to a stream, not to row updates.

## Part 3: Object storage

### Model

- Buckets of objects addressed by key; flat namespace (prefixes simulate folders); objects are immutable (overwrite = new version); metadata headers.
- Extremely durable (S3 is designed for 11 nines durability) and cheap; latency in tens of ms; throughput scales with parallelism and prefixes.
- S3 provides strong read-after-write consistency for all operations since December 2020.

### Upload patterns

```mermaid
sequenceDiagram
  participant C as Client
  participant API
  participant S3 as Object storage
  participant Q as Event queue
  C->>API: POST /uploads {filename, size, type}
  API->>API: auth, validate size/type, create upload record
  API-->>C: presigned PUT URL (or multipart upload id + part URLs)
  C->>S3: PUT bytes directly (no app server bandwidth)
  S3-->>Q: ObjectCreated event
  Q->>API: worker: verify, scan, generate thumbnails, mark ready
```

- **Presigned URLs:** time limited signed URLs for direct upload/download; the app never proxies bytes.
- **Multipart uploads:** split large files into parts (5 MB to 5 GB each), upload in parallel, retry individual parts, then complete. Resumable uploads: tus protocol or multipart with saved state.
- **Validation:** never trust the client's content type; verify magic bytes, scan for malware, strip EXIF location data from images.
- **Serving:** through a CDN with signed URLs or cookies for private content; image resizing at the edge or via a transform service.
- **Lifecycle rules:** move to infrequent access or archive tiers after N days, expire temp files, abort incomplete multipart uploads.
- **Key design:** include tenant and content hash (`t/{org}/{yyyy}/{mm}/{sha256}.jpg`), enabling dedupe and avoiding guessable keys.
- Metadata (owner, size, status, checksum) lives in Postgres; bytes live in object storage.

## Drills

1. Design product search for an e-commerce site with 5M products: indexing pipeline, analyzers, ranking signals, facets, typo tolerance, and how price changes reach the index.
2. Compare geohash vs H3 for surge pricing zones and for "nearest driver".
3. Design avatar upload for 10M users end to end (limits, formats, thumbnails, CDN, deletion).

## POC: Search + Nearby + Upload Service Trio

### Requirements

1. **Search service:** index 1M products (generate realistic data) from Postgres into Meilisearch (or OpenSearch) via the outbox/CDC; Postgres FTS implementation of the same API; compare relevance on 20 hand written queries (judge top 5 results) and latency; zero downtime reindex using index swap/aliases; typo tolerance and facets (brand, price range).
2. **Nearby service:** 50k simulated drivers moving around Kolkata (or any city bounding box) updating every 4 s. Three implementations behind one interface: Redis GEO, H3 cell sets in Redis, PostGIS (with updates). Measure update throughput and query latency (p99) for "10 nearest available within 2 km".
3. **Upload service:** presigned multipart uploads to MinIO, resumable from the browser (or a CLI), size/type limits, magic byte validation, thumbnail worker (sharp) on upload events, private files served via short lived presigned GETs, lifecycle rule for abandoned uploads.

### Database design

```sql
CREATE TABLE products (
  id           bigint PRIMARY KEY,
  title        text NOT NULL,
  description  text NOT NULL,
  brand        text NOT NULL,
  category     text NOT NULL,
  price_minor  bigint NOT NULL,
  popularity   real NOT NULL DEFAULT 0,
  search_tsv   tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', description), 'B')
  ) STORED,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON products USING gin (search_tsv);
CREATE INDEX ON products USING gin (title gin_trgm_ops);

CREATE TABLE uploads (
  id            uuid PRIMARY KEY,
  org_id        uuid NOT NULL,
  owner_id      uuid NOT NULL,
  object_key    text NOT NULL UNIQUE,
  filename      text NOT NULL,
  declared_type text NOT NULL,
  detected_type text,
  size_bytes    bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5368709120),
  sha256        text,
  status        text NOT NULL CHECK (status IN ('pending','uploaded','processing','ready','rejected','deleted')),
  multipart_id  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON uploads (org_id, owner_id, created_at DESC);
```

### Acceptance criteria

- [ ] Search: p99 under 50 ms for Meilisearch, documented Postgres FTS numbers; relevance table for 20 queries.
- [ ] Price update visible in search within 2 s.
- [ ] Nearby: comparison table (update/s, query p99, memory) for 3 implementations.
- [ ] Upload: a 2 GB file upload resumes after killing the client mid way; the app server never handles file bytes.
- [ ] A `.exe` renamed to `.jpg` is rejected by magic byte validation.

### Stretch goals

- Hybrid search (BM25 + embeddings) as a preview of week 49.
- Geofencing: notify when a driver enters an airport polygon (PostGIS `ST_Contains`).

## Interview questions

1. How does a search engine work? What is an inverted index?
2. How do you keep a search index in sync with the database?
3. How would you find the nearest 10 drivers efficiently? Compare geohash, quadtree, and H3.
4. Why use presigned URLs? How do you handle 5 GB uploads?
5. Where do you store file metadata vs file bytes?
6. How do you serve private images through a CDN?

## Common mistakes

- Search engine as source of truth.
- Proxying uploads through the app server.
- Ignoring geohash cell boundaries.
- Updating a database row for every GPS ping.

## Rabbit hole

**Core**
- Elastic, how the inverted index works (older Definitive Guide, concepts still valid): https://www.elastic.co/guide/en/elasticsearch/guide/current/inverted-index.html
- Uber, H3: Uber's Hexagonal Hierarchical Spatial Index: https://www.uber.com/blog/h3/
- AWS S3 user guide, uploading with presigned URLs and multipart: https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html

**Go deeper**
- Okapi BM25: https://en.wikipedia.org/wiki/Okapi_BM25
- Meilisearch docs: https://www.meilisearch.com/docs
- OpenSearch docs: https://opensearch.org/docs/latest/
- PostgreSQL text search: https://www.postgresql.org/docs/current/textsearch.html
- H3 docs: https://h3geo.org
- PostGIS docs: https://postgis.net/documentation/
- Redis GEOSEARCH: https://redis.io/docs/latest/commands/geosearch/
- tus resumable upload protocol: https://tus.io
- S3 strong consistency announcement: https://aws.amazon.com/s3/consistency/
- Introduction to Information Retrieval, Manning et al. (free online book): https://nlp.stanford.edu/IR-book/

## Done checklist

- [ ] Search, nearby, and upload drills
- [ ] Three services with measurements
- [ ] Journal entry written
