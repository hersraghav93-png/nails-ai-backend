# Divv 2.0 RC1 — concrete acceptance gate

**GO for an explicitly approved nonproduction deployment and genuine-auth acceptance. NO-GO for production.** No cloud deployment has occurred. The reviewed base is `f6c6804`; the candidate commit is recorded in the handoff. This is a release candidate, not a request for another development phase.

## Exact artifacts and implemented mounts

| Artifact | Location | Content identity |
|---|---|---|
| Pages staging | `out/staging` | `ARTIFACT-staging.json` |
| Pages production candidate | `out/production` | `ARTIFACT-production.json` |
| Backend package | `out/backend` | `ARTIFACT-backend.json` (per-file hashes) |
| Additive migration | `migrations/010_nbd_divv2_release.sql` | `MIGRATION-MANIFEST.json` |
| Scoped-role grant | `migrations/011_scoped_runtime.sql` | Manual DBA step |

Artifacts are built locally and excluded from source control; their manifests and source are committed. `node integrations/ai-commerce/phase5/build.cjs staging` or `production` creates a fresh artifact and refuses to overwrite one. `node integrations/ai-commerce/phase5/package-backend.cjs` creates a fixture-free backend package. Preserve or relocate previous outputs before rebuilding. These scripts never write to the owning frontend checkout or deploy.

The backend source entrypoint mounts `/commerce` and `/operator/api` before its legacy JSON parser, with `NBD5_ENABLED=false` by default. The new routes require a distinct Pages-to-Render proxy secret, exact upstream Host, exact site-origin proof, same-origin writes and existing customer CSRF/session verification. The Pages Worker overwrites the proof headers, bounds request payloads, forbids redirects and forwards only approved paths/headers. The proxy key has no business-administrator permissions. All operator operations additionally verify a current Firebase token and database RBAC.

`/operator/` uses the existing public Firebase configuration/SDK and `NailsAuth`; it has no demo login or synthetic issuer. Metrics stay blank before authentication and come from the configured database afterward. Every operator route rechecks the active account, roles and permissions. Customer-core draft approval remains review-only and cannot create a provider message. Support, offer-proposal, audit and emergency actions use the existing permissions. The packaged runtime contains no fixture server, fixture administrator, test issuer, local HTTP cookie setting, terminal tool or personal Hermes session.

The production frontend retains its existing direct business API configuration, static catalogue and stable customer flows. The staging candidate uses the same-origin proxy for its isolated business API. The gateway preserves guest cart/claim/idempotency headers. Killing Divv does not disable the existing business API. Secure HttpOnly SameSite=Strict customer cookies remain host-only on Pages. No custom domain or DNS change is required for staging.

Deterministic intelligence is the only selected provider. Its verified prices/images/links, multilingual context, handover and commercial validation are reused. Sizing/care guidance is available in the lazy widget even while the backend is unavailable. Complex enquiries remain subject to human review; appointments, shipping charges and private order details are not invented.

## Focused acceptance evidence

- **Packaged backend:** eight compound SQL/HTTP acceptance groups passed, including an actual `pg_dump`/`pg_restore`, migration idempotency/checksum drift, scoped-role write denials, proxy/origin/feature controls, Secure customer cookies, grounded product response, optional-marketing refusal, genuine owning auth with its test hook, role revocation and revoked-cookie logout.
- **Relevant regressions:** operator nine, identity 11, existing checkout pricing/ownership, booking 24 and communications 20 passed. The explicit provider-send kill was tested to return a failure without network/delivery. Existing Resend authentication-email code is untouched.
- **Intelligence and gateway:** 16 multi-turn conversation cases and the gateway route/origin/payload/kill test passed. New proposals were calculated with actual backend authority in disposable fixtures; all proposals ended inactive and product records were unchanged.
- **Actual candidate browser:** 320, 360, 390, 430, 768, 1024 and 1440px passed against the built artifact, Worker routing and real local backend/database. No browser request mocks were used. Product image/price/link, support consent, Secure cookie flow, handover, Escape/focus, logout and navigation passed. The actual guest cart and checkout created one pending synthetic order (payment pending, no payment collected), and the booking dialog opened correctly.
- **SEO:** both artifacts retain all 36 public canonicals, byte-identical sitemap and unchanged JSON-LD hashes. Existing routing/robots/crawl behavior is retained on production; staging disallows indexing, and operator/private pages remain noindex.

Browser tests used loopback TLS with a self-signed certificate and hostname mapping, with third-party Firebase SDK access blocked by the local lab CSP. They do **not** establish publicly trusted HTTPS, Cloudflare-to-Render secret acceptance or genuine Firebase/Resend login acceptance. Those are the remaining hosted acceptance gates. Production customer data was not used.

The current live public catalogue was also checked read-only: all 20 effective prices are ₹599 and match the candidate fixture. The first bounded public check timed out; a later check succeeded. No production price or database row was changed. See `PUBLIC-PRICE-EVIDENCE.json`.

`evidence/browser-results.json` records baseline/candidate samples. The baseline is the stable release artifact with the same local transport and third-party restrictions; its old Divv remains intact. Across all seven widths the candidate added one initial request and 2,142 transferred bytes, no eager widget bundle and no additional measured CLS. FCP varied in both directions (including 552→772ms at 768px); these single local samples do not establish a production speedup or field Core Web Vitals. Relevant screenshots include `storefront-390-divv-product.png`, `operator-candidate-1440.png`, `checkout-candidate-390.png` and `booking-candidate-390.png`.

A focused follow-up interleaved five baseline/candidate samples at the two initially slower widths. Median FCP was 504→596ms at 768px and 348→380ms at 1024px; median CLS was identical within each pair. The added bytes stayed 2,142. This is a measured local paint cost, not evidence of zero performance impact. Validate it on the hosted candidate with representative network/CPU conditions before production approval. Raw samples: `evidence/performance-repeat.json`.

## Existing resources, cost and operational limits

Read-only discovery confirmed these existing resources; none was created or changed:

- Pages `nailsbydivya-staging`, hostname `nailsbydivya-staging.pages.dev`.
- Render `srv-dbq9l567bikc73dclqdg`, `nailsbydivya-staging-api`, Free plan, Singapore, current branch `feature/phase-4a-staging-integration` and automatic deploys enabled. The proposed change disables auto-deploy and uses the reviewed candidate.
- Neon project `bitter-dream-68885275`, `nailsbydivya-staging`, PostgreSQL 18. Its staging and backup branches were archived when inspected. Do not use their historical customer data. Provision an **empty** acceptance database/schema from Git-owned DDL and catalogue/service fixtures, never by copying production or historical customer rows.

Proposed hosting adds no paid service, worker, queue, billing attachment or plan upgrade. Account allowance/remaining capacity must be checked before the approved staging change. If the existing Neon project cannot provide an empty database/compute within Free allowances, stop and report that fact; do not upgrade.

Render Free sleeps after 15 minutes idle, can take about a minute to wake and shares 750 instance hours/workspace/month. Both existing services consume that shared allowance. Pages Functions share the Workers Free 100,000 daily request quota. Neon Free documents 100 CU-hours/project/month, 1GB PostgreSQL storage/project, 5GB egress/project/month and enforced scale-to-zero. This design does not guarantee 24/7 availability. Static pages remain available independently; failed chat requests retain honest retry/offline guidance. No artificial keepalive or continuously running scheduler is proposed. [Render Free](https://render.com/docs/free), [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/), [Neon plans](https://neon.com/docs/introduction/plans).

Initial conservative limits include 10 guest-session issuances/minute across anonymous new sessions, 15 chat scopes/minute per session/customer, and the existing durable 100 inbound events/minute global cap. They can reject legitimate bursts; observe acceptance traffic before changing caps. Runtime pool size is three. Long-lived automation/campaign timers remain absent. `retention.sql` is report-only; deletion policy and scheduling need approval. Monitor queue age/counts, redacted error codes, rate rejections, DB/storage/compute usage and actual cold-start recovery. Never log headers, tokens, phone numbers or message text.

## One approval request and remaining checks

The single current owner checklist is [SETUP-CHECKLIST.md](../SETUP-CHECKLIST.md), Phase 5 section. Its staging-only change set covers the exact existing resources above, fresh empty test data, additive migrations, private scoped credentials, real disposable Firebase customers, genuine owner administrator binding and hosted acceptance. Configuration is prepared in `render.staging.yaml` and `pages.staging.json`; no Blueprint sync/deploy has been run. Treat the YAML as a reviewed existing-service delta: preserve all unrelated Firebase/Resend settings and validate on Render before applying; do not blindly synchronize a partial Blueprint.

See [MIGRATION-ROLLBACK.md](MIGRATION-ROLLBACK.md) for exact commands, backup receipt requirements, sequencing and rollback. Meta/GPT/provider setup remains deferred; the existing supervised Meta connector was stopped safely while retaining tunnel/DNS/configuration and persistent data.
