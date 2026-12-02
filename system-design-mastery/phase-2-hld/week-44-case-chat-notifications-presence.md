# Week 44: Case Study, Chat (WhatsApp/Slack), Notifications, and Presence

> Phase 2: High Level Design | Block I: Case Studies | 12 to 15 hours

## Why this week matters

Chat is the classic realtime system design problem: millions of long lived connections, low latency delivery, ordering, offline delivery, read receipts, group fanout, presence, push notifications, and storage of billions of messages per day. It combines WebSockets (week 28), stateful routing (week 33), pub/sub (week 37), wide column storage (week 31), and reliability (week 39). It also maps directly to the real-time chat app you want to build.

## Case: Chat System

### 1. Requirements

Functional:
- 1:1 and group chats (groups up to 1,000 members; Slack-like channels larger).
- Send and receive text messages in real time; media via attachments.
- Message history with sync across multiple devices per user.
- Delivery status: sent, delivered, read (per recipient in 1:1; aggregated in groups).
- Online/last seen presence; typing indicators.
- Push notifications when offline.

Non functional:
- Delivery latency p99 under 300 ms when both online in the same region.
- Messages never lost after the server acks "sent"; delivered exactly once to the UI (dedupe on client).
- Ordering: messages within a conversation appear in the same order for all participants.
- Scale: 500M DAU, 50 messages/user/day.
- End to end encryption (discuss; WhatsApp uses the Signal protocol).

### 2. Estimates

```
Messages/day:          500M x 50 = 25B/day -> ~290k/s avg, ~1M/s peak
Concurrent connections: ~30% of DAU online at peak = 150M WebSockets
Connections per gateway node: ~500k (tuned, epoll, small per-conn memory) -> ~300 gateway nodes (+ headroom)
Message size:          ~200 B text + metadata ~ 300 B -> 25B x 300 B = 7.5 TB/day -> 2.7 PB/year before replication
Fanout bandwidth:       group messages multiply deliveries (avg group size matters)
```

Conclusions: a stateful connection tier separate from stateless services; a write optimized message store partitioned by conversation; media out of band to object storage; aggressive retention/tiering decisions.

### 3. API and protocol

WebSocket (or MQTT, which WhatsApp historically used a variant of) for realtime; HTTPS for history and media.

```jsonc
// client -> server
{ "t": "send", "clientMsgId": "c_8f3...", "convId": "cv_12", "body": "hi", "sentAt": 1733126400000 }
{ "t": "ack", "convId": "cv_12", "upToSeq": 1042 }          // delivered/read watermark
{ "t": "typing", "convId": "cv_12" }

// server -> client
{ "t": "sent", "clientMsgId": "c_8f3...", "seq": 1043, "msgId": "m_..." }   // server accepted, assigned order
{ "t": "msg", "convId": "cv_12", "seq": 1043, "from": "u_7", "body": "hi", "ts": ... }
{ "t": "receipt", "convId": "cv_12", "userId": "u_9", "readUpToSeq": 1043 }
```

```http
GET /v1/conversations/{id}/messages?beforeSeq=1000&limit=50     (history paging)
GET /v1/sync?since=<per-conversation watermarks>                 (reconnect catch up)
POST /v1/media/uploads -> presigned URL                          (week 42)
```

### 4. Data model

Per conversation, messages ordered by a **per conversation sequence number** assigned by the server (monotonic within the conversation, which gives total order per chat without global coordination).

Wide column store (Cassandra/ScyllaDB):

```sql
-- partition by (conversation, time bucket) to bound partition size; cluster by seq
CREATE TABLE messages (
  conv_id      text,
  bucket       int,          -- e.g. seq / 10000 or month number
  seq          bigint,
  msg_id       text,
  sender_id    text,
  client_msg_id text,
  body         text,
  attachments  text,         -- JSON
  created_at   timestamp,
  PRIMARY KEY ((conv_id, bucket), seq)
) WITH CLUSTERING ORDER BY (seq DESC);
```

Relational metadata (Postgres): users, conversations, members (with `last_read_seq`, `last_delivered_seq`, mute settings), devices (push tokens).

```sql
CREATE TABLE conversation_members (
  conv_id             text NOT NULL,
  user_id             text NOT NULL,
  role                text NOT NULL DEFAULT 'member',
  last_delivered_seq  bigint NOT NULL DEFAULT 0,
  last_read_seq       bigint NOT NULL DEFAULT 0,
  muted_until         timestamptz,
  PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX ON conversation_members (user_id);    -- "my conversations" list

CREATE TABLE user_inbox (                          -- per user conversation list ordering
  user_id        text NOT NULL,
  conv_id        text NOT NULL,
  last_msg_seq   bigint NOT NULL,
  last_msg_at    timestamptz NOT NULL,
  unread_count   int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, conv_id)
);
CREATE INDEX ON user_inbox (user_id, last_msg_at DESC);
```

Sequence allocation: Redis `INCR seq:{conv_id}` (fast, persisted with AOF, with a recovery path from the max stored seq), or the conversation's owning chat service instance allocates in memory (conversation sharded to one owner via consistent hashing).

### 5. Architecture

![Chat system](../assets/images/chat-system.png)

Send flow:
1. Client A sends over its WebSocket to gateway G1.
2. G1 forwards to the chat service (stateless, or conversation owner by consistent hash).
3. Chat service dedupes by `clientMsgId`, assigns `seq`, persists to the message store (quorum write), returns `sent` ack to A (this ack means durable).
4. Chat service looks up the members, then for each member's online devices finds their gateway in the session registry (Redis: `user -> [gateway, connId]`), and publishes to that gateway's channel (Redis Pub/Sub or Kafka topic per gateway).
5. Gateway G2 pushes to B's socket; B's client acks delivery (watermark), which updates `last_delivered_seq` and emits a receipt to A.
6. Offline members: push notification service (APNs/FCM) with collapse keys; on reconnect, the client syncs from its watermarks.

### 6. Deep dives

**Connection gateways:**
- Stateful, so deploys must drain (tell clients to reconnect elsewhere with jitter to avoid reconnect storms).
- Heartbeats (ping/pong every 20 to 30 s) to detect dead connections and keep NAT mappings alive.
- Per connection memory budget (buffers); backpressure for slow clients (drop typing events first, never drop messages: they are in the store, client will sync).
- L4 load balancing for sockets; consistent hashing by user id is optional (registry lookup works without it).

**Ordering and exactly once display:**
- Server assigned per conversation `seq` defines order; clients render by `seq`, not by local clock.
- Client retries with the same `clientMsgId`; server dedupes (unique index on `(conv_id, client_msg_id)` or a Redis set with TTL).
- Gaps detected by clients (received seq 1045 after 1043) trigger a sync for the missing range.

**Group fanout:**
- Small groups: fanout on write to each member's gateways (as above).
- Large channels (Slack, Discord servers with 100k+ members): do not push the full message to everyone; push to online, subscribed, active viewers; others fetch on open (fanout on read). Discord groups users by "guild" processes for this.
- Receipts in big groups: aggregate ("read by 37"), store per user watermarks, not per message per user rows.

**Presence:**
- Gateways set `presence:{user}` with a TTL refreshed by heartbeats; on disconnect, set `last_seen`.
- Fanout presence only to users who are currently viewing that contact or conversation (subscriptions), not to every contact: presence fanout can exceed message traffic.
- Typing indicators: ephemeral, best effort, never persisted, rate limited.

**Multi device sync:** each device keeps per conversation watermarks; on connect, `GET /sync` returns conversations with `last_msg_seq > device watermark`; then page messages. Read state syncs across devices via the member's `last_read_seq`.

**Storage at scale:** partition by conversation + bucket to keep partitions bounded (Discord's Cassandra -> ScyllaDB story is required reading); tier old messages to cheaper storage; media in object storage with CDN.

**End to end encryption:** server stores ciphertext only; key exchange (X3DH) and the Double Ratchet (Signal protocol); multi device complicates it (each device has keys; messages encrypted per device). Implication for design: server side search and moderation are not possible on content.

## Case: Notification System

### Requirements
Send notifications across push (APNs/FCM), email, SMS, in-app; user preferences and quiet hours; templates and localization; dedupe; rate limits per user; priority (OTP immediate, marketing batched); tracking (delivered, opened); scale: 100M notifications/day with spikes.

### Architecture

```mermaid
flowchart LR
  SRC[Producers: services, campaigns] --> API[Notification API<br/>validate, idempotency]
  API --> PREF[Preferences + quiet hours<br/>+ frequency caps]
  PREF --> RT{Priority router}
  RT -->|critical: OTP| QH[(high priority queue)]
  RT -->|normal| QN[(normal queue)]
  RT -->|bulk: marketing| QB[(bulk queue, scheduled)]
  QH & QN & QB --> W[Channel workers<br/>render template, per provider rate limits]
  W --> APNS[APNs] & FCM[FCM] & SES[Email provider] & SMS[SMS provider]
  W --> LOG[(delivery log)]
  APNS & FCM & SES & SMS -.webhooks.-> LOG
```

Key points: separate queues per priority and channel (bulkheads); provider failover; idempotency key per notification; collapse keys for push; token cleanup when APNs/FCM report invalid tokens; in-app notifications stored in a per user inbox table (same shape as `user_inbox`).

## Drills

1. Timed 45 minute mock: WhatsApp.
2. Estimate gateway count and memory for 150M connections at 30 KB per connection.
3. Design group read receipts storage for a 1,000 member group.

## POC: Multi Gateway WebSocket Chat (your chat app's backbone)

### Architecture

```mermaid
flowchart LR
  C1[clients] --> LB[Nginx L4/L7<br/>WebSocket upgrade]
  C2[clients] --> LB
  LB --> G1[gateway-1<br/>Bun WS] & G2[gateway-2<br/>Bun WS]
  G1 & G2 <--> RS[(Redis: session registry,<br/>presence TTLs, pub/sub per gateway)]
  G1 & G2 --> CS[chat service<br/>seq, dedupe, fanout]
  CS --> SC[(ScyllaDB or Postgres messages)]
  CS --> PG[(Postgres: users, convs, members, inbox)]
  CS --> PUSH[push worker stub]
```

### Requirements

- Bun native WebSockets (very efficient) for gateways; JWT auth on connect; heartbeats; graceful drain on SIGTERM with a reconnect hint.
- Chat service: send (dedupe by clientMsgId, seq via Redis INCR, persist), fanout through the registry and Redis pub/sub channels per gateway, delivered/read watermarks, receipts.
- Storage: messages in ScyllaDB (docker) with the schema above (or Postgres partitioned by conversation hash if you prefer; document the trade-off).
- Sync endpoint and history paging by seq.
- Presence with TTL + subscriptions; typing indicators (ephemeral).
- Offline: enqueue a push job (stub logs it).
- Load test: 50k concurrent WebSocket clients across 2 gateways (a Node or Bun load script; raise `ulimit -n`), 5k msgs/s; measure delivery latency end to end (sender timestamp to receiver timestamp) p50/p99, memory per connection, CPU.
- Chaos: kill a gateway: clients reconnect to the other, sync, no lost messages; verify no duplicates rendered (client side dedupe by seq).

### Acceptance criteria

- [ ] Delivery p99 under 100 ms at 5k msgs/s locally.
- [ ] Killing a gateway loses zero acknowledged messages; reconnect and sync restore every client's state.
- [ ] Group of 500 members: one message fans out correctly; read receipts aggregate.
- [ ] Memory per idle connection measured and reported.

### Stretch goals

- Large channel mode with fanout on read for channels over 1,000 members.
- Add the notification system with priority queues and provider failover.
- E2EE demo for 1:1 using libsignal (or a simplified X25519 + AES-GCM scheme) so the server stores ciphertext only.

## Interview questions

1. Design WhatsApp. How does a message get from A to B? What if B is offline?
2. How do you guarantee message ordering in a conversation?
3. How do you scale to 100M concurrent WebSocket connections?
4. How do you implement read receipts in large groups efficiently?
5. How does presence work, and how do you stop it from overloading the system?
6. Design a notification service that sends OTPs, reminders, and marketing campaigns.

## Common mistakes

- Using wall clock timestamps for message order.
- Acking "sent" before the message is durable.
- Broadcasting presence to all contacts.
- One giant partition per conversation forever.
- Forgetting multi device.

## Rabbit hole

**Core**
- Discord, How Discord Stores Trillions of Messages: https://discord.com/blog/how-discord-stores-trillions-of-messages
- Slack, Real-time Messaging architecture: https://slack.engineering/real-time-messaging/
- Hello Interview, WhatsApp breakdown: https://www.hellointerview.com/learn/system-design/problem-breakdowns/whatsapp

**Go deeper**
- Discord, How Discord Stores Billions of Messages (the earlier Cassandra post): https://discord.com/blog/how-discord-stores-billions-of-messages
- Discord, How Discord Scaled Elixir to 5,000,000 Concurrent Users: https://discord.com/blog/how-discord-scaled-elixir-to-5-000-000-concurrent-users
- Signal protocol documentation: https://signal.org/docs/
- Bun WebSockets docs: https://bun.sh/docs/api/websockets
- Firebase Cloud Messaging architecture: https://firebase.google.com/docs/cloud-messaging/fcm-architecture
- ScyllaDB docs, data modeling: https://docs.scylladb.com

**Watch**
- ByteByteGo, Design a chat system (video): https://www.youtube.com/@ByteByteGo

## Done checklist

- [ ] Timed WhatsApp mock scored
- [ ] Gateway and receipts drills
- [ ] Chat POC with 50k connections, chaos, and latency numbers
- [ ] Journal entry written
