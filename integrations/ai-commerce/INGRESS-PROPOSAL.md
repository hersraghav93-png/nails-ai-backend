# Exact proposed HTTPS test ingress — approval required before creation

Historical proposal, subsequently approved with a **WhatsApp-only** public route restriction. The actual resources and verified configuration are in [PHASE3.md](PHASE3.md). Instagram, Messenger and every Resend route remain denied publicly. Original pre-approval status and broader route table below describe the proposal, not current activation.

## Proposed resources and configuration

| Item | Exact proposal |
| --- | --- |
| Existing account/zone | Existing Cloudflare account managing `nailsbydivya.store`; verify ownership and hostname availability before creation |
| New named tunnel | `nbd-ai-commerce-test` |
| New public hostname | `commerce-test.nailsbydivya.store` |
| New DNS record | Proxied CNAME `commerce-test` → `<new-tunnel-UUID>.cfargotunnel.com`; do not overwrite an existing record |
| Edge protocol | HTTPS with certificate verification before Meta/Resend registration |
| Tunnel origin | `http://127.0.0.1:8850`; explicit host header `commerce-test.nailsbydivya.store` |
| Private guard target | `http://127.0.0.1:8848`; no dynamic upstream URL |
| Database | A dedicated persistent **local test** PostgreSQL database named `nbd_ai_test*`; explicitly apply `schema.sql` then `phase2.sql` only |
| Inference and sends | Disabled; global inference/outbound/marketing kill switches enabled; no live provider transport |
| Recurring infrastructure | ₹0 additional target: existing desktop/PostgreSQL/Cloudflare; no Worker, paid Access plan, paid queue, Redis, Render worker or new cloud database |
| Production blast radius | One new test DNS name only after approval; no apex/www/mail record changes, storefront build, production Render deployment, production environment edit or production migration |

`tunnel.proposed.yml` is the exact local routing template. The new tunnel UUID and its credential file can only be obtained after tunnel creation is approved. Credentials belong in `C:/Users/Raghav/AppData/Local/NBD-AI-Commerce/tunnel/credentials.json`, outside the repository and outside all runtime AppContainer grants. `cloudflared` is not currently provisioned by this task; obtain/verify the official binary when this proposal is approved. It must run hidden/non-interactively only for supervised test sessions, not as an unattended permanent service in this phase.

Cloudflare documents that [published applications use the tunnel UUID DNS route and do not require a paid Access plan](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/). The connector [initiates outbound connections](https://developers.cloudflare.com/tunnel/concepts/); no inbound router/firewall port needs to be opened. This is small JSON webhook/form traffic, not a media proxy. Account eligibility and the current free offering must still be verified at creation; do not accept an upgrade or a charge. If outbound connectivity is restricted, check the [current connector requirements](https://developers.cloudflare.com/tunnel/get-started/) before changing any network rule.

## Public route allowlist

| Route | Permitted methods | Admission |
| --- | --- | --- |
| `/meta/whatsapp` | GET/POST | Independent challenge token / exact raw Meta HMAC, then test business/subject allowlists |
| `/meta/instagram` | GET/POST | Same, with Instagram object/account binding |
| `/meta/messenger` | GET/POST | Same, with Page/account binding |
| `/p2/email/webhook` | POST | Separate Resend/Svix secret, timestamp tolerance and dedupe |
| `/p2/email/confirm/<random-token>` | GET/POST | Hashed expiring single-use token; GET has no consent effect |
| `/p2/email/unsubscribe/<random-token>` | GET/POST | Unsubscribe-only token; GET has no consent effect, POST is immediate |

Everything else is denied by the guard, including `/ops`, `/tools`, `/chat`, `/api/admin`, account endpoints, website session/event exchange and the personal Hermes API. Authorization/cookie/forwarded headers are not passed through the public proxy. Payloads are capped at 256 KiB, token form bodies at 2 KiB, and backend responses at 64 KiB. The guard does not log tokens, request URLs/bodies, customer IDs or signatures. Requests are acknowledged only after the backend returns from durable processing. Offline/storage failures return retryable errors; the tunnel itself is not a durable queue.

No browser-login Access policy is proposed on the Meta callback: Meta cannot complete a human login. The raw provider signature, narrow routes, test-account binding, body limits and the application's durable admission checks are the authentication boundary. Operator functions remain loopback-only and independently authenticated.

## Exact activation sequence after approval

1. Verify Cloudflare account/zone, free eligibility and absence of conflicting `commerce-test` DNS/tunnel assets. Record the existing DNS baseline; do not edit unrelated records.
2. Install/verify the official connector. Create only `nbd-ai-commerce-test` and its single proxied CNAME route. Save its dedicated credential file privately and fill the proposed YAML with its UUID.
3. Initialize only the dedicated local test database with synthetic/approved test identities. Provision separate NBD identity/data/tool/operator secrets and per-provider test webhook secrets privately. Do not reuse production database/provider keys or personal Hermes credentials.
4. Start `node integrations/ai-commerce/phase2-server.cjs` on loopback 8848 and `node integrations/ai-commerce/ingress.cjs` on loopback 8850. Both must remain in dry-run mode. The app never applies schema automatically.
5. Start the named connector using the reviewed YAML. Verify the public TLS certificate, allowed challenge/signed events and denial of every administrative/tool route. Confirm DB acknowledgement, duplicate retries, STOP, human takeover and kill-switch behavior with test assets only.
6. The owner registers the three Meta callbacks on the development app and, separately when ready, the marketing Resend webhook. Do not alter the existing production WhatsApp receipt subscription or authentication email infrastructure. No outbound acceptance follows merely from callback registration.
7. Record test results and shut down the connector when the supervised session ends. A production hosting decision, permanent worker, public website event deployment and live messaging are separate approvals.

## Availability and rollback

The desktop/local Postgres must be awake and online. This deliberately avoids new recurring infrastructure cost and does not provide production uptime. Meta retries can cover temporary failed admissions within its retry behavior; successful acknowledgement must never be used to hide lost work.

Rollback: stop the dedicated connector first, remove only the newly created `commerce-test` CNAME and named test tunnel, and stop the two local test listeners. Keep production DNS/Pages/Render/Neon/Resend configuration untouched. Disable/remove only the new test-provider webhook subscriptions if they were registered. Retain sanitized evidence and apply the approved test-data retention policy. No existing business phone number is involved.

**Current state:** local guard implemented and tested; no connector installation, tunnel creation, public DNS record, public TLS probe, provider callback registration or production configuration change has occurred. Approval of these exact proposed assets is the remaining ingress gate.
