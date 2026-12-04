# Phase 2 test evidence — 4 December 2026 IST

Environment: Windows 11 Enterprise `10.0.26200` x64, Node `v24.21.0`, local PostgreSQL 18, copied installed Python/Hermes dependencies. The runtime uses tracked Hermes source `a428f5344f777ccafe389c79d5b09384abef1437`. No personal credential/session files were copied. Real model calls and channel/email sends were replaced with explicit simulators.

## Restricted Hermes runtime check

An actual Windows AppContainer and Job Object were created, not mocked. The test verifies denied access to a synthetic private file, the backend repository and personal Hermes config; denied connection to a known listening loopback canary; denied child-process creation; a writable private home; and no credential variables. The copied real `AIAgent` completed a turn with `tools: []`, memory disabled and exactly one supervised request. The request received a synthetic JSON completion. AppContainer identities and disposable homes were removed after execution.

This establishes local runtime/transport isolation on this host. It does not establish live GPT entitlement, real model quality, Linux sandbox compatibility or security of an unreviewed future Hermes update. Rebuild/retest before changing the pinned runtime.

## Inference and commercial-claim checks

Positive budget tests use synthetic token prices and marked provider simulation. Atomic reservations deduplicate concurrent requests, daily/run/call limits apply, unknown outcomes retain their reservation, and invalid usage disables inference. The default budget and live provider reject real inference. The actual Hermes request is accounted before the simulator runs.

Typed actions reject extra prices, arbitrary actions, recipients and URLs. Fresh backend facts construct immutable response bodies/claims. Altered text and stale availability fail deterministic validation. Copies cannot masquerade as renderer-provenance objects. A fresh render is required after a dispatch begins. No unverified coupon, shipping promise or confirmed booking is generated.

## Outbound policy and delivery checks

Tests cover recipient binding, review approval, the global kill switch, conservative channel windows, echo-triggered human takeover without reopening the window, concurrent dispatch deduplication and ambiguous delivery outcomes. A takeover/kill during refresh prevents the simulated send. WhatsApp/Instagram/Messenger signed receipt fixtures deduplicate and preserve terminal read status. There is no real transport in the tested code.

## Website and backend ownership checks

The tests cover verified session/origin boundaries, unconsented tracking, revoked tokens, crossed cart ownership, forged browser conversion events, event deduplication, all five lifecycle workflows, quiet periods, frequency caps, opt-out suppression and retention erasure. The trusted backend adapter is exercised against real local customer/cart tables: owned-cart state is readable, another subject cannot claim the cart, and an administrative role is rejected. Customer/entity identifiers remain encrypted outside the owning adapter and never enter the Hermes tool surface.

## Marketing email checks

Tests cover explicit intent, hashed expiring single-use confirmation, safe GET/prefetch, repeatable one-click POST unsubscribe, old-confirmation replay after withdrawal, recipient approval, required sender/footer details, stable outbox idempotency, queued-message suppression, raw-body Svix HMAC, timestamp expiry, duplicate events, permanent complaint/hard-bounce suppression and three-event transient-bounce handling. Authentication provider IDs outside the marketing namespace are ignored. No real email is sent.

## HTTPS-ingress preparation check

The guard is exercised over real local HTTP with raw Host headers. It rejects the wrong host, unsigned bodies and operator/tool routes; forwards a valid signed test callback; and returns success only after a durable inbox row exists. The public tunnel/TLS/provider registration is untested because public creation has not been approved or performed. The exact proposal is [INGRESS-PROPOSAL.md](INGRESS-PROPOSAL.md).

## Offer and checkout correction check

The release frontend's three fixed service price cards match the local backend catalogue. All 20 current fixture product prices still use ₹599. Legacy HTML cannot create “confirmed active” unsupported percentage/bundle offers in the extractor. An unsupported coupon returns 422 and creates no order. Normal three-set checkout still creates a ₹1,797 order with the existing numeric shipping behavior. The entire product base-price vector is unchanged after the suite. All writes are to disposable synthetic fixtures.

## Commands and results

The final Phase 2 command is:

```powershell
npm run test:ai-commerce:phase2
```

The expanded suite passed **21 security/integration groups** covering the checks above. The combined regression command completed successfully before the final backend-adapter coverage was added; the final Phase 2-only rerun passed with that addition:

```powershell
node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommercePhase2 testAiCommerce testBackend testDivvQuality testCatalogCheckoutPricing testCheckoutOwnership testCustomerEmailAuth testEmailLinkDelivery testBookings testCommunications
```

| Separately requested check | Result |
| --- | --- |
| Phase 2 runtime/inference/dispatcher/events/email/ingress/offers | 21 groups passed in the final suite |
| Phase 1 AI Commerce | 22 groups passed |
| Existing backend integration | 22 passed, 0 failed |
| Existing Divv knowledge/contract | Passed; existing knowledge database retained |
| Catalogue and checkout pricing | Passed |
| Checkout ownership/idempotency/migration safety | 17 groups passed |
| Customer email authentication | 9 passed, 0 failed |
| Authentication email delivery behavior | 3 groups passed with simulated provider outcomes |
| Booking engine | 24 passed, 0 failed |
| Existing communications | 20/20 passed with simulated dispatch |

The harness initializes a new password-protected loopback-only PostgreSQL cluster, creates a separate database per suite, disables dotenv, strips provider credentials, blocks external fetch, stops the cluster and verifies the temporary path before deletion. Python runtime egress is independently denied inside the AppContainer. Existing application tests can create synthetic orders/bookings/notifications in those fixtures; no production customer data or transaction is involved.

## Acceptance still outstanding

No public TLS endpoint or Meta app callback, real test-channel conversation, live GPT request, real Resend delivery, production migration/deployment, campaign or phone migration has occurred. Frontend browser/SEO acceptance was not repeated because storefront assets were not edited. Public ingress, provider entitlement/usage approval and real test assets are the external gates; simulator success does not satisfy them.
