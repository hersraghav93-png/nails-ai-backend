# Phase 3 test evidence — 4–5 December 2026 IST

## Real infrastructure checks

- Cloudflare ownership verified: active `nailsbydivya.store` free zone; tunnel name and hostname absent before creation. Created exactly the one tunnel and CNAME listed in [PHASE3.md](PHASE3.md). A readback reported healthy with four connections and the exact proxied record.
- Official `cloudflared` 2026.12.0 executable SHA-256 matched the publisher's GitHub release digest. No service/firewall/router/startup change.
- Public TLS verification passed with certificate validation enabled, TLS 1.3, issuer `YE2`, certificate valid through 3 March 2027. Callback responses carry `Cache-Control: no-store`.
- Ten disallowed public routes returned 404/no-store, including operator, tools, admin, other Meta channels and Resend token/webhook paths. Valid independent synthetic challenge returned the exact challenge/200; a synthetic signed empty batch returned 200; invalid signature returned 401; wrong business ID returned 403. These probes created **zero customer messages** and are not Meta-origin acceptance.
- Persistent dedicated loopback cluster stopped/restarted successfully. A committed probe row survived. During the outage, the signed/challenge admission path returned 503 with `Retry-After: 5`; after recovery it returned 200. Only local port 55483/test data was touched. Session Stop/Start roundtrip also passed.
- Private-store initialization is idempotent; test App Secret readiness is true, access-token readiness false. Synthetic DPAPI owner-key roundtrip passed without generating a real send approval.

## Real Meta acceptance

| Requirement | Observed status |
| --- | --- |
| Owner's earlier dashboard template | Owner-reported successful; outside our dispatcher |
| Owner reported webhook saved/subscribed/message sent | Recorded report; backend evidence does not yet confirm it |
| Real Meta verification challenge | **Not observed** |
| Real signed recipient message / durable inbox | **Not observed**; persistent inbox empty |
| Real deterministic response draft | Pending real inbound |
| Real provider retry / STOP / takeover | Pending real inbound; fixture paths pass |
| Matching provider delivery receipt for our dispatcher | Not observed; no real dispatch attempted |
| Fresh Meta access-token verification | Not attempted; token absent |
| Real outbound sends / NBD model inference | **0 / 0** |

Independent probes have `NBD_SYNTH_` challenge markers and do not establish Meta delivery. Do not convert owner-reported dashboard actions or these synthetic probes into a real acceptance result. [Manual next steps](PHASE3-META-ACCEPTANCE.md).

## Isolated integration checks

All database suites run through `scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin`, which strips environment credentials, blocks external fetch and supplies disposable loopback PostgreSQL. Provider tokens, responses, approvals and customers are synthetic fixtures.

| Suite | Result |
| --- | --- |
| `testAiCommerce` | 22 security/integration groups passed |
| `testAiCommercePhase2` | 21 groups passed, including real Windows AppContainer + installed Hermes with simulated provider |
| `testAiCommercePhase3` | Guard/WABA/phone/recipient/signature/challenge/durable outage/retry/dedupe/STOP/human checks passed; encrypted deferred receipts, token-verification gates, review-only consumer and bounded dead-letter cases included |
| `testAiCommerceOperatorPhase3` | 15 groups passed, including 21 multilingual enquiries, same-timestamp freshness, owner proof, consent/kill/window, concurrent send dedupe, unknown outcome and takeover during credential retrieval |
| `testAiCommercePromotions` | 15 groups passed, including transactional synthetic orders/redemptions and concurrent last-use protection |
| `auth-phase3/protocol.test.cjs` | 9 offline authorization/Responses contract tests passed; no real OAuth/model acceptance |
| `testCatalogCheckoutPricing` | Existing 20-SKU/cart/order price and excluded-category checks passed |
| `testCheckoutOwnership` | 17 checkout ownership/migration groups passed |

One initial Phase 2 run timed out at isolated Hermes import (45-second sandbox timeout). A focused isolated Hermes run succeeded, and the affected full Phase 2 suite then passed all 21 groups without relaxing isolation or increasing its timeout. The failed attempt is retained here; no real provider request occurred.

A combined Phase 3 run exposed a sub-millisecond dispatch-readiness mismatch between Node's clock and PostgreSQL's newly created `available_at`. Dispatch readiness now uses PostgreSQL `clock_timestamp()` in the locked row query. The same-timestamp freshness test covers the separate requirement that a newer enquiry cannot authorize an older draft.

AppContainer probes denied host files, personal Hermes configuration path, real Phase 3 DPAPI store and connector credential file, active loopback access, child processes and inherited credential variables. The real installed source runs with zero native tools, no personal sessions/home and a simulated model response only.

Run the added suites with `npm run test:ai-commerce:phase3` and `npm run test:ai-commerce:gpt-auth`. The owner-only reply GUI and real one-shot send are prepared but **not executed**; syntax and synthetic DPAPI/approval/transport tests are not real send acceptance.

## Current hosted offers and shipping

Read-only hosted checks returned website 200 with canonical `https://nailsbydivya.store/` and backend publication containing 20 products at ₹599. No 10%/15%/Buy 2 Get 1 wording appeared in the live HTML body. Delivery text says its charge/timing are confirmed separately before payment, with items total excluding delivery. Local and hosted HTML hashes differ, including after line-ending normalization; exact build equality is not asserted. No storefront file was edited in Phase 3.

Existing checkout fixtures confirm numeric `shippingFee=0` and item-only totals. The new promotion engine explicitly marks shipping `confirmation_required` and leaves final payable unknown until a trusted confirmation. No price, fee or offer was activated. See [promotion decisions](PROMOTIONS-PHASE3.md#decisions-needed-only-before-activation).

## Boundaries retained

All three persistent global kill switches are true. No paid inference, credit purchase, paid infrastructure, campaign, production deploy, phone migration or live customer message was enabled. Production auth emails, orders, bookings, SEO and existing Divv remain outside this test deployment. Rollback identifiers and commands are in [PHASE3.md](PHASE3.md#rollback).
