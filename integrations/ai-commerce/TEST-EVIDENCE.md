# Phase 1 test evidence — 4 December 2026 IST

Environment: Windows, Node `v24.21.0`, installed PostgreSQL 18. The existing disposable database harness initializes a new password-protected loopback cluster, creates a separate synthetic database per suite, disables dotenv, removes provider credentials from child processes and blocks every non-loopback fetch. Cluster shutdown and verified-path cleanup completed. No production database, provider send, campaign or paid resource was used.

## AI Commerce integration

`npm run test:ai-commerce` executes real Express HTTP and PostgreSQL tests against the existing local backend, not an in-memory queue substitute. The expanded suite passed **22 groups**:

1. Fail-closed startup, separate secrets, local test database restriction and zero inference budget.
2. Raw-byte HMAC and subscription challenges for WhatsApp, Instagram and Messenger; tamper/missing signatures and oversized bodies reject.
3. Business-account and recipient allowlists, atomic malformed-batch rejection and receipt-only events.
4. Twelve concurrent retries produce one durable event; same message IDs in different accounts/channels remain separate.
5. Database failure yields retryable 503 with no raw error leakage; the same event can be retried successfully.
6. AES-GCM envelope integrity and context binding; audit rows contain no raw messages or provider subject IDs.
7. Default-denied support consent, evidence requirements, operator authentication and database-enforced marketing disablement.
8. All 20 actual fixture catalogue SKUs, prices, stock flags and revision values come from the existing backend.
9. Backend price/availability changes are reflected immediately; retired products cannot be quoted; no invented promotion is added.
10. Service custom quotes stay null; Delhi appointment windows stay requests requiring human confirmation.
11. Terminal/filesystem/SQL/admin/email/send tools, forged tokens, crossed conversation scope, model URLs and extra pricing arguments reject.
12. STOP revokes an active capability and suppresses an in-flight draft; resuming requires fresh consent and a separate operator action.
13. Human requests and business message echoes pause automation; no AI resume capability exists.
14. Eight concurrent workers serialize a conversation; expired leases recover and old workers cannot commit.
15. Backend failures use bounded retries and reach a durable dead letter after three attempts.
16. Corrupt encrypted payloads and crashed final attempts become dead letters instead of blocking the queue forever.
17. A full 1,000-event backlog returns backpressure while STOP still records; unsupported media escalates without downloading content.
18. Takeover while a backend fetch is in progress prevents returning tool facts and recording the draft.
19. Durable ingress limits preserve opt-out; future timestamps reject and stale events cannot produce drafts.
20. Synthetic website ingress, audited operator review, deterministic review-only drafts, retention erasure and absent send/campaign routes.
21. MCP stdio initialize/discovery/call round trip through the authenticated HTTP broker; terminal calls reject and the capability is never returned.
22. Hermes read-only preflight accepts only the exact installed-source protocol/tool inventory and rejects personal/default/unknown tool surfaces.

The suite compares existing `users`, `carts`, `orders`, `bookings`, `notification_jobs` and `email_login_tokens` row counts before and after AI Commerce execution. All were unchanged. Intentional price/stock mutations were confined to the disposable fixture and restored.

## Catalogue regression

`testCataloguePublication`: passed atomic backend publication, 20 fixture SKUs/prices, stable identity, update visibility, stock changes and retirement behavior.

## Checkout and customer isolation regression

`testCheckoutOwnership`: **17 groups passed**, including owner/guest proof, cross-account isolation, concurrent claim/checkout, lost-response retries, scoped idempotency conflicts, rollback and existing customer-data preservation.

## Customer authentication regression

`testCustomerEmailAuth`: **9 passed, 0 failed**. Synthetic email capture and Firebase test hooks cover hashed/expiring/single-use links, account continuity, ownership binding, anti-enumeration, rate limits and administrative role separation. These are local tests, not live email/Firebase provider acceptance.

## Email delivery regression

`testEmailLinkDelivery`: **3 groups passed**, covering concurrent reservation/cooldown, definite rejection and ambiguous delivery preserving a usable link. Provider outcomes are simulated; no real email is sent.

## Booking regression

`testBookings`: **24 passed, 0 failed**, including five service types, null quotes, guest/auth ownership, validation, idempotency, cancellation, staff permissions, exception proposals, confirmations, history and rollback.

The combined command was:

```powershell
node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerce testCataloguePublication testCheckoutOwnership testCustomerEmailAuth testEmailLinkDelivery testBookings
```

## Limits of this evidence

No live Meta challenge/subscription, real test-account conversation, Hermes inference, GPT budget acceptance, hosted worker, real Resend delivery, frontend browser run or production deployment was performed. The existing frontend was inspected and left untouched. Templates, protocol mocks and local MCP transport tests do not prove an isolated Hermes runtime is secure or production-ready. Future deployment and messaging remain gated as described in [README.md](README.md).
