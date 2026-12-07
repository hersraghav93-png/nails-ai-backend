# NBD AI Commerce — Phase 1

Phase 3B local workspace, shared multilingual intelligence, channel adapters, inactive offer console and lifecycle scheduler: [PHASE3B.md](PHASE3B.md). External credentials/provider acceptance were deferred by the owner; the single remaining setup list is [SETUP-CHECKLIST.md](SETUP-CHECKLIST.md).

Current supervised test implementation: [PHASE3.md](PHASE3.md), [Meta setup and acceptance](PHASE3-META-ACCEPTANCE.md), [evidence](PHASE3-TEST-EVIDENCE.md). Phase 3 provisions the approved WhatsApp-only test ingress; real Meta inbound acceptance is still pending. The sections below are historical baselines.

Phase 2 implementation, runtime verification, offer corrections and remaining gates are recorded in [PHASE2.md](PHASE2.md). The sections below preserve the Phase 1 baseline and its original limitations.

Implemented 4 December 2026 IST on local branch `feature/nbd-ai-commerce-phase1`, based on production backend source `717e3fd`. This is an isolated, local, test-account-only foundation. Inference, customer sends, campaigns, account linking and commerce writes are unavailable. No production route, deployment configuration, business policy or migration manifest was changed.

## Frontend and SEO inspection

The release frontend is `D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release`, source `67743bb`. It is the static catalogue/Cloudflare Pages architecture described by its `catalogue/release/LIVE-RESULTS.md`: 36 public pages, stable product identities, redirects/retirements, crawler parity, deferred live commerce hydration and account/admin noindex. `account-api.js` calls the existing Render backend. `auth.js`, `auth-modal.js`, `account.js` and `script.js` handle identity, buyer changes, guest carts, checkout and Divv context. None was edited. The prior release report is release evidence, not a new hosted acceptance test in this task.

## Backend and database inspection

Express 5/CommonJS runs on the existing Render service. The application uses `pg` with the existing Neon Postgres database, explicit migration tracking/checksums and transactional commerce services. Core domains include users/roles/permissions, products/images/variants, services/add-ons, carts, orders/items/checkout attempts, bookings/action tokens, payments, notification jobs/delivery logs, audit logs and settings. Inspection here covered owning source, schema/migration files and synthetic local database execution. Production customer rows and production credentials were not queried or copied.

The new code lives entirely under this directory. The two existing-file changes register the test command and disposable test suite. `schema.sql` creates a separate `nbd_ai` schema and is deliberately outside `database/manifest.json`; it cannot be picked up by the existing migration runner. `server.cjs` neither imports the existing environment loader nor mounts into `index.js`. It refuses production mode, non-loopback databases and business database names, and binds only to `127.0.0.1:8848`.

## Authentication inspection

Customer sign-in is the existing Resend magic-link flow: hashed single-use tokens, expiry, anti-enumeration/cooldown, verified email ownership and Firebase custom-token exchange. The customer endpoint cannot grant administrative roles. Existing middleware and service methods enforce roles/permissions and owner/guest proofs. Guest cart tokens and order/booking claim secrets are capabilities; provider phone numbers, Instagram IDs, names, email strings and order numbers do not replace them.

Phase 1 exposes no private customer/account/order/booking data to Hermes. Later account linking must start from a verified website login, use a short-lived single-use server challenge bound to the current channel conversation, and require explicit customer confirmation. Never auto-link accounts just because phone/email strings match. Admin tokens, Firebase signing credentials, magic-link contents and guest secrets must never enter a prompt or the tool bridge.

## Catalogue, offers, coupons, carts and checkout inspection

`cataloguePublication.exportCatalogue()` publishes a repeatable-read backend snapshot with revision, verification timestamp and the actual active public SKU set. It excludes retired `PAR-009` and `CAS-004`. `pricingEngine.calculateItemPricing()` owns press-on eligibility and applies the existing ₹599 rule only when an eligible base price is higher. Backend service rows own service/add-on prices, including null custom quotes. The integration reads those public backend endpoints through an authenticated broker; it does not maintain a second price list.

`cartService.resolveCart()` checks the account or guest capability. `orderService.createOrderFromCart()` re-reads stock/prices, validates buyer/address, calculates totals and records checkout receipts transactionally with scoped idempotency. It currently supplies `0.0` as the shipping fee. The new tool deliberately leaves shipping and final payable totals null and sends the customer to the existing checkout for final calculation. It does not turn this implementation detail into a new free-delivery promise.

`discount_codes` and redemption tables exist, but no coupon redemption/validation path was found in the active checkout services/routes. `product_quote` reports `not_supported_by_checkout`; there is no create-coupon, override-price, refund, pay, order-create or cart-mutate tool. Variant selections and final checkout totals remain the existing website's responsibility.

## Booking inspection

The backend exposes five current service types and Delhi scheduling rules: Tuesday–Sunday, two request windows, at least two calendar days' notice and up to 60 days ahead. These are appointment **request** windows, not an inventory of guaranteed vacant slots. Requests enter `REQUESTED`; authorized staff confirm, decline or propose exceptions. `booking_request_windows` returns `confirmedAvailability: null` and `requiresHumanConfirmation: true`. Hermes cannot reserve or confirm an appointment.

## Divv inspection

Existing Divv uses Gemini, live catalogue/service facts, bounded browser-provided conversation history and a grounded knowledge base. Its failure handling preserves the website's retry/handoff flow. This initiative does not replace `/chat`, change its provider or claim to fix the previously reported Gemini outage. Phase 1 classifies a synthetic message deterministically, reads backend facts and stores an encrypted structured draft for review; it does not invoke a model or generate unsupervised commercial claims.

## Resend inspection

The existing email-auth service uses the Resend REST API, a 10-second timeout and an attempt-scoped idempotency key. A definite rejection and an ambiguous timeout have different token handling. Authentication mail remains separate from marketing consent. The existing general notification service is WhatsApp-oriented; it is not a marketing permission system.

Read-only connected Resend inspection in this task returned one domain: `auth.nailsbydivya.store`, **verified**, sending **enabled**, receiving **disabled**, region `ap-northeast-1`. It returned **zero webhooks**. No message was sent and no DNS/provider setting was changed. Sending capability does not imply an inbound email inbox. Before email marketing is implemented, add a separately scoped sender and verified delivery/bounce/complaint events, a durable suppression list and an actual unsubscribe flow. [Resend requires verification against the raw webhook body](https://resend.com/changelog/managing-webhooks-via-api). None of these new email-marketing capabilities is claimed complete here.

## Local Hermes inspection

Installed launcher: `C:/Users/Raghav/AppData/Local/hermes/bin/hermes.exe`; home: `C:/Users/Raghav/AppData/Local/hermes`; inspected source checkout: `hermes-agent` at `a428f5344f`. The personal config selects `gpt-6.1-sol` through `openai-codex`, allows 500 turns, has no global disabled toolsets, no configured MCP servers and has the API server disabled in config. Credential files exist; their contents were not printed, copied or passed to this integration. Packaged runtime generations also exist, so the inspected source hash is not asserted to be the running desktop binary's build identity.

Supported mechanisms verified in local owning source/docs include the authenticated OpenAI-compatible API server, `/v1/toolsets` discovery, scoped sessions, MCP stdio/HTTP servers with tool filters, generic signed webhooks and Python `AIAgent` construction with explicit toolsets/context/memory controls. The gateway also distinguishes WhatsApp and WhatsApp Cloud platform identifiers. This design uses official Meta webhooks at the business backend, rather than granting a native messaging adapter direct control of Hermes tools or sends.

The API server normally runs the configured agent tool surface; simply exposing it would not make the personal agent safe for customers. `hermes.cjs` verifies the installed source's actual list envelope and exact `mcp__nbd__...` tool names. Extra, missing or unconfigured tools reject preflight. Tool inventory is one check, not proof of OS isolation, plugin safety or provider budgets. The live personal gateway was not started, stopped, reconfigured or connected.

The `hermes-home` files are uninstalled templates. A future restricted runtime must use a separate OS identity/container, no personal/business filesystem mounts, no inherited provider/admin environment, no shared memory/session search, no hooks/plugins/skills/cron/delegation and no arbitrary network egress. Only the trusted supervisor holds the Hermes API key. Only one fresh execution/profile gets the leased conversation's short-lived MCP capability. Existing Codex login is not automatically reused as a customer-serving API credential. [Hermes documents separate profiles](https://hermes-agent.nousresearch.com/docs/user-guide/profiles), [API behavior](https://hermes-agent.nousresearch.com/docs/user-guide/features/api-server) and [MCP filtering](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp).

## Implemented trust boundaries

```mermaid
flowchart LR
  Meta[Meta signed test webhooks] --> Ingress[Local ingress: exact test bindings]
  Web[Synthetic website event] --> Ingress
  Ingress --> DB[(Local Postgres inbox / consent / audit)]
  DB --> Worker[Leased dry-run worker]
  Worker --> Broker[Scoped authenticated tool broker]
  Broker --> Backend[Existing backend public catalogue / services]
  Worker --> Draft[Encrypted review-only draft]
  Operator[Authenticated operator] --> DB
  Hermes[Restricted Hermes + GPT: gated] -. scoped MCP bridge .-> Broker
```

| Boundary | Executable Phase 1 control |
| --- | --- |
| Meta ingress | Exact raw-body SHA-256 HMAC; missing secret/signature fails closed; independent challenge token; 256 KiB body/100-event batch limits; business-account and test-subject allowlists; unsupported media goes to human review; read/delivery events cannot become prompts |
| Durable processing | Commit before acknowledgement; failures return retryable 503; unique provider-event digest; encrypted payloads; transaction locks and leases; one worker per conversation; expired-lease recovery and fencing; three attempts with backoff and durable dead letters; 1,000 pending/processing event cap |
| Conversation isolation | Keyed HMAC of channel + business account + provider subject; no cross-channel automatic merges; event-bound and lease-bound tool tokens expire within five minutes; tools recheck live lease, consent and conversation version before and after backend I/O |
| Customer control | Support consent defaults false; evidence is required; separate consent history; STOP revokes support/marketing and pauses immediately; human request/business echo pauses; revoked/blocked/in-flight work cannot produce a draft; only an authenticated operator can resume after renewed consent |
| Tool surface | Only `catalogue_search`, `product_quote`, `services_list`, `booking_request_windows`, `human_request`; strict arguments; fixed backend GET routes; no model URL/method/header/SQL selection; no admin, filesystem, terminal, email or send tool |
| Quotas and cost | Durable 10 inbound messages/conversation/minute, 100 globally/minute, 20 tool calls/conversation/minute; STOP/takeover bypass traffic quotas; model and messaging spend are hard-disabled at zero, not merely requested in a prompt |
| Audit/privacy | AES-256-GCM with context binding; keyed subject/event identifiers; audit codes/actors/digests without message text or provider IDs; authenticated operator reads are audited; explicit prune erases expired message/draft content after seven days and old quota buckets |
| Outbound | No transport or campaign endpoint exists. Drafts are always `review` and every review response says `sendAllowed:false`. `live` mode is rejected; inference throws regardless of configuration |

Operator routes are separate from tools: `GET /ops/inbox`, `/ops/drafts`, `/ops/status`, `/ops/audit`; `POST /ops/control`, `/ops/process-one`, `/ops/prune`. All require the distinct operator bearer secret. They are local review endpoints, not a production multi-user admin UI. The MCP bridge receives only a temporary job capability and cannot mint another one or call these operator endpoints.

## Verification and local use

Run from the backend repository:

```powershell
npm run test:ai-commerce
```

The command uses the already installed `D:/PostgreSQL/18/bin`. For a different installation, invoke `node scripts/withDisposableCheckoutDb.js <postgres-bin-directory> testAiCommerce`. The existing harness generates temporary local credentials, initializes a loopback-only disposable cluster, loads synthetic fixtures, strips provider credentials, disables dotenv and blocks external fetch. It stops the cluster and verifies the temporary path before deletion. No secret values need to be supplied or displayed.

For a manually supervised local experiment, provision a separate `nbd_ai_test*` database on loopback, explicitly apply only this directory's `schema.sql`, set the variable names documented in `local.env.example` through a private process environment, then run `node integrations/ai-commerce/server.cjs`. It does not apply schema on startup. No placeholder is a working credential and no example file is auto-loaded. The synthetic website route requires the operator token; real website login/session integration is deliberately absent.

See [TEST-EVIDENCE.md](TEST-EVIDENCE.md) for actual results and [META-SETUP.md](META-SETUP.md) for owner setup.

## Remaining implementation and approval gates

1. **Real test assets:** Owner creates/selects the Meta development app, test phone/recipients, test Page, Instagram professional test account, app roles and permissions. No accounts or Meta subscriptions were inspected/changed in this task. Public HTTPS test ingress is not provisioned; the local listener cannot receive Meta's internet callback.
2. **Hermes runtime:** Build and verify the restricted OS/process environment and per-conversation execution; provision a separate owner-approved GPT credential/model and a hard spending cap. Test exact tool inventory against that runtime, prompt injection, forbidden tools, session isolation, cancellation and provider failures. Current preflight/MCP tests are local transport/protocol tests; no live Hermes/GPT acceptance is claimed.
3. **Budgeted inference:** Before any model request, atomically reserve a worst-case amount for input/output/reasoning/tool rounds against per-run and daily limits. Cap model/turns/tokens/time/concurrency; reject unpriced models/fallbacks; retain reservations for ambiguous timeouts; reconcile actual usage. Phase 1's only implemented budget is zero, enforced by unavailable inference.
4. **Grounded output:** Treat message/catalogue text as untrusted data. Model output should select typed actions and known backend fact references; a deterministic renderer must build customer-facing price/discount/shipping/availability claims from fresh backend results. Unknown information routes to a human. Do not enable raw free-form commerce claims as an outbound payload.
5. **Channel dispatch:** Build a separately permissioned outbox/dispatcher with an approved customer-specific send action, current consent/handoff checks, provider-window enforcement, test-recipient allowlists, official templates where needed, token rotation, retries and delivery receipts. Store a separately encrypted return address derived from verified webhook identities; the dispatcher must resolve recipients from that record, never from a model argument. Phase 1 intentionally stores no outbound routing identity. A timed-out provider send is `unknown` and needs reconciliation; do not promise exactly-once external delivery or blindly resend. No marketing via human-agent tags or support consent.
6. **Website and private data:** Add a Firebase-verified session exchange and verified account-link proof before owner-scoped tools. Use existing cart/checkout/booking services for any later write, with explicit confirmation and a canonical idempotency key. Payment verification, discounts, availability confirmation, refunds and administration stay outside the agent.
7. **Hosting/data approval:** Reuse existing Render/Neon/Cloudflare where suitable, with dedicated least-privilege credentials and schema grants. Never give Hermes a database URL. Before a hosted migration: verify branch/environment, backup/restore evidence, additive schema and quota headroom; obtain deployment approval. Existing free compute can sleep and local Hermes can be offline; a reliable 24/7 worker is unresolved. No paid worker, queue, Redis, tunnel, subscription or phone migration has been introduced.
8. **Operations and privacy:** Assign a human responder and response hours, add operator RBAC, a kill switch independent of inference, alerts/dead-letter review, scheduled retention and verified key rotation. Seven-day message/draft retention is a proposed test default; approve business retention and customer disclosure before live data. Production audit/consent grants must be append-only for runtime roles; Phase 1 tests run as a disposable schema owner and do not claim tamper-proof production logging.
9. **Launch separately:** Approve a test-only hosted deployment first, then a small support pilot only after end-to-end safeguard acceptance. Production migration/deployment, live customer sends, promotional campaigns, any paid service and any existing-phone migration each remain separate decisions. No approval is requested until the relevant result is concrete and reviewable.
