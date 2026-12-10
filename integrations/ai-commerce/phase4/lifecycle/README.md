# Authoritative lifecycle backend

`LifecycleBackend` connects the existing review-only scheduler to actual owning backend rows. It adds only narrow saved-product, requested-follow-up and customer-takeover state in the isolated `nbd_ai` schema. It does not alter product prices, checkout calculations, historical orders, authentication emails or promotions.

Apply `lifecycle/schema.sql` after the existing backend schema plus `schema.sql`, `phase2.sql` and `phase4/identity/schema.sql`. The existing `phase3b/lifecycle/schema.sql` is also required when running the scheduler. These are local test schemas, not production migrations.

```js
const lifecycle = new LifecycleBackend({pool, config, sessions, website, now});
const scheduler = new LifecycleScheduler(store, config, {
  website, marketing, readAuthoritativeState: lifecycle.readAuthoritativeState
});
```

The real adapter validates the current active, verified, non-admin customer row, matches the existing opaque subject mapping and checks each entity digest. One repeatable-read transaction covers ownership, cart emptiness/expiry, checkout receipts/orders, saved-product state/availability, requested-follow-up state/expiry and the local customer takeover row. Missing, foreign or unsupported entities have explicit `owned:false/current:false`. Offer review is unsupported rather than inferring promotional approval. No customer order information is returned in a review response.

## Backend API

- `syncWebsiteConsent(cookie)` bootstraps the verified customer website subject and mirrors changed tracking/marketing/follow-up consent through **existing** `WebsiteEvents.consent`. Call after customer login or local consent changes. Tracking revocation keeps the original event erasure and workflow suppression behavior. It returns an internal website subject/session token; do not expose this as a substitute for the HttpOnly gateway session.
- `saveProduct(cookie,{sku,saved:true|false})` resolves a real catalogue product and writes only that verified customer's saved row. Unchanged repeated saves retain the row version and logical event ID. A save captures a real `product_saved` WebsiteEvent; removal remains possible after optional tracking/marketing revocation. Archived products can still be removed.
- `saved(cookie)` returns only the current customer's saved IDs, catalogue SKUs and versions.
- `requestFollowup(cookie,{kind,idempotencyKey})` requires explicit tracking, marketing and follow-up permission. Supported kinds are `sizing`, `custom_design`, `booking`, `order_help`, `other`. A per-customer hashed idempotency key atomically deduplicates concurrent requests and rejects a changed kind. Only structured purpose/state is stored, not freeform customer messages. Requests expire after seven days and produce a real `followup_requested` WebsiteEvent.
- `withdrawFollowup(cookie,id)` checks owning customer ID before withdrawal. It works after optional consent revocation. Withdrawal/expiry are rechecked by the scheduler.
- `pause(cookie)` records customer-requested takeover without optional-consent or traffic-quota requirements. Customers cannot call a resume/unpause method. Any operator resume must have separate verified operator authorization and fresh consent checks in the owning API.
- `.verifyEntity(subjectId,entity,type)` and `.readAuthoritativeState(request)` are bound trusted callbacks for existing event intake and the scheduler. Never expose the database pool or raw customer IDs as model tools.

Cart/order ownership uses actual `carts.user_id`, `orders.user_id` and `checkout_attempts`. Saved-product conversion conservatively detects an owned order containing that product since it was saved; it does not infer a payment status or promise order fulfilment. A saved item is usable only while still saved and currently available/unarchived. These reads do not mutate checkout or product data. The local website takeover table is authoritative for this integration; cross-channel conversation/customer links must be verified separately before using them in a customer-wide policy decision.

The scheduler remains killed by default and explicitly ticked. Newly captured events are durable even if scheduling is interrupted; `scheduler.discover()` recovers them. State creation and existing event capture are separate transactions, so failed event capture must be retried with the same logical request; durable rows and stable event IDs prevent duplicate follow-up requests. No real send, inference or campaign is implemented here. Every future dispatcher must repeat consent, takeover, channel-window, recipient and current entity checks immediately before dispatch.

Run `node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceLifecycle4`. **Ten groups passed.** Tests use real disposable backend rows/transactions and the existing scheduler. They do not make Firebase, Meta, Resend or GPT calls. No new business offer is activated.

Rollback: stop the local scheduler, keep its kill switch on, remove optional routes/adapter, and retain or remove only these dedicated test tables. Existing production resources and customer data remain untouched.
