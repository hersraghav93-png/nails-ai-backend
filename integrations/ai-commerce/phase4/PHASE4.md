# Phase 4 — integrated local product acceptance

Implementation date: 10 December 2026. Branch: `feature/nbd-ai-commerce-phase1`. Base reviewed commit: `c70c5c3`. No production deployment, paid resources, active promotions, provider messages or external authentication were enabled.

## Launch and preview

From `D:\Nails By Divya\nails-ai-backend\nails-ai-backend-catalogue-release`:

```powershell
npm run preview:ai-commerce:phase4
```

This starts a fresh loopback-only PostgreSQL cluster/database, the existing backend on `127.0.0.1:8871`, and the integrated release storefront on [localhost:8870](http://localhost:8870/). Open [the operator workspace](http://localhost:8870/operator/) and choose **Start disposable demo session** for a temporary synthetic identity checked by the actual backend auth and permission middleware. Nothing from the persistent Phase 3 test database or production is used. Do not launch twice on occupied ports. Use `localhost`, not the numeric IP, because Host/Origin binding is exact.

The foreground preview expires after 55 minutes. Its database is disposable, including saved products, test orders, conversations, administrator and proposals. To stop early and let the parent harness remove its own temporary database:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8870/fixture-control/stop -Headers @{ Origin = 'http://localhost:8870' } -ContentType application/json -Body '{}'
```

The stop route is fixture-only, loopback/Host/Origin bound, absent from the separate HTTPS runtime. Do not force-stop PostgreSQL or delete a running data directory. The harness verifies resolved temporary paths before cleanup. A separate restart creates fresh synthetic data; it does not migrate or erase existing business data.

## Actual working integration

- The real immutable frontend release artifact and original asset fallback are served as response copies. Existing product pages, canonical URLs, structured data, local fonts, cart and checkout remain available. Live Divv initialization is suppressed only in the local response; new chat and cart modules load on intent. The production frontend checkout remains unchanged and its Git status is clean.
- Divv has responsive NBD styling, explicit support consent, natural starters, loading/retry/end states, focus trapping/restoration, screen-reader announcements and safe DOM rendering. Product images, prices and links come from a verified backend publication, not language-model output. Deterministic mode is disclosed; no GPT claim is made.
- Server-issued HttpOnly sessions isolate guests and authenticated customers. The default verifier delegates to the owning Firebase service and requires an existing verified customer binding. The existing email-login flow still results in Firebase ID tokens. Browser customer IDs/emails/phones are rejected as proof. Expiry, account switching, role changes, logout, origin/CSRF and persistent quotas are enforced.
- Shared multi-turn intelligence handles English, Hindi and Hinglish sizing, care/application/removal/reuse, recommendations, custom design requests, selected Delhi NCR home-service enquiries, booking requests, shipping uncertainty, offers, confusion and complaints. Ambiguous product pronouns ask which design; each turn uses one trusted commercial snapshot. Unknown prices, fees, delivery dates, availability or private order information are not invented. Preference understanding remains deterministic and limited; complex or dissatisfied enquiries hand over without promising that an artist has already been notified.
- Actual storefront cart code uses a lazy coupon/checkout bridge. Inactive coupons fail visibly without changing the price. The baseline path uses existing cart/order services and preserves 20-unit compatibility. The experimental promotion path reuses the transactional engine (existing 10-unit cap), records eligible complimentary units and authoritative receipts, and is fixture-only. Optional baseline quote preflight is not a price reservation: the core order transaction recalculates current commercial data. No payment is collected.
- The operator workspace has real isolated counts, channel filters, inbox/history, manual review, human controls, consent, failures, receipts, automation jobs, structured inactive-offer proposals, sanitized action audit and emergency kill controls. Customer-core drafts have a separate provenance/freshness-revalidated staging approval record; they are not overwritten by fallback drafts and never create an outbound record. Existing WhatsApp approval/transport safeguards remain unchanged.
- Lifecycle storage now owns saved products and follow-up requests. The adapter verifies actual customer/cart/order state, conversion, expiry and takeover. Customer events derive SKUs server-side from owned carts; consent is separate from support. The real local scheduler creates/suppresses review jobs for the existing six workflow types. There is no sending timer, marketing transport or campaign activation. STOP mirrors revocation to website lifecycle consent, and control requests bypass normal chat quotas.
- The separate `runtime.cjs` prepares a desktop-independent HTTPS customer runtime without a listener, fixture issuer, business administrator, provider transport or native Hermes tools. It remains unmounted. Existing AppContainer/Hermes and offline authorization boundaries are preserved.

## Acceptance evidence

Run `npm run test:ai-commerce:phase4`. The final combined acceptance run passed 33 unit cases (16 conversation, six existing intelligence, nine offline authorization, two HTTPS-runtime guards) plus identity 11, lifecycle 10, commerce eight, operator nine, storefront 11 and the compound integrated HTTP suite. The latter are 50 SQL/HTTP acceptance groups, not 50 external-provider tests.

The integrated HTTP suite additionally tests changed commercial facts, staging website approval without outbox, takeover blocking approval, customer switching, consent withdrawal, STOP after a quota cap, owned-cart events and rejection of foreign carts/client SKU claims. Catalogue publication, catalogue checkout pricing, checkout ownership, customer email authentication, account switching/isolation and booking regressions passed separately; bookings passed 24 checks.

Real browser acceptance uses the integrated release storefront at 375px and 1440px, **zero route mocks** and the real local backend/database. It verified cookie/CSRF sessions, current product price/image/link, handover, Escape/focus, logout and actual product-page navigation. Actual guest cart/coupon/checkout acceptance rejected inactive TEST10 and created one disposable pending order without payment or provider sending. Browser screenshots and machine measurements are in [storefront/evidence](storefront/evidence).

Performance compares two isolated response copies, both with the old Divv suppressed, not the live production website. The widget adds one initial loader request and 2,142 transferred bytes; its JS/CSS remain lazy. No added layout shift was measured: mobile CLS was 0 in both copies and desktop CLS was about 0.000202 in both. Local paint timings are single-run/cache-sensitive samples, not evidence of a production speedup or a load-test/SLA claim.

| Width | Baseline → integrated FCP | Baseline → integrated initial requests | Initial transferred bytes added | Reply processing including browser interaction |
|---|---|---|---:|---:|
| 375px | 628 → 368 ms | 30 → 31 | 2,142 | 249 ms |
| 1440px | 320 → 304 ms | 31 → 32 | 2,142 | 100 ms |

Both widths had zero lazy-widget bundle requests before intent, zero uncaught browser errors and zero remote requests. See the browser JSON for exact measurements. Operator/cart screenshots record their earlier disposable acceptance run; the current preview starts with fresh data after a restart.

## Simulated, deferred and release gates

Firebase verification uses the owning verifier's supported **test hook** and disposable identities; no genuine external Firebase login was exercised. All provider delivery/inference is off. Earlier real Meta challenge/dashboard-signature evidence is preserved; genuine WhatsApp inbound/reply and account-subscription checks remain explicitly deferred. Instagram/Messenger adapters stay unmounted. Existing Resend authentication-email code is unchanged; marketing delivery remains unaccepted and disabled.

No cloud resource, DNS record, production schema or business account was created/modified in Phase 4. Only disposable local databases/processes and repository files were created. The existing supervised Meta test tunnel/resources were left intact; stopping just its connector is recommended when testing is paused, using the existing Phase 3 StopTunnel command, without deleting resources.

Before production, review [OWNER-POLICIES.md](OWNER-POLICIES.md), [DEPLOYMENT.md](DEPLOYMENT.md), [MIGRATIONS.md](MIGRATIONS.md) and the consolidated [SETUP-CHECKLIST.md](../SETUP-CHECKLIST.md). Approvals still cover exact offer/stacking/shipping rules, retention/marketing cadence, real authentication acceptance and a reviewed deployment/migration/cost plan. Free infrastructure does not guarantee uninterrupted availability. Local deterministic acceptance does not establish GPT entitlement or real provider acceptance.

## Rollback

Stop the disposable Phase 4 preview with the command above; the harness stops/removes only its own temporary cluster. Production, the persistent Phase 3 database and the immutable frontend source need no rollback. Keep the Phase 4 commit for review, or revert that commit on the feature branch if desired; do not reset unrelated work. For an eventual approved deployment, disable the additive widget/runtime feature first and restore the recorded prior backend/Pages release; retain additive data schemas until their backups and retention are approved. No resource deletion, phone migration or production data rollback is needed now.
