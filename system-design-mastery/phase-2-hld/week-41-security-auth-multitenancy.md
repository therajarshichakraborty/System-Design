# Week 41: Security, Authentication, Authorization, and Multi Tenancy

> Phase 2: High Level Design | Block H: Architecture and Operations | 12 to 15 hours

## Why this week matters

Security is a design property, not a feature added later. Every HLD answer should mention authentication, authorization, tenant isolation, secrets, encryption, and abuse prevention. For SaaS (ShipFlow, ReviewRay), tenant isolation bugs are existential: one leaked query across tenants is a breach. This week builds a multi tenant API with defence in depth.

## Learning outcomes

- Distinguish authentication (who are you) from authorization (what can you do).
- Compare sessions vs JWTs, and explain OAuth 2.0 / OIDC flows (authorization code + PKCE, client credentials).
- Model authorization with RBAC, ABAC, and ReBAC (Zanzibar style); centralize policy decisions.
- Design multi tenant isolation (silo, bridge, pool) with Postgres Row Level Security as a safety net.
- Handle secrets, encryption in transit and at rest, key rotation, hashing passwords and API keys, and the OWASP top risks.

## Concepts

### 1. Authentication

**Passwords:** hash with argon2id (or bcrypt/scrypt), never SHA-256 alone; rate limit login; breach checks (HIBP k-anonymity API); MFA (TOTP, WebAuthn/passkeys).

**Sessions vs JWT:**

| | Server side sessions (opaque id in cookie) | JWT (self contained signed token) |
|---|---|---|
| Revocation | Instant (delete session) | Hard until expiry (needs denylist or short TTL + refresh tokens) |
| Scaling | Needs a session store (Redis) | Stateless verification |
| Size | Small cookie | Larger (claims) |
| Best for | First party web apps | Service to service, mobile with short lived access tokens, federated identity |

Common production pattern: short lived access token (5 to 15 min JWT) + long lived refresh token (opaque, stored server side, rotated on use, reuse detection). Cookies: `HttpOnly`, `Secure`, `SameSite=Lax` or `Strict`, plus CSRF protection for cookie auth.

### 2. OAuth 2.0 and OpenID Connect

- OAuth 2.0 is **delegated authorization** ("let app X access my GitHub repos"). OIDC adds **authentication** on top (ID token: who the user is).
- **Authorization code + PKCE:** the standard for web and mobile apps.

```mermaid
sequenceDiagram
  participant U as User browser
  participant A as Your app
  participant IdP as Identity provider (GitHub, Google)
  U->>A: Login
  A->>A: create code_verifier, code_challenge = SHA256(verifier), state
  A-->>U: redirect to IdP /authorize?client_id&redirect_uri&scope&state&code_challenge
  U->>IdP: authenticate + consent
  IdP-->>U: redirect to app /callback?code&state
  U->>A: /callback?code&state
  A->>A: verify state
  A->>IdP: POST /token (code + code_verifier + client secret)
  IdP-->>A: access_token (+ id_token, refresh_token)
  A->>A: create own session for the user
```

- **Client credentials:** machine to machine.
- **GitHub Apps** (ReviewRay!): app authenticates with a JWT signed by its private key, exchanges it for short lived installation tokens scoped to the repos of one installation. Webhooks verified with HMAC SHA-256 signatures (`X-Hub-Signature-256`) using constant time comparison.

Use a library or provider (Better Auth, Clerk, Auth.js, Keycloak, Auth0) rather than writing OAuth by hand, but understand the flow.

### 3. Authorization models

| Model | Idea | Example rule | Good for |
|---|---|---|---|
| RBAC | Permissions attached to roles, roles to users | admin can delete projects | Most SaaS, simple and auditable |
| ABAC | Policies over attributes of user, resource, environment | user.department == doc.department AND time in business hours | Fine grained enterprise rules |
| ReBAC | Permissions derived from relationships in a graph | user can view doc if member of a team that owns the folder containing the doc | Google Drive, GitHub, Notion style sharing |

Zanzibar (Google) stores relation tuples (`doc:42#viewer@team:7#member`) and answers `check(user, permission, object)` with consistency tokens. Open source implementations: SpiceDB, OpenFGA, Ory Keto. Policy engines: OPA (Rego), Cedar (AWS).

Design principles:
- **Centralize the decision** (`authorize(actor, action, resource)`), enforce at every entry point (API, jobs, webhooks, websockets).
- **Deny by default.**
- Check authorization on the **resource**, not just the route (IDOR: `GET /invoices/123` must check that invoice 123 belongs to the caller's tenant).
- Filter lists by permission in the query (not after fetching).
- Audit every permission change.

### 4. Multi tenancy

![Multi tenancy models](../assets/images/multitenancy-models.png)

| Model | Isolation | Cost per tenant | Ops complexity | When |
|---|---|---|---|---|
| Silo (DB or stack per tenant) | Strongest | Highest | Many databases to migrate and monitor | Enterprise, regulated, noisy neighbours |
| Bridge (schema per tenant) | Medium | Medium | Migrations x N schemas | Mid market, moderate tenant counts |
| Pool (shared tables, tenant_id) | Logical only | Lowest | Simplest | Most SaaS, many small tenants |

Hybrid is common: pool for small tenants, silo for big enterprise customers (directory based routing from week 33).

**Postgres Row Level Security as a safety net:**

```sql
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;         -- applies to table owner too

CREATE POLICY tenant_isolation ON projects
  USING (org_id = current_setting('app.org_id')::uuid)
  WITH CHECK (org_id = current_setting('app.org_id')::uuid);

-- app connects as a non owner role without BYPASSRLS, and per transaction:
SET LOCAL app.org_id = '7f1c...';
```

Careful: with connection pooling in transaction mode, use `SET LOCAL` inside each transaction so the setting never leaks to the next borrower of the connection.

Other tenancy concerns: per tenant rate limits and quotas (week 39), noisy neighbour isolation (bulkheads, separate queues per tier), per tenant encryption keys for enterprise, data residency (region per tenant), tenant aware caching keys (`t:{org}:...`), tenant scoped search indexes, deleting all of a tenant's data on request.

### 5. Secrets and encryption

- Secrets in a manager (AWS Secrets Manager, Vault, Doppler, Infisical), not in git or images; rotate; least privilege per service.
- **In transit:** TLS everywhere, mTLS between services in zero trust networks.
- **At rest:** disk/volume encryption (default in clouds) plus application level encryption for highly sensitive fields (envelope encryption: data key encrypts data, KMS master key encrypts data key).
- **Hash, do not encrypt** things you only need to verify: passwords (argon2id), API keys (SHA-256 is fine since keys are high entropy random), invite and reset tokens.
- Signing: HMAC for webhooks, asymmetric (Ed25519/RS256) for tokens verified by many parties.

### 6. OWASP and abuse

OWASP Top 10 (web) and API Security Top 10 highlights: broken object level authorization (IDOR), broken authentication, excessive data exposure, lack of rate limiting, injection (SQL, command, prompt injection for LLM apps), SSRF (server fetching user supplied URLs: block internal IP ranges, use an egress proxy), security misconfiguration, vulnerable dependencies (lockfiles, Dependabot/Renovate, `npm audit`, SBOMs), insufficient logging.

DDoS and bots: CDN/WAF, rate limits, CAPTCHAs on sensitive flows, anomaly detection.

## Drills

1. Threat model (STRIDE) one of your projects: list 10 threats and mitigations.
2. Find every place in a past project where a resource is fetched by id; verify tenant/ownership checks.
3. Design the authorization model for Google Drive style sharing (owner, editor, commenter, viewer, inherited from folders, shared links). Write it as relation tuples.

## POC: Secure Multi Tenant API

### Requirements

- Auth: Better Auth (or Auth.js) with GitHub OAuth (authorization code + PKCE), email magic link, sessions in Postgres or Redis, MFA with TOTP (stretch: passkeys).
- Organizations with memberships and roles (owner, admin, member, viewer); invitations (hashed tokens, expiry).
- Authorization: a central `authorize(actor, action, resource)` with RBAC policies in code; then add one ReBAC feature with OpenFGA or SpiceDB (projects shared with specific teams).
- Data isolation: pool model with `org_id`, RLS policies on every tenant table, `SET LOCAL app.org_id` per transaction, app DB role without BYPASSRLS.
- API keys per org: generated once (`sk_live_` + 32 random bytes base62), stored as SHA-256 hash with prefix, scopes, last used, revoke.
- Webhook endpoint for GitHub with HMAC verification and replay protection (delivery id dedupe).
- Audit log for auth and permission events.
- Security tests:
  - IDOR test suite: every route tested with a resource from another org (must 404).
  - RLS test: a deliberately buggy query without `WHERE org_id` still returns only the current org's rows.
  - SSRF test on a "fetch preview of URL" feature (block 127.0.0.1, 169.254.169.254, private ranges, DNS rebinding).
  - Session fixation, CSRF on cookie routes.

### Database design (additions)

```sql
CREATE TABLE sessions (
  id            text PRIMARY KEY,                 -- random 256 bit, stored hashed if you prefer
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  ip            inet,
  user_agent    text,
  mfa_verified  boolean NOT NULL DEFAULT false
);
CREATE INDEX ON sessions (user_id);

CREATE TABLE api_keys (
  id          uuid PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  prefix      text NOT NULL,
  key_hash    bytea NOT NULL UNIQUE,
  scopes      text[] NOT NULL,
  created_by  uuid NOT NULL,
  last_used_at timestamptz,
  revoked_at  timestamptz
);

CREATE TABLE webhook_deliveries_seen (
  source        text NOT NULL,                    -- 'github'
  delivery_id   text NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, delivery_id)
);
```

### Acceptance criteria

- [ ] IDOR suite: 100% of routes return 404 for cross org resources.
- [ ] RLS catches a deliberately missing tenant filter (test proves it).
- [ ] API keys never stored or logged in plaintext (grep logs in test).
- [ ] Forged webhook (bad signature) rejected; replayed delivery ignored.
- [ ] SSRF tests pass, including a DNS name resolving to 127.0.0.1.

### Stretch goals

- Per tenant encryption key for a sensitive field (envelope encryption with a local KMS stand-in).
- Move one big tenant to a silo database with directory routing.

## Interview questions

1. Sessions vs JWTs: trade-offs? How do you revoke JWTs?
2. Explain the OAuth authorization code flow with PKCE. Why PKCE?
3. RBAC vs ABAC vs ReBAC; how would you implement Google Docs sharing?
4. How do you guarantee tenant isolation in a shared database?
5. How do you store API keys and passwords?
6. What is SSRF and how do you prevent it?

## Common mistakes

- Authorization only at the route level.
- Long lived JWTs with no revocation.
- RLS enabled but the app connects as the table owner (bypasses policies) or with BYPASSRLS.
- `SET` instead of `SET LOCAL` with pooled connections (tenant context leaks).
- Logging secrets and tokens.

## Rabbit hole

**Core**
- OWASP Top 10: https://owasp.org/www-project-top-ten/
- OWASP API Security Top 10: https://owasp.org/API-Security/
- OWASP Cheat Sheet Series: https://cheatsheetseries.owasp.org/
- PostgreSQL Row Security Policies: https://www.postgresql.org/docs/current/ddl-rowsecurity.html

**Go deeper**
- OAuth 2.0 simplified (Aaron Parecki): https://www.oauth.com
- OAuth 2.0 site: https://oauth.net/2/
- RFC 7636 (PKCE): https://www.rfc-editor.org/rfc/rfc7636
- Zanzibar: Google's Consistent, Global Authorization System (paper): https://www.usenix.org/conference/atc19/presentation/pang
- OpenFGA docs: https://openfga.dev/docs
- SpiceDB docs: https://authzed.com/docs
- AWS SaaS Lens (tenant isolation): https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/saas-lens.html
- GitHub Apps, authenticating: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/about-authentication-with-a-github-app
- GitHub, validating webhook deliveries: https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
- Better Auth docs: https://www.better-auth.com/docs

## Done checklist

- [ ] STRIDE threat model of a project
- [ ] Drive sharing model as relation tuples
- [ ] Secure multi tenant API with all security tests green
- [ ] Journal entry written
