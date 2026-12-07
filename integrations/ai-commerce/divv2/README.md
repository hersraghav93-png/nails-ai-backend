# Divv 2 local preview and social adapters

This is a **local test preview**, not a production replacement for Divv. It
does not change storefront files, SEO, customer authentication, orders, bookings,
existing conversations or public webhook registration. It never sends a provider
message or invokes a model. The injected deterministic core owns business-fact
validation; this layer owns admission, isolation, consent, transcripts and UI.

Apply `divv2/schema.sql` only to the existing dedicated local test database after
the Phase 1 and Phase 2 schemas. It adds `divv2_events`, `divv2_identity_links`
and `divv2_link_approvals`, reusing the encrypted inbox/drafts, canonical HMAC
conversation IDs, consent records, audit and quotas. This is not a production
migration. Inbox admission, explicit initial preview consent, Divv ownership and
terminal inbox state commit in one transaction; the existing general review
worker cannot claim an intervening preview event.

```js
const { Divv2Service } = require('./divv2/service.cjs');
const { createDivv2Router } = require('./divv2/router.cjs');
const service = new Divv2Service({ store, config, core });
app.use('/divv2', createDivv2Router({
  service, origin: 'http://127.0.0.1:8860', opsKey: config.opsKey
}));
```

Use a separate loopback process/listener so the running WhatsApp backend, guard
and tunnel remain undisturbed. Do not add this mount to the public ingress guard.
The router checks the actual socket peer, exact Host, Origin and Fetch Metadata,
uses bearer authentication on every API, imposes payload limits and supplies
no-store/CSP/no-referrer headers. It never trusts forwarded IP headers. Reverse
proxying these routes publicly is outside the approved preview configuration.

Open `/divv2/` or `/divv2/embed` locally. The page requires the local operator
access key, stores it only in page memory, and loads only configured website test
visitors. Never put credentials in URLs, embedding attributes, browser storage,
source control, customer chat or the restricted Hermes runtime. Same-origin
loopback embedding is allowed by CSP; production and third-party embedding are
blocked. Use synthetic enquiries without personal information. The UI uses
textContent for untrusted text, bounded messages, explicit support consent,
keyboard/focus controls and handover/error states.

The private preview API is `/config`, `/message`, `/transcript`, `/handover` and
`/link`. `/message` is website-only and requires `{route, text, requestId, consent}`:
the route must exactly match the fixed test allowlist, requestId is a UUID, and
consent must be true. Marketing consent is never granted. Initial support consent
can be recorded only for a fresh active preview conversation. STOP, revoked
consent and human takeover remain paused until a separate operator workflow
reviews them; checking the preview consent box never auto-resumes them.

The injected core contract is:

```js
await core.reply({ channel, accountId, subjectId, text });
// { disclosure, body, digest, intent, language, claims: [], sendAllowed: false,
//   requiresHuman?: boolean, ...verifiedFactMetadata }
```

It must be trusted server code, read-only and bounded, using authenticated backend
facts where needed. The UI treats replies as review-only drafts. Response shape
validation is not a replacement for commercial validation inside that core.
After generation, current consent/conversation version is rechecked so a racing
STOP or takeover suppresses the draft. Errors and timeouts persist sanitized
codes; duplicates do not trigger another generation. Transcripts are historical,
scoped to one exact channel/account/subject and exclude expired entries and all
linked-channel history. A historical quoted price is not authorization to use it
in checkout or to send it later without fresh validation.

## WhatsApp, Instagram and Messenger preparation

`parseSignedMeta(config, {channel, raw, signature})` verifies the bounded raw
body with the channel's independent app secret, then reuses existing official
Meta envelope normalization. It is pure and creates no inbox or messaging
window. It enforces channel object, configured account, sender/recipient binding,
test recipients and batch limits. WhatsApp also requires an explicit configured
WABA ID and enforces its phone ID and test recipient; dashboard sample recipients
do not create a conversation or window. Provider echoes hand over instead of
becoming customer prompts. `admitSignedMeta(service,input)` additionally performs durable
admission; it supplies no support consent and no outgoing message. Admission must
only be invoked by a trusted signed ingress in a future separately authorized
test, never on locally forged provider events in the persistent database.

The `parseSignedSocial`/`admitSignedSocial` aliases remain available. No Meta
webhook, credential, subscription or send route is registered here. Existing
WhatsApp reception and signed public admission remain unchanged. Provider
credentials and real acceptance are deferred; disposable synthetic signatures
are evidence for parser behavior only.

## Optional verified identity links

Linking defaults disabled without an injected `linkProofVerifier`. It never uses
matching email, phone, display name, message claims or a model suggestion. The
caller must present two different independently verified server proofs, each
explicitly approving the exact route, unexpired within ten minutes, with unique
approval IDs and the same authenticated customer ID. The verifier—not the
browser—must establish those properties from authenticated customer flows.

```js
linkProofVerifier({token, expectedRoute})
// {verified:true, approved:true, routeDigest:<canonical conversation HMAC>,
//  customerId:<verified opaque internal ID>, approvalId:<unique ID>, expiresAt}
```

The database stores customer/approval HMACs only, rejects conflicting ownership
and consumes approval IDs transactionally. A link is metadata: it does not merge
conversation scopes, display other-channel transcripts, grant order access,
transfer consent or enable sending. Production customer proof issuance is not
implemented or exposed by this local preview.

## Evidence and rollback

Run `node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceDivv2`.
The suite uses a disposable PostgreSQL cluster, synthetic core and signatures,
and loopback HTTP only. Real Meta acceptance and real inference are not tested.

Rollback: stop the separate 8860 preview process and remove its local mount.
Retain the dedicated test database for evidence or back it up before deleting
only these test tables. No production rollback or customer data operation is
required. Keep existing WhatsApp callback processes and Cloudflare tunnel intact.
