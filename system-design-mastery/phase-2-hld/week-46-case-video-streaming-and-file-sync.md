# Week 46: Case Study, Video Streaming (YouTube/Netflix) and File Sync (Dropbox/Google Drive)

> Phase 2: High Level Design | Block I: Case Studies | 12 to 15 hours

## Why this week matters

Media systems are dominated by bandwidth and storage, not QPS. The interesting parts are the upload and processing pipeline (resumable uploads, transcoding DAGs), adaptive bitrate streaming over CDNs, and cost. File sync adds chunking, deduplication, delta sync, metadata consistency, and conflict resolution. Both are top interview questions.

## Case 1: Video Platform (YouTube style)

### 1. Requirements

Functional: upload videos (up to several GB), process into multiple resolutions, stream with adaptive quality, thumbnails, view counts, search and recommendations (high level only), comments (out of scope).
Non functional: smooth playback (low startup time, few rebuffers), global reach, uploads resumable, processing within minutes, cost efficient storage and egress.

### 2. Estimates

```
Uploads:      500 hours of video per minute (YouTube scale) -> 720k hours/day
Raw storage:  1 hour of 1080p source ~ 3 GB -> ~2 PB/day raw (!) -> tiering and deletion policies matter
Encoded:      ladder of 6 renditions ~ 1.5x raw size in total, depending on codecs
Watch:        1B hours/day -> average 5 Mbps -> 1B x 3600 s x 5 Mb / 8 = ~2.25 EB/day egress -> CDN is everything
Small scale (interview friendly): 1M uploads/day x 300 MB = 300 TB/day raw
```

Conclusion: the CDN and storage tiers are the system; app servers barely matter.

### 3. Architecture

![Video pipeline](../assets/images/video-pipeline.png)

Upload: client requests an upload session -> resumable multipart upload directly to object storage (week 42) -> completion event.

Processing DAG (orchestrated, week 36/37):

```mermaid
flowchart LR
  UP[Raw uploaded] --> VAL[Validate + probe<br/>ffprobe: codec, duration]
  VAL --> SPLIT[Split into GOP aligned chunks<br/>e.g. 10 s each]
  SPLIT --> T1[Transcode chunks 1080p] & T2[720p] & T3[480p] & T4[360p] & T5[240p]
  T1 & T2 & T3 & T4 & T5 --> MERGE[Package: HLS/DASH segments + manifests]
  VAL --> THUMB[Thumbnails, sprites]
  VAL --> MOD[Moderation, copyright fingerprint]
  VAL --> CAP[Speech to text captions]
  MERGE & THUMB & MOD & CAP --> READY[Mark ready, publish]
```

Parallel chunk transcoding is how platforms process long videos in minutes: split, encode chunks on many workers, stitch.

### 4. Adaptive bitrate (ABR) streaming

- **HLS** (Apple) and **DASH**: video encoded into a **ladder** of renditions (bitrates/resolutions), each cut into segments (2 to 6 s). A **manifest** lists renditions and segment URLs.
- The player measures throughput and buffer health and switches rendition per segment (that is the "auto" quality).
- Segments are static files: perfectly cacheable on CDNs. Popular videos are served almost entirely from edges.
- Startup time: small first segments, low initial rendition, preconnect, prefetch the manifest.

```
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
1080p/index.m3u8
```

### 5. Data model

```sql
CREATE TABLE videos (
  id             bigint PRIMARY KEY,
  owner_id       bigint NOT NULL,
  title          text NOT NULL,
  description    text,
  status         text NOT NULL CHECK (status IN ('uploading','processing','ready','failed','blocked')),
  duration_s     int,
  visibility     text NOT NULL CHECK (visibility IN ('public','unlisted','private')),
  raw_key        text NOT NULL,
  manifest_key   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz
);
CREATE INDEX ON videos (owner_id, created_at DESC);

CREATE TABLE video_renditions (
  video_id     bigint NOT NULL REFERENCES videos(id),
  rendition    text NOT NULL,                       -- '720p'
  codec        text NOT NULL,                       -- 'h264', 'av1'
  bitrate_kbps int NOT NULL,
  playlist_key text NOT NULL,
  PRIMARY KEY (video_id, rendition, codec)
);

CREATE TABLE processing_tasks (                     -- DAG state for the orchestrator
  id          bigserial PRIMARY KEY,
  video_id    bigint NOT NULL,
  kind        text NOT NULL,                        -- 'transcode', 'thumbnail', 'captions'
  params      jsonb NOT NULL,
  status      text NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  depends_on  bigint[] NOT NULL DEFAULT '{}',
  worker      text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
```

View counts: client heartbeats -> stream (Kafka) -> aggregation (dedupe bots, minimum watch time) -> counters (approximate in realtime, exact in batch). Watch history: wide column store keyed by user.

### 6. Deep dives

- **Cost:** codec choice (AV1/VP9 save 30 to 50% bandwidth vs H.264 but cost more CPU to encode: encode popular videos in better codecs, long tail in H.264 only), storage tiering (raw source to cold storage after processing), per title encoding (simple cartoons need fewer bits than sports).
- **CDN strategy:** multi CDN, origin shield, Netflix Open Connect style appliances inside ISPs, pre positioning popular content overnight.
- **Live streaming** differs: low latency ingest (RTMP/SRT/WebRTC), realtime transcoding, LL-HLS, chat fanout.
- **DRM and private videos:** signed URLs/cookies, encryption keys per video (Widevine/FairPlay for premium content).

## Case 2: File Sync (Dropbox / Google Drive)

### 1. Requirements

Upload, download, and sync files across devices; folders; sharing with permissions (week 41 ReBAC); version history; offline edits with conflict handling; large files (up to 50 GB); efficient sync of small changes to big files.

### 2. Key ideas

- **Chunking:** split files into blocks (fixed 4 MB, or content defined chunking with rolling hashes like Rabin fingerprints so an insertion does not shift every later chunk).
- **Content addressing:** chunk id = SHA-256 of content. Store each unique chunk once (dedupe across versions and users within a trust boundary).
- **Metadata vs blocks:** a file version = ordered list of chunk hashes. Metadata in a strongly consistent DB; blocks in object storage.
- **Delta sync:** client computes chunk hashes, asks the server which are missing, uploads only those, then commits the new version's chunk list.
- **Notifications:** long poll/WebSocket "your namespace changed at cursor X" -> client pulls changes since its cursor (a per namespace journal).
- **Conflicts:** optimistic concurrency on file versions (commit with `parent_version`); on conflict, keep both ("file (conflicted copy from laptop).txt"). Docs-style realtime editing is a different problem (OT/CRDT, week 34).

```mermaid
sequenceDiagram
  participant C as Desktop client
  participant M as Metadata service
  participant B as Block store (S3)
  participant N as Notification service
  participant C2 as Other device
  C->>C: file changed: chunk + hash (h1, h2', h3)
  C->>M: which of [h1, h2', h3] are missing?
  M-->>C: [h2']
  C->>B: PUT block h2' (presigned)
  C->>M: commit file v8 = [h1, h2', h3], parent v7
  M->>M: tx: insert version, update journal (cursor++)
  M->>N: namespace changed
  N-->>C2: changed, cursor 1201
  C2->>M: list changes since 1200
  C2->>B: GET missing blocks (h2')
```

### 3. Data model

```sql
CREATE TABLE namespaces (id bigint PRIMARY KEY, owner_id bigint NOT NULL);   -- a user's root or a shared folder

CREATE TABLE file_entries (
  namespace_id  bigint NOT NULL,
  path          text NOT NULL,
  is_dir        boolean NOT NULL,
  latest_version bigint,
  deleted       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (namespace_id, path)
);

CREATE TABLE file_versions (
  id             bigint PRIMARY KEY,
  namespace_id   bigint NOT NULL,
  path           text NOT NULL,
  parent_version bigint,
  size_bytes     bigint NOT NULL,
  block_hashes   text[] NOT NULL,          -- ordered chunk list
  created_by     bigint NOT NULL,
  device_id      text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE blocks (
  hash        text PRIMARY KEY,             -- sha256
  size_bytes  int NOT NULL,
  ref_count   bigint NOT NULL DEFAULT 0,    -- garbage collection when 0 (careful: race with new uploads)
  stored_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE namespace_journal (            -- change feed for sync
  namespace_id  bigint NOT NULL,
  cursor        bigint NOT NULL,
  path          text NOT NULL,
  version_id    bigint,
  op            text NOT NULL CHECK (op IN ('upsert','delete','move')),
  at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (namespace_id, cursor)
);
```

Metadata is the hard part at scale (Dropbox built Edgestore and later Magic Pocket for blocks); shard metadata by namespace.

## Drills

1. Timed 45 minute mock: YouTube (or Netflix).
2. Compute monthly CDN egress cost for 10M hours watched/day at 3 Mbps average with a price of $0.02/GB.
3. Explain content defined chunking and why fixed size chunking fails on insertions.

## POC: Upload, Transcode, Stream + Chunked Sync

### Part A: Video pipeline

```mermaid
flowchart LR
  UI[Upload page or CLI] -->|tus or S3 multipart| MINIO[(MinIO raw bucket)]
  MINIO -->|bucket notification| Q[(BullMQ or Redpanda)]
  Q --> ORCH[orchestrator: DAG in Postgres]
  ORCH --> W1[ffmpeg worker] & W2[ffmpeg worker] & W3[thumbnail worker]
  W1 & W2 --> OUT[(MinIO hls bucket)]
  OUT --> NG[Nginx as mini CDN<br/>proxy_cache]
  NG --> PLAYER[hls.js player page]
```

- Resumable uploads (tus via `tusd` or S3 multipart from week 42).
- Orchestrator splits the video into 10 s GOP aligned chunks, transcodes each chunk into 3 renditions in parallel workers, concatenates per rendition, packages HLS with ffmpeg, writes a master manifest.
- Thumbnails at 3 timestamps + a sprite sheet for scrubbing.
- Player page with hls.js showing the current rendition; throttle network in DevTools and watch ABR switch.
- Nginx `proxy_cache` in front of MinIO; measure cache hit ratio for 100 simulated viewers.

### Part B: Chunked sync (CLI)

- `sync push ./folder` and `sync pull` with fixed 4 MB chunks first, then content defined chunking (FastCDC; libraries exist, or implement a gear hash).
- Server endpoints: missing-blocks check, block upload via presigned URL, commit version with parent check, changes since cursor (long poll).
- Experiment: modify 1 byte in the middle of a 200 MB file; compare bytes uploaded with fixed vs content defined chunking. Insert 1 byte at the start; compare again.
- Conflict: edit the same file on two "devices" offline, sync both; the second gets a conflicted copy.

### Acceptance criteria

- [ ] A 1 GB video processes into 3 renditions with parallel chunk transcoding; total time vs single worker recorded.
- [ ] Player switches renditions under throttling (screen recording or screenshots).
- [ ] Byte insertion at file start: content defined chunking re-uploads under 2 chunks; fixed chunking re-uploads nearly everything.
- [ ] Dedupe: uploading the same file twice stores blocks once.

### Stretch goals

- AV1 vs H.264 size and encode time comparison for the same quality (VMAF score if you are curious).
- Block garbage collection with a mark and sweep that is safe against concurrent uploads.

## Interview questions

1. Design YouTube. Walk through the upload to playback pipeline.
2. How does adaptive bitrate streaming work?
3. How do you reduce video delivery costs?
4. Design Dropbox. How do you sync a 10 GB file where only 1 MB changed?
5. How do you handle conflicting edits from two offline devices?
6. Where do you store file metadata vs file content, and why?

## Common mistakes

- Serving video bytes from app servers.
- Transcoding the whole file serially on one machine.
- Storing file content in the database.
- Ignoring egress cost (the biggest cost line).

## Rabbit hole

**Core**
- Netflix Tech Blog (encoding, Open Connect): https://netflixtechblog.com
- Dropbox, Streaming File Synchronization: https://dropbox.tech/infrastructure/streaming-file-synchronization
- Apple HTTP Live Streaming overview: https://developer.apple.com/streaming/

**Go deeper**
- Netflix, Per-Title Encode Optimization: https://netflixtechblog.com/per-title-encode-optimization-7e99442b62a2
- Dropbox, Inside the Magic Pocket: https://dropbox.tech/infrastructure/inside-the-magic-pocket
- FastCDC (paper): https://www.usenix.org/conference/atc16/technical-sessions/presentation/xia
- hls.js: https://github.com/video-dev/hls.js
- FFmpeg documentation: https://ffmpeg.org/documentation.html
- Hello Interview, YouTube and Dropbox breakdowns: https://www.hellointerview.com/learn/system-design/problem-breakdowns/overview

## Done checklist

- [ ] Timed mock scored
- [ ] Egress cost and chunking drills
- [ ] Video pipeline with ABR playback + chunked sync CLI
- [ ] Journal entry written
