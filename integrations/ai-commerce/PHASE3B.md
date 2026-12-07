# Phase 3B implementation — local previews and simulated providers

Continues `6e02e60` on `feature/nbd-ai-commerce-phase1`. The owner explicitly deferred Meta credentials, subscription inspection and real-provider acceptance, then authorized independent implementation across the remaining phases. The token prompt was closed; no fresh token is stored. No publication, provider registration, production deployment, campaign, paid inference, paid infrastructure or phone migration occurred.

## Working code

| Component | Implementation and usable boundary |
| --- | --- |
| Shared intelligence | `phase3b/intelligence.cjs`: one read-only response contract for website, WhatsApp, Instagram and Messenger. English/Hindi/Hinglish sizing, application, care/reuse, custom design, services, delivery, booking requests, offers, orders and human escalation. |
| Commercial grounding | Fixed existing backend publication/service GETs only; bounded responses/deadlines, strict money/stock validation, immutable fact provenance, coalesced 15-second cache and invalidation fencing. Current SKU/service prices come from backend facts. No new coupon, shipping amount, final total or appointment confirmation is invented. Revalidation rejects a changed body/claim set. |
| Restricted inference preparation | `phase3b/planner.cjs` joins deterministic typed actions to the existing budgeted AppContainer/Hermes simulator. Live or unapproved providers are refused; no credential discovery. Existing official SIWC preparation remains offline. |
| Divv 2.0 | `divv2/`: authenticated localhost widget/page/embed, explicit preview consent, encrypted durable transcripts, request idempotency, atomic worker ownership, takeover, STOP, sanitized errors and keyboard/mobile UI. No storefront file or live Divv endpoint changed. |
| Signed channel adapters | Pure/unmounted WhatsApp/Instagram/Messenger adapters reuse raw signatures and existing account/recipient normalization. WhatsApp requires WABA binding. Placeholder dashboard data cannot create a conversation/window. No provider send or public adapter route is registered. |
| Account linking | Two independently verified, explicit same-customer proofs are required; proof replay/cross-customer attempts fail. Links retain channel conversations and histories separately. No automatic phone/email matching and no real identity resolver is connected. |
| Lifecycle automation | `phase3b/lifecycle/`: durable six-trigger scheduling for abandoned carts, saved products, incomplete checkout, welcome, requested follow-up and offer review. Encrypted review drafts, leases, bounded retry/deadletters, quiet times, dedupe, current consent/version, verified entity ownership, conversion and takeover checks. Existing WebsiteEvents and email eligibility are reused. No timer or sending loop. Default kill stays on. |
| Promotion console | `phase3b/promotion-console/`: actual inactive proposal CRUD with validated terms, existing role/permission checks, expiring in-memory server proofs, optimistic revisions, idempotency and atomic sanitized audit. The existing transactional promotion engine is reused, not replaced. No activation endpoint. |
| Shared promotional facts | Catalogue, checkout, Divv and marketing adapters share a single fact projection; personalized quotes require verified owned carts, and marketing additionally requires current consent. Conditional catalogue terms never promise an individual discount. |
| Operator workspace | `phase3b/hub.cjs`: authenticated conversation review, channel display, correct transcript-controller routing, pause/consent/resume controls, failures/audit/delivery and lifecycle queue visibility, current catalogue facts and global kill. It cannot activate a provider or an offer. |

The restricted AppContainer, zero native tools, budget controls and deterministic Phase 2 commercial validator were retained. The new planner does not reinterpret personal Codex credentials as an NBD entitlement. Real GPT authorization still needs workload eligibility, a separately authorized plan allocation and supported hard-budget controls; deterministic responses do not depend on that work.

## Local preview

From the backend checkout:

```powershell
npm run preview:ai-commerce
```

Open **http://127.0.0.1:8860/hub/** or **http://127.0.0.1:8860/divv2/**. The preview uses the existing private operator key; obtain it only through the existing local clipboard utility:

```powershell
pwsh -NoProfile -STA -File integrations/ai-commerce/phase3/private-store.ps1 -Action CopyOperator
```

The key stays in page memory, never URLs or browser storage. The preview is loopback-only and not routed through the Cloudflare guard. It loads only its NBD identity/data/tool/operator keys, not Meta App Secret or provider credentials, and can run while Meta work is deferred. It uses the dedicated existing test database, adding only Divv/lifecycle tables. Explicit synthetic website messages use account `nbd-divv2-local`, subject `owner-preview`; they are not Meta events or production customers. The underlying support consent applies only to that preview conversation. Existing WhatsApp backend 8848, guard 8850, connector and database 55483 remain running; only the new 8860 preview was restarted to load preview changes.

The actual local request path was exercised with a synthetic website enquiry, durable transcript and duplicate request ID. A verified read returned 20 current catalogue products, and WORK-002 rendered ₹599 from `backend_publication`, with shipping separate and `sendAllowed=false`. An initial lookup returned the conservative no-price fallback; the later verified read succeeded. No stale price was silently substituted. No model or messaging provider was invoked.

For interactive offer editing without creating a fake persistent business admin:

```powershell
npm run demo:ai-commerce:offers
```

This runs the verified disposable PostgreSQL harness and prints a temporary localhost URL. The separate offer console lasts 90 seconds, has a synthetic fixture administrator, actual validated CRUD/revision/audit, strict Host/Origin/CSRF checks and an expiring HttpOnly cookie. It stops and removes only its own disposable cluster afterward. It never uses the existing test/production customer database as a fake administrative authority. The persistent preview intentionally cannot exchange an operator key for business `discounts:manage` permission.

Lifecycle queue statistics are available in the workspace. Review processing/staging requires the documented authoritative backend adapter. The current owning schema does not establish server-owned saved-product/follow-up state for every trigger, so those facts are not guessed from browser events. All cadence/delay defaults are test review policies and require owner approval before any campaign rollout.

## Evidence

`npm run test:ai-commerce:phase3b` runs the six new intelligence tests, nine offline authorization tests, and disposable PostgreSQL suites for the hub, Divv2, lifecycle, promotion console, original promotion engine and original test dispatcher. Results: 16 Divv2 groups, 16 lifecycle groups, 14 promotion-console groups, 15 original promotion-engine groups and 15 dispatcher/operator groups passed, plus the local hub acceptance suite. The Phase 3 ingress suite also passed with expanded multilingual STOP admission.

Thirty English/Hindi/Hinglish customer scenarios pass. Fact tests exercise cache coalescing/invalidation races, price changes, unavailable products, service custom quotes, outages and untrusted facts. Fixtures exercise actual SQL transactions and concurrent retries; provider envelopes, model responses and customers remain synthetic. Existing checkout price rules and production data were not modified.

Browser acceptance used Playwright at mobile/desktop sizes with mocked API responses and no real credentials: explicit consent, transcript/review bubble, handover, focus/Escape and responsive layout. Evidence and screenshots: `divv2/BROWSER-EVIDENCE.md`. The offer fixture was HTTP/CRUD/CSRF/expiry tested; no browser visual acceptance is claimed for it.

Actual external acceptance remains the previously recorded Meta verification challenge/200 and dashboard-correlated signed POSTs rejected/403 for unauthorized sample metadata. No genuine WhatsApp enquiry or outbound reply is claimed. Field subscription is owner-confirmed; app-to-WABA subscription remains API-unverified because the owner deferred credentials. Publication necessity is not established solely by the dashboard warning.

## Deferred requirements and rollback

All external requirements are consolidated in [SETUP-CHECKLIST.md](SETUP-CHECKLIST.md); no credential or approval request is pending from this phase.

Stop only the new preview with:

```powershell
pwsh -NoProfile -File integrations/ai-commerce/phase3b/session.ps1 -Action Stop
```

This retains local test data and leaves the existing WhatsApp services/database running. No new public DNS/tunnel resource was created. Existing supervised-ingress rollback remains in `PHASE3.md`. The offer fixture cleans up its own verified temporary cluster. No production schema or frontend rollback is required. Do not drop shared test tables or erase private keys to stop the preview.
