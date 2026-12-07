# Durable lifecycle review scheduler

Local, additive Phase 3B preparation. There is no transport, inference provider, timer, automatic startup or campaign activation in this module. All results explicitly deny sending. New promotional rules are not activated.

## Integration hooks

Apply `schema.sql` only to the dedicated local NBD test database **after** existing `schema.sql` and `phase2.sql`. It is deliberately absent from production migrations. Construct:

```js
const scheduler = new LifecycleScheduler(store, config, {
  website, marketing, readAuthoritativeState
});
```

`website` is the existing `WebsiteEvents`; `marketing` is the existing `EmailMarketing`. `capture(token,input,options)` composes `website.record`, preserving its authenticated subject token, consent, provenance, rate limits, encrypted event storage and entity verifier. Existing intake can remain unchanged: explicitly call `discover()` to recover persisted events whose scheduling step was interrupted. The scheduler never changes authentication emails or existing storefront/Divv routes.

`discover()` creates durable delayed jobs for abandoned carts, saved products and incomplete checkout (45 minutes), plus welcome and requested follow-up review jobs. Its dedupe key binds the persisted event. Newer events supersede older jobs, and an authoritative completed-order event suppresses matching abandonment. `enqueueOfferReview(subjectId,{reference,triggerId})` is **backend-only**, deduplicates the trigger, and still requires an active, owner-approved offer in current state before it can prepare a review. It never activates an offer or invents terms. Do not expose these methods as customer-controlled identity APIs.

Only an explicit local call to `tick()` claims jobs. `lifecycle_controls.killed` defaults to **true**. To test review preparation, the local operator may set that one flag false; inference/outbound/marketing controls remain killed. This review-queue flag provides no sending permission. Keep the production and channel kill switches untouched.

`list()` returns sanitized status, reason codes, due/expiry, attempts and a review digest. `review(id)` performs current backend and consent checks before decrypting a preview; stale, revoked or human-owned jobs are suppressed. `emailEligibility(jobId,contactId)` composes the existing double-opt-in, suppression, test-recipient and contact-ownership checks. It returns eligibility only and stages/sends no message. Recipient data never appears in scheduler review output.

## Required backend adapter

`readAuthoritativeState({subjectId,customerId,entities})` is a trusted owning-backend callback. IDs are decrypted only inside this backend boundary. Never give this callback, a DB connection or plaintext customer IDs to Hermes or browser code. The callback must verify the authenticated active customer and ownership using the owning backend's actual rows. A browser event or a client-supplied identity is not proof.

Return:

```js
{
  subjectId, customerVerified: true, verifiedAt: new Date().toISOString(),
  entities: {
    [entityDigest]: {
      owned: true, current: true, takeover: false, version: "backend-state-version",
      converted: false, emptyCart: false,
      saved: true, registered: true, followupRequested: true,
      offerActive: false, offerOwnerApproved: false
    }
  }
}
```

The example shows all fields for clarity; return only the verified fields applicable to a trigger. `owned`, `current`, explicit `takeover:false` and a nonempty version are required for every trigger. Cart/checkout require explicit `converted:false` and `emptyCart:false`; saved products require still-saved and not-converted state; welcome requires backend registration provenance and `registered:true`; follow-ups require an outstanding requested follow-up; offer review requires both active and owner-approved. A missing field is not interpreted as permission. Account binding and state age (at most 30 seconds, at most one second future skew) are checked. The existing `BackendState.read` alone does **not** satisfy this stricter contract for non-cart entities; connect authoritative saved-product/request/registration storage and takeover state before enabling these jobs.

No atomic transaction can span a remote snapshot and this local queue. The worker checks current local consent and controls after the snapshot under locks, and checks freshness again before commit. Operator preview opening takes a new snapshot. These are review safeguards, not delivery acceptance. Any future transport must independently recheck current entity state, consent, takeover, channel policy, quiet/frequency limits, recipient binding, concrete approval and global kill immediately before sending.

## Durability and policy

Claims use `FOR UPDATE SKIP LOCKED`, opaque 60-second leases and matching-lease completion. Expired leases can be reclaimed; stale workers cannot finish. A bounded retry schedule ends in a sanitized deadletter after three processing failures. Quiet/frequency/kill deferrals do not consume the failure allowance. Deadletters are visible for operator review; no automatic replay after revocation is provided.

IST quiet hours default to 21:00–09:00, and review preparation has a conservative per-subject 24-hour cap shared with the foundation's `last_marketing_at`. This reservation prevents concurrent workers from generating multiple lifecycle marketing reviews. It is explicitly **review frequency**, not evidence that a message was delivered. A future send path must separately enforce delivered-message frequency. Consent version changes suppress old jobs even if consent is later re-granted; only a fresh event can schedule a new job. Tracking erasure, expiry, conversion, unsaved products, withdrawn follow-up requests, inactive offers and human takeover all fail closed.

Prepared text contains no price, stock, coupon, delivery estimate, shipping amount, order status or confirmed booking claim. Commercial facts belong to the existing backend/typed-action renderer. There is no conversion of these previews to `isGrounded` responses: the existing email renderer deliberately accepts only its trusted grounded objects. An operator email staging feature must obtain a fresh, validated grounded response and reviewed workflow through those existing APIs; this queue does not bypass them.

## Tests and rollback

```powershell
node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceLifecycle3b
```

Verified result: **16 groups passed**. The suite uses a fresh loopback PostgreSQL cluster and synthetic website/email records; provider calls are blocked by the existing fixture runner. It exercises scheduling, duplicate discovery, six trigger kinds, quiet/frequency gates, revocation/version changes, strict ownership/entity state, conversion, takeover, leases/recovery, retry exhaustion, stale snapshots, concurrent policy changes, offer inactivity, email double-opt-in/contact isolation, expiry and erasure. This does not demonstrate live Meta, Resend or model acceptance.

Rollback: stop local tick calls; set the new lifecycle kill flag true; remove the optional scheduler integration. Its rows/tables are confined to the local test schema and may be retained for evidence or dropped with that disposable test database. Do not run schema rollback against production. Existing website events, consent infrastructure, authentication mail and business prices are unchanged.
