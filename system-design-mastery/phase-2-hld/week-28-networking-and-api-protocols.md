# Week 28: Networking and API Protocols

> Phase 2: High Level Design | Block F: Foundations | 12 to 15 hours

## Why this week matters

Every arrow in a system diagram is a network call with latency, failure modes, and protocol choices. Choosing between REST, gRPC, GraphQL, WebSockets, SSE, and polling, or explaining why HTTP/2 helps and when HTTP/3 matters, is standard HLD material. Realtime features (chat, notifications, live dashboards, LLM token streaming) depend on getting this right.

## Learning outcomes

- Explain what happens when you type a URL and press enter, end to end.
- Compare TCP and UDP; explain handshakes, slow start, head of line blocking.
- Compare HTTP/1.1, HTTP/2, and HTTP/3 (QUIC).
- Explain TLS 1.3 at a high level and the cost of new connections.
- Explain DNS resolution, TTLs, and DNS based load balancing; CDNs and anycast.
- Choose between REST, gRPC, GraphQL, WebSocket, SSE, long polling, and webhooks.

## Concepts

### 1. What happens when you open a URL

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as DNS resolver
  participant E as CDN edge (anycast)
  participant O as Origin (LB -> app)
  B->>R: resolve api.example.com (cache: browser, OS, resolver)
  R-->>B: A/AAAA record (TTL 60s)
  B->>E: TCP handshake (SYN, SYN-ACK, ACK) = 1 RTT
  B->>E: TLS 1.3 handshake = 1 RTT (0-RTT on resumption)
  B->>E: HTTP/2 GET /
  alt cache hit at edge
    E-->>B: 200 from edge cache
  else miss
    E->>O: request over warm pooled connection
    O-->>E: 200 + Cache-Control
    E-->>B: 200
  end
```

A brand new HTTPS connection costs about 2 RTTs before the first byte of the request (TCP + TLS 1.3); from Mumbai to a US server that is about 400 to 500 ms of pure handshake. This is why CDNs terminate TLS near users, why connection reuse (keep alive, pooling) matters, and why HTTP/3 merges handshakes.

### 2. TCP vs UDP

| | TCP | UDP |
|---|---|---|
| Connection | Yes (3 way handshake) | No |
| Reliability | Retransmits, ordered delivery | None |
| Flow / congestion control | Yes (slow start, cwnd) | No (app must handle) |
| Head of line blocking | Yes (one lost packet stalls the stream) | No |
| Use cases | HTTP/1.1, HTTP/2, DBs, most APIs | DNS, video calls, games, QUIC (HTTP/3) |

Slow start: new TCP connections begin with a small congestion window and ramp up, so short lived connections never reach full bandwidth. Another argument for connection reuse.

### 3. HTTP versions

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
|---|---|---|---|
| Transport | TCP | TCP | QUIC over UDP |
| Multiplexing | No (one request at a time per connection, browsers open about 6) | Yes, many streams on one connection | Yes, independent streams |
| Header compression | No | HPACK | QPACK |
| HOL blocking | At HTTP level | At TCP level (lost packet stalls all streams) | Solved per stream |
| Handshake | TCP + TLS | TCP + TLS | Combined, 1 RTT, 0-RTT resumption |
| Connection migration | No | No | Yes (switch WiFi to 4G without reconnect) |

HTTP/3 shines on lossy mobile networks. gRPC runs on HTTP/2.

### 4. TLS essentials

- TLS 1.3: 1 RTT handshake, forward secrecy by default, 0-RTT resumption (replay risk: only for idempotent requests).
- Certificates: chain of trust to a root CA; automate with ACME (Let's Encrypt).
- Termination points: at the CDN or LB (then HTTP or re-encrypted to backends). mTLS between services in zero trust setups (service mesh, week 38).

### 5. DNS

- Hierarchy: root -> TLD (.com) -> authoritative nameserver. Recursive resolvers cache by TTL.
- Records: A, AAAA, CNAME, MX, TXT, NS, SRV.
- Low TTLs (30 to 60 s) allow fast failover but increase resolver load; high TTLs are cheap but slow to change.
- DNS based load balancing and GeoDNS: return different IPs by region or health (Route 53 latency routing).
- Anycast: same IP announced from many locations; BGP routes users to the nearest. Used by CDNs and public DNS (1.1.1.1, 8.8.8.8).

### 6. CDN

- Caches static assets and cacheable API responses at edges near users.
- Push vs pull CDNs; cache keys; `Cache-Control`, `s-maxage`, `stale-while-revalidate`; purging/invalidation; signed URLs for private content.
- Edge compute (Cloudflare Workers, Vercel Edge) for auth checks, redirects, A/B, personalization at the edge.
- Origin shield: a mid tier cache to reduce origin load.

### 7. API styles

| Style | Strengths | Weaknesses | Use when |
|---|---|---|---|
| REST (JSON over HTTP) | Universal, cacheable (GET), simple tooling | Over/under fetching, many round trips for complex screens | Public APIs, CRUD, most services |
| gRPC (Protobuf over HTTP/2) | Fast binary encoding, strict contracts, streaming (client, server, bidi), codegen | Not browser native (needs gRPC-Web/Connect), harder to debug | Internal service to service, low latency, polyglot |
| GraphQL | Client picks fields, one round trip for complex views, strong schema | Caching harder, N+1 on the server (use DataLoader), query cost attacks (need depth/complexity limits) | Many client types with varied data needs |
| tRPC | End to end TS types with zero codegen | TS only, couples client and server | Full stack TS monorepo apps (you know the trade-off) |
| Webhooks | Push events to third parties | Delivery guarantees, security (HMAC), retries | Integrations (GitHub, Stripe) |

### 8. Realtime: polling, long polling, SSE, WebSockets

| Technique | How | Direction | Pros | Cons |
|---|---|---|---|---|
| Short polling | Client asks every N seconds | Client pull | Simple, works everywhere | Wasteful, latency up to N |
| Long polling | Server holds request until data or timeout | Pull, near realtime | Works through most proxies | Reconnect overhead, held connections |
| Server Sent Events | One long HTTP response, server streams `data:` lines | Server -> client | Simple, auto reconnect with `Last-Event-ID`, HTTP/2 friendly | One direction, text only |
| WebSocket | HTTP upgrade to a full duplex TCP channel | Both | Lowest overhead per message, bidirectional | Stateful connections complicate LB and scaling; need heartbeats, reconnection, backpressure |
| WebTransport | Over HTTP/3 | Both, datagrams + streams | Low latency, unreliable mode | Newer, less support |

LLM token streaming (ChatGPT style) usually uses **SSE**: one direction, simple, works with standard HTTP infrastructure.

```ts
// SSE with Hono
app.get('/events', (c) => streamSSE(c, async (stream) => {
  let id = Number(c.req.header('Last-Event-ID') ?? 0);
  while (!stream.aborted) {
    const events = await fetchEventsAfter(id);
    for (const e of events) { await stream.writeSSE({ id: String(e.id), event: e.type, data: JSON.stringify(e) }); id = e.id; }
    await stream.sleep(1000);
  }
}));
```

Scaling WebSockets is a whole topic (week 44): connection gateways, sticky routing, pub/sub fanout across gateway nodes, heartbeats, and connection limits per machine (file descriptors, memory per connection).

### 9. Serialization formats

JSON (human readable, slow, big), Protobuf (binary, schema, fast, backward compatible with field numbers), Avro (schema registry, Kafka friendly), MessagePack (binary JSON). Schema evolution rules: never reuse field numbers, add optional fields, do not change types.

## Drills

1. Explain "what happens when you type google.com" in 5 minutes, covering DNS, TCP, TLS, HTTP, CDN, rendering.
2. Calculate: a page needs 6 API calls from Mumbai to a US origin with no connection reuse, HTTP/1.1. Minimum time? Now with HTTP/2 and a warm connection? Now with an edge cache in Mumbai?
3. Pick the protocol for: stock ticker, chat, collaborative doc editing, LLM streaming, file upload progress, multiplayer game, mobile push when the app is closed (trick: none of these, platform push).

## POC: Realtime Transport Lab

### Problem

Build the same feature (a live order status tracker that updates every 1 to 5 seconds) four ways and measure.

### Requirements

- Server (Bun + Hono) generating status updates for 10,000 simulated orders.
- Four transports: short polling (every 2 s), long polling (30 s timeout), SSE (with `Last-Event-ID` resume), WebSocket (with heartbeats and reconnection).
- Load generator spawning 5,000 concurrent clients per transport (Node script or k6 with the websocket and SSE extensions).
- Measure per transport: server CPU, memory per connection, bandwidth, update latency (event created -> client received), requests per second.
- A gRPC variant of a simple internal call (`GetOrderStatus`) vs the same via REST JSON: measure payload size and latency (use Connect RPC for TS).
- Compare HTTP/1.1 vs HTTP/2 for a page loading 50 small resources (Caddy or Nginx with HTTP/2 locally).

### Architecture

```mermaid
flowchart LR
  subgraph Clients x 5000
    P[Short polling]
    LP[Long polling]
    S[SSE]
    W[WebSocket]
  end
  P & LP & S & W --> SRV[Bun + Hono server]
  GEN[Status generator] --> BUS[(In-process event bus)]
  BUS --> SRV
  SRV --> M[/metrics/]
```

### Deliverable table

| Transport | Update latency p50/p99 | Server CPU % | MB per 1k conns | Bandwidth | Req/s |
|---|---|---|---|---|---|
| Short polling | | | | | |
| Long polling | | | | | |
| SSE | | | | | |
| WebSocket | | | | | |

### Acceptance criteria

- [ ] All four transports deliver every update (no gaps) for a client that stays connected.
- [ ] SSE client reconnecting resumes from `Last-Event-ID` with no missed events.
- [ ] WebSocket server detects dead clients via heartbeat within 30 s and frees memory.
- [ ] Table filled with numbers and a written recommendation.

### Stretch goals

- Add HTTP/3 with Caddy and test on a throttled lossy network (`tc netem` on Linux) vs HTTP/2.
- Implement backpressure for slow WebSocket clients (drop or buffer policy, check `bufferedAmount`).

## Interview questions

1. What happens when you type a URL in the browser?
2. HTTP/1.1 vs HTTP/2 vs HTTP/3: what problem does each solve?
3. WebSockets vs SSE vs long polling: how do you choose?
4. REST vs gRPC vs GraphQL for a mobile app backend with many screens?
5. How does a CDN reduce latency? How do you invalidate CDN caches?
6. Why are new connections expensive and how do you avoid them?

## Common mistakes

- WebSockets for one directional updates (SSE is simpler).
- Forgetting heartbeats and reconnection logic.
- GraphQL without query cost limits.
- Ignoring TLS and TCP handshake costs in latency estimates.

## Rabbit hole

**Core**
- High Performance Browser Networking, Ilya Grigorik (free online book): https://hpbn.co
- MDN, An overview of HTTP: https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview
- Cloudflare Learning Center (DNS, CDN, TLS, HTTP/3): https://www.cloudflare.com/learning/

**Go deeper**
- What happens when (huge community answer): https://github.com/alex/what-happens-when
- MDN Server-sent events: https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
- MDN WebSockets API: https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
- gRPC introduction: https://grpc.io/docs/what-is-grpc/introduction/
- Connect RPC for TypeScript: https://connectrpc.com/docs/node/getting-started
- GraphQL learn: https://graphql.org/learn/
- HTTP/3 explained (Daniel Stenberg, free book): https://http3-explained.haxx.se

**Watch**
- Hussein Nasser, backend engineering and protocols (video channel): https://www.youtube.com/@hnasr

## Done checklist

- [ ] URL walkthrough explained aloud
- [ ] Transport lab with four transports measured
- [ ] gRPC vs REST comparison
- [ ] Journal entry written
