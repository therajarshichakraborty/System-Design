# Week 45: Case Study, News Feed (Twitter/Instagram) and Typeahead

> Phase 2: High Level Design | Block I: Case Studies | 12 to 15 hours

## Why this week matters

The news feed is the canonical read heavy, fanout problem: one post must appear in millions of timelines quickly, and every timeline read must be fast. The answer hinges on fanout on write vs fanout on read, the celebrity problem, caching timelines, and ranking. Typeahead (search autocomplete) is a classic latency critical read problem with its own data structures. Both appear constantly in interviews.

## Case 1: News Feed

### 1. Requirements

Functional:
- Users post (text, images, video links).
- Users follow others (asymmetric, like Twitter/Instagram).
- Home timeline: posts from followed accounts, ranked (or reverse chronological as a mode).
- Like, comment, repost counts visible.
- Infinite scroll with stable pagination.

Non functional:
- Timeline read p99 under 200 ms.
- New post visible to followers within a few seconds (eventual is fine).
- Scale: 300M DAU, average 200 follows, some accounts with 100M+ followers.

### 2. Estimates

```
Posts:            300M x 1 post/day (avg; many post 0) -> 300M/day -> ~3.5k/s avg, ~10k/s peak
Timeline reads:   300M x 20 opens/day -> 6B/day -> ~70k/s avg, ~200k/s peak
Fanout writes:    each post x avg 200 followers = 60B timeline inserts/day -> ~700k/s (!)
Celebrity post:   1 post x 100M followers = 100M inserts for one post (impossible synchronously)
Timeline cache:   store 800 post ids per active user x 8 B = 6.4 KB x 300M = ~2 TB of Redis (shard it; or only for recently active users)
```

The fanout math is the whole interview: pure fanout on write melts on celebrities; pure fanout on read makes every timeline read gather from hundreds of users.

### 3. API

```http
POST /v1/posts                 { text, mediaIds[] }  -> 201 { postId }
GET  /v1/timeline?cursor=...   -> { items: [ { post, author, counts, viewerState } ], nextCursor }
POST /v1/users/{id}/follow
POST /v1/posts/{id}/like
```

### 4. Data model

| Data | Store | Key design |
|---|---|---|
| Posts | Sharded SQL or wide column | PK post_id (Snowflake: time sortable), shard by author_id or post_id |
| Social graph | Sharded SQL / graph service | `follows(follower_id, followee_id)` with both directions indexed (two tables: followers_of and following_of, each partitioned by its first column) |
| Timelines | Redis sorted sets / lists | `timeline:{user}` -> post ids, score = post time or rank, capped at ~800 |
| Counters | Redis + async aggregation to DB | `likes:{post}` with batched persistence; CRDT style for multi region |
| Media | Object storage + CDN | Week 46 |

```sql
CREATE TABLE posts (
  id          bigint PRIMARY KEY,            -- snowflake
  author_id   bigint NOT NULL,
  body        text,
  media       jsonb,
  created_at  timestamptz NOT NULL,
  deleted_at  timestamptz
);
CREATE INDEX ON posts (author_id, id DESC);   -- author profile + fanout on read

CREATE TABLE follows (
  follower_id  bigint NOT NULL,
  followee_id  bigint NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id)
);
CREATE INDEX ON follows (followee_id, follower_id);  -- "who follows X" for fanout

CREATE TABLE user_stats (                     -- denormalized counters, updated async
  user_id         bigint PRIMARY KEY,
  follower_count  bigint NOT NULL DEFAULT 0,
  following_count bigint NOT NULL DEFAULT 0,
  is_celebrity    boolean GENERATED ALWAYS AS (follower_count > 100000) STORED
);
```

### 5. Architecture

![News feed fanout](../assets/images/news-feed-fanout.png)

**Hybrid fanout:**
- Normal authors (under a threshold like 10k to 100k followers): **fanout on write**. Post service stores the post, emits `PostCreated`; fanout workers page through followers and `ZADD` the post id into each follower's timeline (only for followers active in the last N days; inactive users get their timeline rebuilt on login).
- Celebrities: **fanout on read**. Their posts are not pushed. At read time, the feed service merges the user's precomputed timeline with recent posts from the celebrities they follow (each celebrity's recent posts are hot cached).
- Read path: get timeline ids -> merge celebrity posts -> rank -> **hydrate** (batch fetch post bodies, authors, counts, viewer's like state from caches) -> return with a cursor.

### 6. Deep dives

**Ranking:** candidate posts (the ~500 most recent from timeline + celebrities) -> features (author affinity, engagement velocity, recency, media type, viewer history) -> a scoring model (start: weighted heuristic; later: ML ranking, week 51) -> diversity rules (do not show 5 posts from one author in a row). Ranking makes cursor pagination tricky: snapshot the ranked list per session (cache the ordered ids for the session for 30 minutes) so scrolling is stable.

**Pagination:** cursor of the last post's (score, id); with session snapshots, cursor = offset into the cached ranked list.

**Counters at scale:** likes on a viral post: increment in Redis (sharded counter keys for super hot posts: `likes:{post}:{0..15}`, sum on read), flush to the DB in batches; show approximate counts ("1.2M").

**Deletes and privacy:** deleted posts must disappear from timelines: hydrate step filters deleted posts (cheap) rather than removing ids from millions of timelines; blocked users filtered at hydrate.

**Cold start / inactive users:** rebuild timeline on demand from followees' recent posts (fanout on read) and then switch to fanout on write.

**Fanout worker scaling:** partition fanout jobs by follower ranges (a 1M follower author produces 1,000 jobs of 1,000 followers each); prioritize users who are currently online.

## Case 2: Typeahead / Search Autocomplete

### Requirements
Suggest top 5 to 10 completions for a prefix as the user types; p99 under 50 ms (feels instant at under 100 ms total including network); suggestions ranked by popularity with freshness (trending); personalization optional; filter offensive terms.

### Estimates
```
Searches/day: 1B; each search ~ 8 keystroke requests -> 8B/day -> ~100k/s avg, ~300k/s peak (debounce on the client cuts this a lot)
Unique queries tracked: top 100M queries x 30 B = 3 GB (fits in memory, sharded/replicated)
```

### Design

```mermaid
flowchart LR
  subgraph Offline / near realtime
    LOGS[Search logs] --> AGG[Aggregate counts<br/>with time decay, hourly]
    AGG --> BUILD[Build trie / prefix table<br/>top K per prefix]
    BUILD --> SNAP[(Snapshot in object storage)]
  end
  SNAP --> TS[Typeahead servers<br/>in memory, replicated]
  CL[Client: debounce 100ms,<br/>local cache of prefixes] --> CDN[CDN / edge cache<br/>for short prefixes] --> TS
```

- **Trie with top K cached at each node:** lookup is O(length of prefix) and returns precomputed results; no traversal at query time.
- Alternative: a prefix -> top K table in Redis (`ZREVRANGE` on `prefix:{p}`), or search engine edge n-grams.
- Updates: rebuild periodically (hourly) from aggregated logs; for trending, a small realtime layer (streaming counts over the last hour) merged at query time.
- Shard by prefix (first 2 characters, with care for skew: "s" is much more common than "x"; use a mapping table), replicate for reads.
- Client: debounce, cancel in flight requests, cache prefix results, and pre-fetch.
- Caching short prefixes (1 to 3 chars) at the CDN since they are global and hot.

## Drills

1. Timed 45 minute mock: Twitter home timeline.
2. Compute the fanout cost for a celebrity with 50M followers under pure fanout on write at 100k inserts/s per worker fleet.
3. Design the ranking feature list and a first heuristic formula; explain how you would A/B test it (week 51).

## POC: Hybrid Fanout Feed Service + Typeahead

### Architecture

```mermaid
flowchart LR
  API[post + feed API] --> PG[(Postgres: posts, follows,<br/>user_stats)]
  API -->|PostCreated via outbox| RP[(Redpanda)]
  RP --> FW[fanout workers x N]
  FW --> R[(Redis: timelines ZSET,<br/>celebrity recent posts,<br/>post cache, counters)]
  API --> R
  LOGS[search log events] --> RP2[(Redpanda: queries)] --> TA[typeahead builder] --> TT[typeahead server<br/>in memory trie]
```

### Requirements

- Seed: 1M users, follow graph with a power law (use a Barabasi-Albert style generator or Zipf follower counts), 20 accounts with over 100k followers.
- Post API with outbox -> fanout workers; celebrity threshold configurable; only push to users active in the last 7 days.
- Feed API: merge timeline + celebrity posts, heuristic ranking, session snapshot for stable pagination, hydration with batched cache lookups (MGET) and DB fallback.
- Likes with sharded Redis counters and batched flush to Postgres.
- Experiments: (1) pure fanout on write vs hybrid when a celebrity posts: measure fanout lag and Redis write rate; (2) pure fanout on read vs hybrid: measure feed p99 at 2k req/s.
- Typeahead: generate 5M synthetic queries with Zipfian popularity; build a trie with top 10 per node; serve via Bun; p99 under 5 ms server side; hourly rebuild + realtime trending overlay (last 15 min counts).

### Acceptance criteria

- [ ] Hybrid: a celebrity post adds no fanout writes; followers see it within 1 s via the read merge.
- [ ] Normal author post appears in active followers' timelines within 3 s at 1k posts/s.
- [ ] Feed p99 under 50 ms server side at 2k req/s on your machine.
- [ ] Typeahead p99 under 5 ms server side; a new trending query shows up within 1 minute.
- [ ] Results table comparing the three fanout strategies.

### Stretch goals

- Personalized typeahead (boost queries the user searched before).
- Precompute "who to follow" suggestions with friends of friends.

## Interview questions

1. Design Twitter's home timeline. Fanout on write or read?
2. How do you handle celebrities with 100M followers?
3. How do you keep pagination stable in a ranked feed?
4. How do you show like counts for a viral post without melting the database?
5. Design search autocomplete with p99 under 100 ms.
6. How do you update typeahead suggestions with trending queries?

## Common mistakes

- Pure fanout on write without the celebrity exception.
- Storing full post bodies in every timeline (store ids, hydrate).
- Synchronous fanout in the post request.
- Trie traversal at query time without precomputed top K.

## Rabbit hole

**Core**
- Raffi Krikorian, Timelines at Scale (Twitter, InfoQ) (video): https://www.infoq.com/presentations/Twitter-Timeline-Scalability/
- Hello Interview, news feed breakdown: https://www.hellointerview.com/learn/system-design/problem-breakdowns/fb-news-feed
- Twitter's recommendation algorithm (open sourced): https://github.com/twitter/the-algorithm

**Go deeper**
- Facebook TAO: The power of the graph (paper): https://www.usenix.org/conference/atc13/technical-sessions/presentation/bronson
- Instagram, Making Instagram.com faster (and feed ranking posts on the Meta AI blog): https://ai.meta.com/blog/powered-by-ai-instagrams-explore-recommender-system/
- Pinterest engineering blog (home feed): https://medium.com/pinterest-engineering
- LinkedIn, typeahead (Cleo) search: https://engineering.linkedin.com/open-source/cleo-open-source-technology-behind-linkedins-typeahead-search
- System Design Interview Vol 1, news feed and autocomplete chapters (book)

## Done checklist

- [ ] Timed mock scored
- [ ] Fanout cost and ranking drills
- [ ] Feed service with 3 strategy comparison + typeahead
- [ ] Journal entry written
