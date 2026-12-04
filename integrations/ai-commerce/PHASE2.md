# NBD AI Commerce — Phase 2

Implemented locally on 4 December 2026 IST, continuing `feature/nbd-ai-commerce-phase1`. No production deployment, public ingress, live messaging, campaign, paid inference, paid resource or phone migration has been enabled. Existing frontend files, price configuration, business data and authentication email code are unchanged. The two proposed business-backend corrections are isolated in this branch and described below.

## 1. Restricted Hermes runtime

`runtime/build.cjs` copies the installed Python/dependencies and a Git archive of the public Hermes source, pinned to `a428f5344f777ccafe389c79d5b09384abef1437`, into `C:/Users/Raghav/AppData/Local/NBD-AI-Commerce/phase2`. It does not copy the personal Hermes home, credentials, sessions, memories, hooks or plugins. Python starts with `-I -S`; copied `.pth` files and host user-site packages are not processed.

`win_sandbox.py` creates a new Windows AppContainer identity for each invocation, gives it read/execute permission on the copied runtime and write access only to its fresh disposable home, and supplies an explicit credential-free environment. A Windows Job Object limits it to one process and 1 GiB of process memory, with kill-on-close and a wall timeout. No network capability is granted. A real, listening loopback canary independently tests network denial before Hermes imports. A Python audit hook then makes denied network attempts fail fast; it is an extra control, not the basis of the OS-isolation claim.

Actual execution verified denied reads of a synthetic private sentinel, project files and the personal Hermes config; denied child-process creation; denied connection to the active canary; an independently writable home; and no credential environment variables. The real `AIAgent` then completed a turn through the supervised stdio provider transport. Each invocation has its own identity/home; it does not share a transcript with another customer. The launcher deletes the AppContainer profile and checks the resolved disposable path before cleanup.

Phase 2 gives Hermes **zero native or MCP tools**. It selects a typed action; the trusted Node supervisor executes the narrow commerce broker outside the runtime. Context files, persistent memory, background review, fallback models and automatic provider retries are disabled. Runtime inventory is checked before the turn and exactly one provider request is permitted. The Phase 1 MCP bridge remains available for its original scoped integration tests, but is not selected by this runtime. This is an executed Windows sandbox, not merely a separate profile template. No equivalent Linux runtime is claimed. Microsoft's [AppContainer isolation model](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation) describes the underlying boundary; the test evidence records the actual checks on this machine.

## 2. Budgeted inference, typed actions and commercial claims

`budget.cjs` reserves a conservative worst-case cost before a provider request, using integer micro-USD and explicit model pricing. It enforces a model allowlist, bounded input bytes/output tokens, a per-run limit, a UTC daily budget/call limit, request/event deduplication and the global inference kill switch. The byte bound includes protocol overhead; output accounting includes reasoning tokens. Extra provider features/tools are rejected. Unknown pricing cannot make a request. One event cannot reserve a second inference even if its prompt changes.

Usage reconciliation refunds only the unused part of a reservation. Missing/invalid usage retains the reservation and kills inference. An ambiguous timeout retains its full reservation and cannot automatically retry. Provider calls have a bounded deadline; consent, lease and kill state are checked again after completion. Model errors, tool calls, refusals/incomplete output and unexpected model identities cannot become customer replies.

The default budget is **zero**, and the live provider constructor throws `LIVE_INFERENCE_NOT_APPROVED`. The integration server never loads a personal OAuth token or an API key. Positive tests explicitly use a marked simulator in `NODE_ENV=test` with synthetic pricing; those prices are not OpenAI rates and do not establish model entitlement. No environment variable silently activates paid inference.

`actions.cjs` accepts exactly `{type, sku, quantity}`. Allowed types are catalogue, product, services, booking windows, coupon policy and human takeover. There is no model-supplied reply text, price, coupon value, shipping charge, URL, recipient, SQL or administrative action. The model uses strict JSON-schema output; deterministic validation is applied again outside Hermes.

The renderer constructs prices, savings, product totals and availability from fresh backend facts. Null service quotes remain null; shipping/final checkout totals remain unpromised; appointment windows require staff confirmation. Rendered objects have a private process-local provenance marker and immutable body/claims. Copied or fabricated objects cannot be staged as validated replies. Dispatch simulation requires a fresh renderer result created after dispatch starts and checks current consent/handoff/route state again before its simulated send. Unknown facts and private/payment/admin requests require a human.

The current GPT authentication finding and supported alternatives are in [GPT-AUTH.md](GPT-AUTH.md). Real model quality, actual entitlement, real token pricing and provider failure acceptance are deliberately still unpassed.

## 3. Policy-aware outbound dispatcher

`outbound.cjs` creates encrypted, deduplicated **review-only** outbox entries. Recipient routing is separately encrypted and bound to the verified channel + business account + provider subject. A model cannot supply or rebind a recipient. Approval, current support consent, active conversation state/version, route version, test-recipient allowlist, message expiry and the channel window are checked before dispatch and after response refresh.

WhatsApp, Instagram and Messenger use a conservative 24-hour customer-initiated support window. Business echoes pause automation but do not open or extend that window. There is no automatic template, ad-window, message-tag or marketing exception to evade the window. Marketing dispatch is denied. Real test assets must establish any platform-specific exceptions before they are implemented.

Concurrent workers can claim one dispatch only. Provider acceptance is distinct from delivery/read. Signed Meta receipts enter through the same callback as messages and are bound to the original account/recipient/provider ID. Duplicate receipts are harmless and delayed events cannot downgrade read/delivered status. Messenger read watermarks apply only to matching known accepted messages. Ambiguous provider outcomes or expired dispatch leases become `unknown`; there is no blind external resend. No exactly-once external-delivery guarantee is claimed.

`POST /ops/p2/kill` atomically kills inference, outbound and marketing in shared durable state. There is no public enable endpoint. The real transport throws `LIVE_OUTBOUND_DISABLED`; dispatch state transitions are exercised only with a marked local simulator. Existing transactional notifications are not rerouted through this new system. A provider request already accepted externally could not be retracted by a later kill; live acceptance must include cancellation/reconciliation behavior before any real transport is authorized.

## 4. HTTPS test ingress

The proposed path is `commerce-test.nailsbydivya.store` → one new Cloudflare named tunnel → local guard `127.0.0.1:8850` → local Phase 2 app `127.0.0.1:8848`. This reuses the existing Cloudflare domain and this desktop, with no Render/Pages deployment or Neon production change. The guard was tested locally with raw HTTP host headers, signed bodies and a real backend commit.

It permits only signed Meta callbacks, the independently signed marketing Resend webhook, and token-based confirmation/unsubscribe pages. Operator, tools, account, website-session and existing Divv endpoints are excluded. Bodies/responses are bounded; headers are minimized; cache/referrer/frame policies are restrictive; backend failure is retryable; acknowledgement follows durable backend handling.

**No tunnel or DNS record exists as a result of this task.** `cloudflared` is not installed by this task. [INGRESS-PROPOSAL.md](INGRESS-PROPOSAL.md) and `tunnel.proposed.yml` contain the exact proposed resources/configuration and rollback. Public creation requires the user's approval. The desktop and local database must be available for this test ingress; it is not a 24/7 production availability claim.

## 5. Discounts, coupons and advertised offers

The release website's three fixed service cards match the backend fixture: extensions ₹999/₹1,499 regular, overlay ₹999/₹1,299 regular, Power Polish ₹499/₹1,199 regular. Custom services remain quotes. All 20 current fixture press-on SKUs still use the existing eligible ₹599 rule. The release HTML does not advertise first-order 10%, returning-customer 15% or Buy 2/Get 1. No price, discount amount, eligibility rule or new offer was introduced.

Two isolated corrections were prepared and tested:

- The knowledge extractor previously manufactured a six-offer “confirmed active” overview when encountering a historical Diwali section, even while its card-level text admitted several offers were unimplemented. That hardcoded overview/card logic is replaced with a backend-verification policy. Old HTML cannot revive coupons, bundle/loyalty discounts or delivery promises in a newly generated knowledge base. The checked-in knowledge database was not regenerated or replaced; existing Divv regression still passes. Any later release must regenerate/inspect knowledge from the intended release frontend, not an unrelated staging checkout.
- Checkout previously silently ignored supplied coupon-code fields. It now returns `422 COUPON_NOT_SUPPORTED` before creating an order for a non-empty coupon/discount code. Normal checkout and automatic catalogue discounts are unchanged. A three-set fixture checkout still totals ₹1,797; the invalid coupon attempt creates zero orders.

Coupon/redemption schema is present but is not a functioning coupon system. It was not activated. Shipping remains an existing unresolved distinction: business settings describe location-based manual confirmation, while order creation currently supplies a zero numeric shipping fee. This branch does not invent a charge, change prices or promise free delivery; the AI explicitly defers shipping and the final payable amount to checkout/staff. An automated shipping tariff would require a business decision outside this scope.

## 6. Consent-aware website lifecycle architecture

`website-events.cjs` provides a server-verified customer session exchange, short-lived scoped event tokens, explicit versioned consent, strict event schemas, ownership checks, idempotency, encrypted identifiers/payloads, quotas and retention. Browser events cannot choose customer identity, record an order completion, invent totals or insert arbitrary fields. Customer registration and order completion must come from the owning backend. Tracking, marketing and requested follow-up permissions are distinct and default false; neither login nor a purchase enrolls a customer.

`backend-state.cjs` is a trusted backend-only adapter for reading an authenticated customer's own carts and checkout receipts. It rejects administrative identities and crossed entity scopes. Raw verified customer/entity IDs are encrypted for the owning backend adapter; they are never handed to Hermes, model tools or public event responses. There is no phone/email-string account matching.

| Trigger | Prepared workflow | Controls |
| --- | --- | --- |
| Cart activity | Abandoned cart | Current owned cart state, no conversion/empty cart, quiet period |
| Saved product | Saved-product reminder | Consent, fresh catalogue facts at rendering, quiet period |
| Checkout start | Incomplete checkout | Current owned checkout/cart state, conversion suppression, quiet period |
| Backend registration | Welcome | Explicit marketing permission; no automatic enrollment |
| Customer request | Follow-up | Separate requested-follow-up permission |

Defaults for preview planning are a 45-minute quiet period and at most one marketing candidate per subject/day across workflows. These are conservative test defaults for business review, not an activated campaign policy. Every candidate requires review; stale consent versions, withdrawal, conversion, empty carts or takeover suppress applicable work. Consent withdrawal cannot cancel an existing order/booking. Withdrawal and retention erase event payloads; no polling, cron or campaign schedule was created.

The event API has real dependency boundaries for the existing Firebase/customer verifier and ownership adapter. Test fixtures verify those boundaries. It has not been mounted in production, and no tracking script, opt-in UI or event producer was added to the SEO storefront. Guest tracking/account linking is not implicitly enabled.

## 7. Resend marketing infrastructure

`email-marketing.cjs` is a separate namespace from the authentication email service. It never reads the authentication sender key, touches login tokens or changes existing auth email behavior. An explicit email-marketing intent plus a verified customer email is required to prepare a confirmation. Tokens are random, hashed, expiring and version-bound; confirmation is single use. A previous unsubscribe requires a fresh opt-in, while a permanent suppression cannot be cleared by clicking an old or new confirmation.

GET confirmation/unsubscribe requests only display a form, so mail prefetch does not change consent. POST unsubscribe supports RFC 8058 one-click behavior without login. Unsubscribe is immediate, repeatable and suppresses queued marketing. Marketing previews include a clear sender, configured postal address, text/HTML unsubscribe links and `List-Unsubscribe`/`List-Unsubscribe-Post` headers. Missing sender/address configuration blocks rendering. Outbox-derived idempotency keys are stable.

The separate Resend webhook validates raw bytes using Svix HMAC, timestamp tolerance and event deduplication. Only provider IDs belonging to this marketing outbox are processed; authentication email events are ignored. Delivery, failure and delayed events are recorded; complaints/hard bounces/unknown provider suppression block marketing; transient bounces count once per event and suppress after three. Unknown bounce classifications remain blocked for review. A future sender must recheck suppression immediately before every actual send.

The existing verified domain can support a separately configured marketing alias without editing authentication configuration, but sharing a domain also shares reputation. No sender, domain, DNS record, webhook, contact list or campaign was changed in Resend. The preview uses a synthetic test address. Actual sender/footer identity and permission wording need owner approval before a marketing pilot; a separate sending domain must not trigger a paid-plan upgrade under the ₹0 target. No authentication email is substituted with a promotional email.

## Verification and remaining gates

Run `npm run test:ai-commerce:phase2` for the isolated Phase 2 suite, or use the combined command in [PHASE2-TEST-EVIDENCE.md](PHASE2-TEST-EVIDENCE.md). Runtime tests execute copied real Hermes code with **simulated provider responses**, not a real GPT request. Backend, checkout, auth, Divv, email, bookings and communications regressions passed in disposable local databases. No production customer row was copied into the fixture.

Only these external gates remain: approved Meta test assets/secrets; approval of the exact public test ingress proposal; a separately authorized, eligible GPT authentication route with approved accounting/limits before real inference; and real channel/provider test acceptance before a live transport exists. Website wiring and marketing sender/consent UI must be reviewed before their own later deployment. Production deployment, paid services/inference and phone migration remain separately disabled. No approval to one of these actions implies approval to the others.
