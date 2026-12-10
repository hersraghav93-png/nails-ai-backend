# Proposed release sequence — not deployed

## Desktop-independent deterministic support

Retain all 36 static canonical storefront pages on the existing Cloudflare Pages project. Add only the lazy chatbot loader to a separately built candidate. Serve customer sessions, deterministic intelligence, catalogue/service reads and encrypted review records from the existing Render backend, with durable records in the existing Neon database after an additive migration is approved. Keep Hermes inference optional, unavailable when the desktop is off, and behind its existing credential/tool boundary. The browser receives no operator key, service credential or private customer identifier.

The Phase 4 `server.cjs` is a disposable local acceptance entrypoint, **not** a production executable. It intentionally requires the fixture harness. Its test-token issuer, temporary administrator, HTML response transformations and commerce test adapters must never be mounted in a release. `runtime.cjs::createCustomerRuntime` prepares the separate HTTPS customer composition: Secure cookies, existing Firebase verifier, no admin/fixture routes, no listener, no migration, no timer and no provider transport/inference. It requires all provider kill switches and an exact approved HTTPS storefront origin. It has not been mounted into the owning backend. Integrate it only after a reviewed release mount, same-origin proxy/domain configuration, scoped database role, real Firebase verification and staging acceptance. Preserve the existing magic-link → Firebase custom-token → Firebase ID-token flow and guest-cart capability.

## Availability and cost limits

Use the existing static Pages hosting and existing backend/database first; no new resource was provisioned for Phase 4. The zero-additional-recurring-cost target is a constraint, not a 24/7 service guarantee. Render Free spins down after 15 minutes idle, takes about one minute to wake, and shares 750 instance hours per workspace/month. A new always-on worker is not included in this proposal. Do not use artificial keep-alive traffic to disguise a free service's availability. [Render Free documentation](https://render.com/docs/free).

Pages Free currently allows 500 builds/month. Keep the static catalogue and canonical SEO outputs unchanged; do not move catalogue rendering to the customer-chat backend. [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/).

Neon Free currently documents 100 CU-hours/project/month, 1 GB Postgres/project, 5 GB egress/project/month and enforced scale-to-zero after five minutes idle. Allowances and the owner's actual plan/remaining usage must be checked at the release gate; no account/billing changes are authorized. Expired-session cleanup and bounded encrypted history are necessary, and a capacity breach must disable optional automation instead of upgrading. [Neon plans](https://neon.com/docs/introduction/plans).

The widget must tolerate wake-up errors with a retry, sizing/care guidance and human contact; a short deterministic API timeout must never become a fabricated price. Run lifecycle discovery opportunistically on authenticated backend events and operator-triggered bounded ticks, with durable locks; this does not promise exact-time follow-ups while Render is asleep. Scheduled campaigns and provider sends stay disabled. Reliable unattended time-based delivery may require a separately approved worker/scheduling solution; none is provisioned.

## Additive migration and credential preparation

1. Take and verify an encrypted backup with the owning operator, record backend/frontend release IDs and migration ledger. Obtain separate production approval before any application or schema change.
2. Apply the reviewed migration manifest in `MIGRATIONS.md` in a nonproduction database first. Use a migration-only role for DDL. Runtime role needs narrow SELECT on owning customer/catalogue/cart/order tables and DML on the NBD integration schemas; no superuser, schema creation or unrelated table grants. Promotion order writing additionally needs explicitly reviewed order/redemption privileges. No scoped credential has been created here.
3. Provision distinct NBD identity, encryption, CSRF/tool and session secrets in private runtime settings. Separate staging/production keys; no Meta, Resend or personal Hermes credentials in the customer runtime. Store previous encryption keys only in an approved recovery vault for a bounded rotation window.
4. Configure exact storefront origin, Secure HttpOnly cookies, HTTPS, trusted proxy depth and Firebase project/audience verification. Cross-origin Pages→Render cookies need an approved same-site custom-domain or same-origin proxy design; do not ship the local HTTP cookie settings. Preserve authentication-email routes and mail/DNS settings.
5. Validate private ownership, session expiry/logout/switch, admin RBAC, consent erasure, body/rate limits, noindex staging, price consistency, checkout/booking and all canonical SEO outputs. Remove every fixture issuer and simulator-specific auth route from the release artifact.
6. Deploy backend additions with website feature disabled, then an approved Pages candidate, then enable deterministic public support only after acceptance. Enable authenticated private features separately. Keep promotions/lifecycle marketing/provider transports off pending their own gates.

## Retention, monitoring, recovery and rollback

Proposed retention requires owner approval: expire customer sessions after 30 minutes; prune expired/revoked session rows after 7 days; keep encrypted enquiries/drafts only for their existing schema TTL; prune expired lifecycle payloads while preserving a minimal idempotency/suppression tombstone and sanitized audit metadata. Never purge order, booking or customer tables as part of AI retention. No retention job or deletion has been run against production.

Monitor sanitized counts/oldest queue age, quota rejections, generation failures, duplicate admissions, unknown provider outcomes, rate limits, database bytes and remaining provider/infrastructure quotas. Log codes and opaque event IDs only; no message text, tokens or addresses. Health checks should distinguish static site availability from backend readiness; do not claim inference readiness from a simulator test.

Recovery: keep sending killed; restore only an approved encrypted backup to an isolated database, verify schema/key compatibility and ownership, reconcile provider receipts before any replay, and replay only safe idempotent review jobs. An ambiguous send outcome must not be retried automatically.

Rollback: disable the Pages chatbot flag/remove its additive loader and redeploy the prior immutable Pages artifact; revert the approved backend feature mount to the prior release. Leave additive schemas intact until backup/retention decisions permit cleanup. Never drop shared schemas or reverse production orders/redemptions. Local rollback is described in `PHASE4.md`; it does not require changing DNS, the existing WhatsApp number, Render, Neon or Resend.
