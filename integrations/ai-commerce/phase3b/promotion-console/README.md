# Phase 3B inactive promotion console

The console creates and revises **inactive proposals only** in the dedicated local test database. It cannot activate, deactivate or delete a business promotion, change catalogue prices, redeem offers, create orders, send a campaign or call a model. It refuses remote databases and database names other than `checkout_N` / `nbd_ai_test*`. The existing Phase 3 engine and pricing sources are unchanged.

## Server integration contract

Load `schema.sql` into the explicitly approved local test database after `integrations/ai-commerce/promotions.sql`. Neither file is a production migration. Instantiate:

```js
const { PromotionConsole } = require('./phase3b/promotion-console/index.cjs');
const { createRouter } = require('./phase3b/promotion-console/router.cjs');
const proposals = new PromotionConsole({ pool, identityKey });
// ONLY after an existing trusted server-side admin session is authenticated:
const proof = proposals.issueProof({ userId: authenticatedAdmin.id, sessionId });
app.use('/operator/promotions', createRouter({
  console: proposals,
  resolveProof: req => trustedSessionProofs.get(req.authenticatedSession),
}));
```

`issueProof` is a server composition hook, never a route, JSON-body mapper or browser token. Proofs use an in-process WeakMap, expire after at most five minutes, can be revoked and cannot be recreated by copying JSON. Every operation rechecks `users.is_active` and the current `discounts:manage` permission through existing role tables. A generic operator bearer does not establish an administrative business identity. The persistent test database currently needs a separately authenticated admin resolver before the write console can be mounted; do not invent an admin there. The disposable fixture below provides a complete synthetic demonstration independently of that binding.

The root loopback operator hub must retain its Host/Origin/CSRF/session controls around this router. JSON bodies are limited to 32 KiB; responses are not cached; errors expose stable codes instead of database details. Production activation routes do not exist. `POST /` accepts `{definition,idempotencyKey}`; `PUT /:id` accepts `{definition,expectedRevision,idempotencyKey}`; `GET /`, `GET /:id` and `GET /audit?ruleId=...` provide bounded read views. There is no DELETE, activate, apply-live or bulk campaign route.

Definitions must supply every eligibility/history/guest/validity/limit/product/stacking/existing-offer/shipping/rounding choice required by the engine, including an explicit code or `null`. Buy 2 Get 1 also requires the complimentary-unit policy, grouping and repetition. Products, categories and referenced stacking rules must exist. A proposal can express requested future terms while staying inactive. Unknown products, missing decisions, hostile markup in names, body-selected authentication and active flags fail validation. Existing active rules are read-only. Incomplete legacy drafts display a repair-needed state and can only be replaced with complete inactive terms.

Each edit atomically writes the rule revision, HMAC-attributed sanitized audit and idempotency receipt. Optimistic revision checks prevent overwritten edits. Identical same-actor retries return their original receipt, while key reuse with a changed operation/body conflicts. Failed audit writes roll the entire edit back. Audit API output excludes raw operator IDs, sessions, emails, keys and submitted personal content.

## Shared commercial facts

`proposals.adapters({resolveCustomer,authorizeMarketing})` exposes `catalogue()`, `checkout()`, `divv()`, `marketing()` and `read(surface, request)`.

Without a request all four return an identical immutable validated catalogue snapshot: existing authoritative prices, conditional active rule terms, a shared digest, unresolved delivery and `canSend=false`. Inactive proposals never enter commercial facts. Conditional terms explicitly deny guaranteed individual eligibility and require an authoritative cart quote; they are not copy promising an offer to everyone.

An owned quote request contains `{cartId,couponCodes?,selectedRuleIds?,freeUnits?,customerContext}`. `customerContext` must be an opaque **server-side** customer capability checked by `resolveCustomer`; never resolve a body-supplied user ID or phone number. All adapters reuse engine ownership/history/validity/budget-independent price validation and return the same cart commercial snapshot/digest. Marketing additionally requires `authorizeMarketing(context,{auth,cartId}) === true`, backed by current consent; omission or withdrawal denies personalized marketing facts. These adapters only prepare facts, never transport. Current consent, takeover, recipient binding and sending-window enforcement still belong to the actual outbound/lifecycle layers. Quotes keep `canSend=false` and require fresh checkout validation. Unconfirmed delivery means `canPromiseFinalTotal=false`.

The adapters are prepared, fixture-tested hooks. They do not silently replace production storefront, checkout, Divv or marketing behavior. The owning production routes remain disconnected until their separately reviewed integration/deployment gate.

## Disposable working UI

`fixture-server.cjs` exports `serveFixture({pool,identityKey,ttlMs})`, returning `{origin,expiresAt,close,done}`. It first runs the existing disposable-harness `verifyFixture()` and checks that the injected pool exactly matches that verified cluster's host, port, database and user. It then creates a synthetic fixture operator only in that temporary database. It refuses the persistent `nbd_ai_test_phase3` database even when its name is otherwise valid for the general console.

The browser UI serves only `127.0.0.1` with an exact Host check, same-origin mutation requirement, HttpOnly SameSite=Strict fixture cookie, CSP, no third-party assets and automatic expiry within five minutes. The JSON terms editor makes all policy choices reviewable. An explicitly loaded synthetic 10% example is test data, not an approved offer. Operators can create inactive proposals, select one, save revisions, refresh the bounded list, inspect sanitized audit and inspect shared facts. No activation control exists. The cookie is provisioned by opening the loopback fixture page; it is never printed or committed.

The test script recognizes `--serve-fixture` after the verified harness preload and then serves the UI for 90 seconds instead of running assertions. Root's runner may explicitly forward that switch only for this suite in a disposable demonstration mode. No fixture account should be provisioned in the persistent test database to bypass the real admin resolver gate.

## Verification and rollback

Run `node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommercePromotionConsole3b`. The 14 acceptance groups exercise real disposable PostgreSQL CRUD/transactions, proof expiration/forgery/role revocation, inactive-only policy validation, product/category references, B2G1 decisions, concurrent idempotency/revisions, sanitized atomic audit, HTTP route isolation/body limits, shared authoritative facts, customer ownership/current marketing-consent checks, production-database refusal and bounded UI serving/CSRF/cookie/expiry behavior. HTTP acceptance is not a claim of production deployment or live Meta/model acceptance.

Rollback: unmount the optional router or stop the disposable fixture. Its timer revokes the proof and closes the listener; the harness stops/removes its own cluster. No production rollback or data restoration is needed. If explicitly provisioned locally later, only the dedicated `nbd_promotion_console` schema is additive; retain reviewed proposal history unless its owner requests deletion. Do not delete existing business users, legacy discount tables, products or orders.
