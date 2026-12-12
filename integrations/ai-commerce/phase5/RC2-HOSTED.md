# RC2 hosted acceptance · 12 December 2026 IST

**Staging passed. GO for website-only release review. NO-GO for production deployment today.** Owner approval, live configuration and existing administrator verification, protected production restore proof and retention sign-off remain necessary. No Meta or model dependency blocks deterministic website support.

[Storefront](https://nailsbydivya-staging.pages.dev/) · [Account](https://nailsbydivya-staging.pages.dev/account.html) · [Workspace](https://nailsbydivya-staging.pages.dev/operator/) · [Checklist](../SETUP-CHECKLIST.md) · [Release and rollback](RC2-RELEASE.md)

Sign in on the staging account page with the approved owner's existing account, then open the workspace in that browser profile and select administrator sign-in. Never paste a link or bearer token into the workspace.

## Release identity

| Target | Source on feature/nbd-ai-commerce-phase1 | Deployment | SHA-256 of file manifest |
|---|---|---|---|
| Render staging | `9388931e9d6a2cf5f6970259f0555b12a7cbbd1f` | `dep-dcegmnl9el5s73amk0ag` | `977ebfaaf328923dff7b3aa1414bca94c4b43cf59cf9a3576638e0b15fb0195f` |
| Pages staging | `71360115f50d205d5f4de345cc7af72f685bf9c8` | `f1a67ee3-d539-439a-859d-a494ec2c79d1` | `a7b39841edd0dfb493ff7fd43a8cc3eef2d126513a7ec9a924d1278ccabfc372` |
| Pages production candidate | same frontend source | Unpublished | `1584d0b4f41659f54d1c4ac25ca0ae2418201be692ca13a32639969ff6248dc1` |

Rehashed 72 backend files and 611 files per frontend. The backend hash is the private package inventory. Render built from the pinned Git source. Pages reused/uploaded 607 static paths plus the four control files under the staging branch label `feature/phase-4a-staging-integration`. Both auto-deploy paths remain disabled. Initial RC2 Pages `b50af1f0-c258-4c50-9590-8bd1a8cc58f1` exposed missing Firebase initialization on the operator page. The final build initializes after deferred scripts load. Comparing manifests showed only `operator/operator.js` changed. Storefront checks below use the identical customer assets. Owner/staff and cold checks used the final deployment.

[RC1 records](HOSTED-ACCEPTANCE.md) and [restore evidence](evidence/hosted-rc1/database.json) remain unchanged. Reused the same acceptance DB, 010 ledger and 011 grants. No new DDL, database, role capability, plan or recovery target. No production data copied.

## Real identity and operator results

[Sanitized control results](evidence/hosted-rc2/acceptance.json) · [Owner dashboard](evidence/hosted-rc2/owner-operator.png) · [Restricted dashboard](evidence/hosted-rc2/b-operator.png)

- Both approved staging email exchanges returned 200. The owner UID matched the previously protected record. The [private module](staging-owner.cjs) checks the exact Firebase project, UID digest, verified address on token and account, custom sign-in, five-minute freshness and [revocation](https://firebase.google.com/docs/auth/admin/manage-sessions). It also requires private operator access, explicit action approval, verified TLS endpoint, database and migration login. The approval label is an audit identifier, never a credential. No HTTP grant route or production permission change.
- A real unrelated customer proof and missing approval were rejected. The serialized transaction recorded one owner role and audit entry. Replay rejected. Local negative tests covered 15 wrong, expired, unverified, revoked or unauthorized proofs with a simulated verifier. No real owner revocation was performed. The private inverse operation requires fresh owner proof and matches the original assignment timestamp before deletion. Only the genuine staging grant remains.
- The approved disposable customer initially received 403. Temporary staff received dashboard/inbox 200 and audit, offers and kill 403. Removing the role returned the same authenticated browser to 403. Removed the disposable Firebase and staging business records, then discarded both temporary browser states.
- Owner dashboard, conversation review, prepare and approval returned 200. The approved ₹599 product draft created no outbox row. Human takeover, active resume and withdrawal produced human / active / blocked with support consent true / true / false. A past-dated proposal was created and revised to revision 2, still inactive. Audit, automation and delivery views worked. The emergency pause returned 200 and readiness 503. Restoring only website support returned readiness 200. Provider and lifecycle kills stayed on.
- A guest dashboard request returned 401. Cross-origin and direct-backend session writes returned 403. Host-only session cookies were Secure, HttpOnly and SameSite Strict. RC1 customer isolation evidence remains separate.

## Customer and commerce results

- [Complete checkout](evidence/hosted-rc2/customer-flows.json) · [Confirmation](evidence/hosted-rc2/checkout-candidate-390.png) · [Booking dialog](evidence/hosted-rc2/booking-candidate-390.png). The observer awaited 422 COUPON_NOT_SUPPORTED first. It then correlated the fixture POST, cart and idempotency key. It withheld the real 201 response once to simulate loss, required the UI to expose failure, then clicked retry. Real HTTP 200 returned the duplicate receipt with the same cart, key and reference. The confirmation displayed **NBD-ORD-1002**, order and payment PENDING. One additional synthetic order and receipt, two total including RC1. No payment or booking, both notification attempts blocked with no provider receipt.
- UI and database agreed on ₹1,099 less the existing ₹500 automatic adjustment, total ₹599. The ₹0 accounting placeholder does not quote delivery. The catalogue digest equals RC1. No price, delivery or checkout policy changes.
- Optional daily event counters had attempted an upsert on business_settings. Staging now keeps the six validated counters in process only. They reset on restart. Product view returned 200 with persisted false, unsupported event 400. Neither runtime can insert/update business settings. Divv also cannot insert/update users, roles, products or orders. Existing business authentication and checkout writes succeeded. Production still uses its existing analytics path.
- [Seven-width browser record](evidence/hosted-rc2/browser.json) · [Full text and links](evidence/hosted-rc2/turns.json) · [Mobile](evidence/hosted-rc2/divv-390.png) · [Desktop](evidence/hosted-rc2/divv-1440.png) · [Hindi](evidence/hosted-rc2/care-390.png). At 320, 360, 390, 430, 768, 1024 and 1440 px the widget loaded lazily, stayed within the viewport and restored focus with zero page errors or production requests. Warm median across 14 responses was 244.5 ms, range 207–825 ms. The unchanged launcher is 1,842 bytes, 934 gzip locally. Widget JS loads on intent. No new full performance baseline was claimed.
- The hosted conversation shifted from English price to Hinglish sizing, Hindi reuse and removal, then English booking without promising a slot. Separate application and care prompts produced distinct guidance. Explicit language and short follow-ups were also tested locally. Raw product text and card point to staging and the rendered href is same-origin. Two fallback responses retain a canonical sizing reference only in internal source metadata. The browser record's productionLink detector counts that metadata. No production link was rendered there.
- [Hosted SEO](evidence/hosted-rc2/seo.json) matched all 36 canonicals and structured data. Staging disallows crawlers and returns noindex including operator, account and admin. Both sitemap location sets match. Production homepage and sitemap returned 200 with unchanged observed hash prefix `65d0e5143ab8` and sitemap SHA-256 `04a43aec5e6d1bf577d82eb6685b7d8a8d3cc573dd33008cbc3d70543f5fd413`. Both production deployment IDs in the runbook matched before and after. No production change or search submission.

## Availability, cost and limitations

[Real timing trace](evidence/hosted-rc2/cold-start.json) · [Connecting](evidence/hosted-rc2/cold-connecting-390.png) · [Recovered](evidence/hosted-rc2/wake-390.png) · [Simulated failure paths](evidence/hosted-rc2/faults-simulated.json)

After over 16 minutes without backend acceptance traffic, navigation began at 14:48:37.204 IST. Document 590 ms, widget 806 ms, start 819 ms and local guide 941 ms. First readiness GET returned 503 at 12.904 s. Render logged npm start at 14:48:51.276 IST. Automatic readiness returned 200 at 18.652 s, one session at 18.947 s and one original question answered at **19.201 s**. RC1 took 21.854 s with manual retry. This single observation demonstrates automatic recovery, not a latency guarantee. Neon reported active before and after, so no independent Neon wake was proved.

The edge has a 12-second upstream limit. The widget bounds readiness to four reads with backoff and a 64-second connection deadline. It never automatically replays ambiguous POSTs. Offline sizing and care require the initial static widget download. Manual retry retains the same message key. In simulated outages cancellation stopped after one check and exhaustion after four, both preserving input with zero writes. The normal handover path was tested separately.

Render workspace refresh showed 26.1/750 hours, 2/500 pipeline minutes, 7 MB/5 GB, 2/25 services and USD 0 accrued and projected. The earlier RC1 reading was higher at 26.72 hours. Reserve against the higher reading and recheck before release. [Free services can sleep](https://render.com/docs/free). Neon staging metadata returned 5,477 compute seconds, 5,147,557 transfer bytes and 1 GiB branch limit. Provider counters may lag. No new recurring expenditure, keepalive or worker. No live GPT, Meta sending, marketing, promotion activation or payment.

Local regression evidence covered 18 conversation and edge tests, 8 release checks, 14 inactive proposal checks, 9 operator checks, 17 checkout groups and 24 booking checks. These supplement hosted evidence.

## Private cleanup

The encrypted Render export still decrypts to the same 2,822 bytes and verified digest. No unique matching original was located in the default Downloads folder. Use browser Downloads history to locate only the original staging Render export. Verify its length and SHA-256 privately against the protected receipt. If it is missing or ambiguous, stop. Delete only that verified original and, if needed, only its own Recycle Bin entry. Keep the DPAPI backup, receipt, project environment files and database backups. No plaintext export was deleted here.
