# Week 29: Scaling, Load Balancing, Reverse Proxies, and API Gateways

> Phase 2: High Level Design | Block F: Foundations | 12 to 15 hours

## Why this week matters

The first real scaling move in any system is going from one server to many. That requires stateless services, a load balancer in front, health checks, and a place for shared state. Then come API gateways for cross cutting concerns, and autoscaling to match load. This week you build that setup and break it on purpose.

## Learning outcomes

- Explain vertical vs horizontal scaling and their limits.
- Make services stateless; move sessions, files, and caches to shared stores.
- Compare L4 vs L7 load balancing and the main algorithms (round robin, weighted, least connections, least response time, IP hash, consistent hashing, power of two choices).
- Configure health checks, connection draining, timeouts, and retries at the LB.
- Explain reverse proxies, API gateways, BFFs, and service discovery.
- Explain autoscaling signals and pitfalls.

## Concepts

### 1. Vertical vs horizontal scaling

| | Vertical (scale up) | Horizontal (scale out) |
|---|---|---|
| How | Bigger machine | More machines |
| Limit | Largest instance size, cost grows superlinearly | Coordination, data consistency |
| Failure | Single point of failure | Redundancy built in |
| Complexity | None | LB, statelessness, distributed state |
| When | Databases first (often), early stage | Stateless app tier, always |

Underrated truth: a single modern Postgres box (64 cores, 512 GB RAM, NVMe) handles more than most startups ever need. Scale up the database first, scale out the stateless tier.

### 2. Stateless services

A service is stateless if any instance can handle any request. Move state out:

| State | Where it goes |
|---|---|
| Sessions | Signed cookies / JWT, or Redis session store |
| Uploaded files | Object storage (S3/MinIO) via presigned URLs |
| Caches | Redis (shared) or accept per instance caches as best effort |
| Background work | Queue + workers |
| WebSocket connections | Inherently stateful: isolate in a gateway tier (week 44) |
| Scheduled jobs | A scheduler with distributed locking (week 25) |

### 3. Load balancers: L4 vs L7

![Load balancing](../assets/images/load-balancing.png)

| | L4 (transport) | L7 (application) |
|---|---|---|
| Sees | IP, port, TCP/UDP | HTTP method, path, headers, cookies |
| Can do | Forward connections, very fast | Path routing, header rewrite, TLS termination, auth, rate limits, retries, compression |
| Examples | AWS NLB, IPVS, Maglev | Nginx, HAProxy, Envoy, AWS ALB, Traefik, Caddy |
| Cost | Lower | Higher (parses HTTP) |

### 4. Algorithms

| Algorithm | How | Good for | Watch out |
|---|---|---|---|
| Round robin | Next server in order | Identical servers, similar requests | Ignores load |
| Weighted round robin | Proportional to weights | Mixed instance sizes, canaries | Static weights |
| Least connections | Fewest active connections | Long or variable requests | Needs connection tracking |
| Least response time | Fastest recent responses | Heterogeneous latency | Feedback oscillation |
| Power of two choices | Pick 2 random, choose less loaded | Large fleets, distributed LBs | Nearly as good as global least load, cheap |
| IP hash / sticky sessions | Same client -> same server | Stateful apps (avoid if possible) | Uneven load, failover breaks sessions |
| Consistent hashing | Key -> server on a ring | Cache affinity, WebSocket routing by user | Hot keys |

### 5. Health checks, draining, and timeouts

- **Liveness** (is the process alive?) vs **readiness** (can it take traffic now: DB connected, warmed up?). The LB uses readiness.
- Active checks (LB polls `/health/ready`) and passive checks (mark unhealthy after N failed real requests, outlier detection in Envoy).
- **Connection draining** on deploy: stop sending new requests, let in flight ones finish (handle `SIGTERM` gracefully in Node: stop accepting, wait, close pools).
- Timeouts at every hop, decreasing inward: client 30 s > LB 25 s > app 20 s > DB statement 5 s. Otherwise outer layers give up while inner layers keep working (wasted work).
- LB retries only on idempotent requests and only on safe errors (connection refused, 502/503), with a retry budget.

```ts
// graceful shutdown for Bun/Node
let shuttingDown = false;
process.on('SIGTERM', async () => {
  shuttingDown = true;                                 // readiness now returns 503
  await sleep(10_000);                                 // let the LB notice and drain
  server.stop();                                       // stop accepting
  await Promise.all([db.end(), redis.quit()]);
  process.exit(0);
});
app.get('/health/ready', (c) => (shuttingDown ? c.text('draining', 503) : c.text('ok')));
```

### 6. Reverse proxy, API gateway, BFF

- **Reverse proxy:** sits in front of servers; TLS termination, compression, static files, buffering slow clients (protects Node from slowloris style slow clients), caching.
- **API gateway:** a reverse proxy plus API concerns: authentication, rate limiting, request validation, routing to services, API keys, quotas, transformations, analytics (Kong, Tyk, AWS API Gateway, Envoy based gateways).
- **BFF (backend for frontend):** a gateway per client type (web BFF, mobile BFF) aggregating and shaping data for that client. In Next.js apps, route handlers and server components often act as the BFF.

```mermaid
flowchart LR
  M[Mobile app] --> MB[Mobile BFF]
  W[Web app] --> WB[Web BFF / Next.js server]
  P[Partners] --> GW[Public API gateway<br/>keys, quotas]
  MB & WB & GW --> S1[Users svc] & S2[Orders svc] & S3[Catalog svc]
```

### 7. Service discovery

How does a gateway find the current IPs of service instances?
- **Client side:** client queries a registry (Consul, etcd) and load balances itself.
- **Server side:** client calls a stable name; the platform routes (Kubernetes Services + kube-proxy, AWS ALB target groups).
- DNS based (Kubernetes DNS, SRV records). In Kubernetes you mostly get this for free.

### 8. Autoscaling

- Signals: CPU, request rate per instance, p95 latency, queue depth (for workers), custom metrics (event loop lag for Node!).
- Pitfalls: scale up too slow (cold starts, image pulls), flapping (add stabilization windows), scaling the app beyond what the DB can take (the DB becomes the bottleneck, connection storms), scaling on CPU for I/O bound services (CPU stays low while latency explodes).
- Serverless (Lambda, Vercel functions) scales per request but has cold starts and connection limits to databases (use poolers like Neon's or PgBouncer, or HTTP based DB drivers).

## Drills

1. Draw the request path for one of your deployed projects (Vercel, Neon, etc.): where is the LB, where is TLS terminated, where are timeouts set?
2. Compute: 8 app instances x pool size 20 = 160 connections. Postgres `max_connections` = 100. What breaks during a deploy that briefly doubles instances? Fix it.
3. Explain power of two choices and why it works so well.

## POC: Load Balanced Stateless Service with Chaos

### Architecture

```mermaid
flowchart LR
  K6[k6 load] --> NG[Nginx L7 LB<br/>or HAProxy / Caddy]
  NG --> A1[app-1] & A2[app-2] & A3[app-3]
  A1 & A2 & A3 --> R[(Redis: sessions + cache)]
  A1 & A2 & A3 --> PG[(Postgres via PgBouncer)]
  A1 & A2 & A3 --> MINIO[(MinIO: uploads)]
```

### Requirements

- docker-compose with Nginx, 3 app replicas (Hono on Bun), Redis, Postgres, PgBouncer, MinIO.
- App features: login (session in Redis), profile read/write (Postgres), avatar upload via presigned URL (MinIO), `/whoami` returns instance id.
- Nginx: round robin, then least_conn; passive health checks (`max_fails`, `fail_timeout`); timeouts; `proxy_next_upstream` only for idempotent methods.
- Graceful shutdown with readiness drain in the app.
- Experiments under constant k6 load (500 req/s):
  1. Kill one instance (`docker kill`): count errors.
  2. Graceful stop (`docker stop`, SIGTERM): count errors (should be 0).
  3. Add a 4th instance live.
  4. Make one instance slow (inject 300 ms latency): compare round robin vs least_conn p99.
  5. Turn off Redis: what breaks? (Sessions. Design degradation: read only mode?)
- Bonus: switch to Caddy or Traefik and compare config ergonomics.

### Acceptance criteria

- [ ] Graceful stop during load: 0 failed requests.
- [ ] Hard kill during load: errors limited to in flight requests on that instance; recovery under 10 s.
- [ ] least_conn beats round robin on p99 with one slow instance (numbers in README).
- [ ] Sessions survive instance death (login once, hit all instances).
- [ ] Total DB connections never exceed PgBouncer limits even with 6 instances.

### Stretch goals

- Run the same on a local Kubernetes (kind or k3d) with readiness probes, a Service, and an HPA on CPU.
- Implement power of two choices in a tiny custom LB in Bun and compare.

## Interview questions

1. How do you scale a web application from 1 to 1 million users? (Classic: walk the steps.)
2. L4 vs L7 load balancers?
3. Which LB algorithm for long lived WebSocket connections? For short API calls on mixed instance sizes?
4. How do you deploy without dropping requests?
5. What is an API gateway and what belongs in it vs in services?
6. Why is autoscaling the app tier sometimes dangerous for the database?

## Common mistakes

- Sticky sessions as the scaling strategy.
- LB retries on non idempotent POSTs (double orders).
- Same timeout at every layer.
- Liveness checks that depend on the DB (DB blip restarts every pod: cascading failure).

## Rabbit hole

**Core**
- Nginx HTTP load balancing: https://nginx.org/en/docs/http/load_balancing.html
- Cloudflare, What is load balancing: https://www.cloudflare.com/learning/performance/what-is-load-balancing/
- The Twelve-Factor App: https://12factor.net

**Go deeper**
- The Power of Two Random Choices (survey paper): https://www.eecs.harvard.edu/~michaelm/postscripts/handbook2001.pdf
- Google Maglev load balancer (paper): https://research.google/pubs/maglev-a-fast-and-reliable-software-network-load-balancer/
- Envoy architecture overview: https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/arch_overview
- HAProxy blog, load balancing algorithms: https://www.haproxy.com/blog/
- Kubernetes probes: https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/
- Sam Newman, Backends for Frontends: https://samnewman.io/patterns/architectural/bff/

**Watch**
- Gaurav Sen, load balancing and consistent hashing (video): https://www.youtube.com/@gkcs

## Done checklist

- [ ] Own deployment request path drawn
- [ ] Load balanced lab with 5 chaos experiments documented
- [ ] Journal entry written
