# Phase 3 local review and prepared WhatsApp transport

These additive modules are test-only. They do not start listeners, send messages,
load credentials, change the storefront, enable inference or activate a transport.

## Integration

Apply `schema.sql` **here**, after the existing Phase 1 `schema.sql` and
`phase2.sql`, only to the dedicated local test database. It adds
`nbd_ai.operator_reviews` and `nbd_ai.test_send_approvals`; it is not a production
migration. Existing encrypted drafts, inbox, outbox, controls, consent, routes,
quotas, audit and delivery tables are reused.

```js
const { OperatorService } = require('./operator-phase3/service.cjs');
const { mountOperatorRouter } = require('./operator-phase3/router.cjs');
const { WhatsAppTestTransport } = require('./operator-phase3/transport.cjs');
const transport = new WhatsAppTestTransport(); // disabled; no credentials loaded
const operator = new OperatorService(store, config, { outbound, transport });
app.use('/operator', mountOperatorRouter({
  service: operator, opsKey: config.opsKey, origin: 'http://127.0.0.1:8848'
}));
```

Only mount on the loopback backend, never the public guard. The router also
checks the socket peer, exact Host, same Origin and Fetch Metadata. It requires
the operator bearer header on all data/mutation routes, sets no-store and CSP,
and offers no send, activation, key, SQL, filesystem or model endpoint. Its
password input stays in page memory, never URLs or browser storage. The local
operator is a privileged trusted user; do not share that access key with the
model or a customer. Reload/close the page after use.

`operator.buildDraft(eventId)` can prepare a useful deterministic draft after
durable admission while GPT remains unavailable. It refuses an active worker
lease or a draft owned by another workflow. Do not run both workers on the same
event. It marks Hindi/Hinglish STOP and human requests as paused; normal drafts
can be reviewed before consent but cannot be staged without current explicit
support consent. Grant consent only from recorded owner-reviewed evidence.
Refresh a draft after a consent/version change before approval.

`approveDraft(eventId, displayedDigest, evidence)` approves the exact displayed
renderer digest and stages one encrypted logical outbox reply, using the same
event dedupe key as Phase 2. It does **not** clear the global kill switch or send.
The review becomes stale after 15 minutes, a newer customer message, a change to
consent/takeover/route or a response-renderer change. The fallback contains no
prices, coupons, shipping amounts, confirmed delivery dates, fixed reuse counts,
private order information or appointment confirmation. Its conservative source
is listed in `fallback.cjs`; product/offer enquiries request backend validation.
Do not extend fixed text with unvalidated model-generated commercial claims.

## Separate owner approval before one real test reply

No actual send is accepted or authorized by this implementation phase. Before
an owner-controlled local invocation of `operator.dispatch(outboxId, proof)`:

1. Verify current official WhatsApp policy and that this exact customer-initiated
   free-form test-number reply has zero additional cost. Record the official
   policy URL and review time. Never infer cost eligibility merely from an open
   messaging window or the earlier successful Meta template test.
2. Display the exact staged text, SHA-256, outbox ID, test App/WABA/phone/recipient
   and short expiry to the owner. Obtain approval for that concrete single reply.
3. Sign `approvalClaims(...)` with a separate owner-controlled Ed25519 private key.
   `signApproval` is a local owner-tool helper, not a server endpoint. Runtime
   gets only the public key. Keep private keys and proofs outside logs, chat,
   source control and the restricted Hermes runtime. A proof expires within five
   minutes, includes fresh policy/cost eligibility, and binds exact text and IDs.
4. Separately wire `activationProvider` to return
   `OWNER_APPROVED_SINGLE_TEST_REPLY` only for the accepted local test, supply
   the same public verification key to transport and service, and clear only the
   outbound kill switch under the approved operator action. Leave inference and
   marketing killed. The browser review page cannot do these actions.
5. Supply `tokenProvider` from the secure external test credential store. It is
   called only after all pre-send gates. It must return a freshly provisioned,
   unexpired test access token with provenance
   `fresh-owner-provisioned-test-token`, exact App/phone IDs, declared scopes
   containing `whatsapp_business_messaging`, and `expiresAt` epoch milliseconds.
   This is provisioning metadata, not proof that a token is valid or scoped:
   owner provisioning must verify actual token app, permissions and expiry using
   official Meta tooling. Never reuse the screenshot token or personal OAuth.
6. Invoke a single local dispatch. Disable activation and restore the global
   outbound kill immediately afterwards. No campaigns, templates, alternate
   recipients or production numbers are implemented.

The dispatcher rechecks consent, takeover, exact recipient route, current window,
kill switch, latest enquiry, immutable renderer text and owner-proof expiry. A
durable approval nonce/outbox reservation and one-send-per-minute quota precede
network IO. Concurrent dispatches cannot send the same outbox twice. Once
reserved, it never retries automatically, including definite provider rejection.
The transport fixes the official Graph v25.0 test-phone `/messages` endpoint,
plain text message type and recipient, forbids redirects, limits response bytes,
and never exposes provider response bodies or tokens. A successful POST means
`accepted`, not delivered; existing signed delivery handling must reconcile the
provider receipt into delivered/read. Timeout, malformed/missing receipt,
ambiguous HTTP failure or a crash after reservation means unknown. Reconcile
with Meta and the delivery log manually; do not create a replacement reply
until the original outcome is known. A STOP received after the HTTP request has
already left cannot retract that request; current checks occur immediately
before network IO.

## Local evidence and rollback

Run `node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceOperatorPhase3`
after registering that suite in the fixture runner. Its provider fetch is injected
and synthetic; the fixture blocks external network access. No real token, send
or inference is used. Real acceptance must be reported separately.

Rollback: leave/restore all kill switches, remove the loopback operator mount,
stop the local test process, and retain or back up the dedicated test database
for audit. Removing these modules requires no storefront, customer, mail or SEO
change. Do not drop shared tables or production data. Parent ingress rollback
is separate from this local workflow.
