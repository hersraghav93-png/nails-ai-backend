# Post-launch optimization · 12 December 2026

Production remains on RC2 Render `dep-dceknik9v7es73bd6440` / `9388931e9d6a2cf5f6970259f0555b12a7cbbd1f` and Pages `2d0e9362-fe23-44e0-beca-657c77393070` / `71360115f50d205d5f4de345cc7af72f685bf9c8`. The original artifacts, recovery records and `fb1fb91` remain intact. No migration, permission increase, infrastructure creation, retention deletion or production deployment occurred.

## Measurements and diagnosis

Evidence is in [postlaunch](evidence/postlaunch). Samples are supervised diagnostics, not statistical service guarantees. Each browser context uses an isolated guest session with explicit support consent. The normal End chat action follows the tests. Direct staging diagnostics withdraw their support consent explicitly. No orders, payments, external messages or model calls were made.

| Component | Observed result |
| --- | --- |
| Production browser, reuse | 6,822 ms response, 2.1 ms DOM observation |
| Production browser, product | 8,074 ms response, 3.4 ms DOM observation |
| Staging browser baseline, reuse | 226 ms response, 2.7 ms DOM observation |
| Staging browser baseline, product | 690 ms response, 3.9 ms DOM observation |
| Staging server, initial sizing | 74.30 ms total, 71.46 ms SQL, 0.19 ms acquisition, 41 queries |
| Staging server, cached product | 69.90 ms total, 66.99 ms SQL, 0.14 ms acquisition, 37 queries |
| Warm direct readiness, production | 435 ms client elapsed |
| Warm proxied readiness, production | 461 ms client elapsed |
| Warm direct readiness, staging | 99 ms client elapsed, 2.50 ms server, 2.19 ms SQL |
| Warm proxied readiness, staging | 117 ms client elapsed |

Render metadata confirms production is Oregon and staging is Singapore. Both protected database connection hostnames identify the existing Singapore region. Sequential SQL round trips across those regions are the leading explanation for the persistent warm production delay. The equivalent staging request spends roughly 96% of server time awaiting database calls. The local difference between a warm direct and proxied readiness read was about 26 ms in production and 18 ms in staging. These are single sequential samples with connection reuse, not isolated Cloudflare CPU measurements. The first samples used new connections and were slower.

Both initial edge readiness requests returned 503 at approximately 12–13 seconds and direct readiness then succeeded. That is wake/recovery evidence, distinct from the later slow warm answers. The subsequent repeatable multi-second production responses cannot all be attributed to cold start. Neon wake was not separately established.

Exact production SQL durations and pool wait are unavailable without adding production instrumentation. No such change was authorized. Staging timings include SQL round-trip time, not just database CPU. Guest chat does not call Firebase token verification on each message. It does enforce current session, ownership where applicable, quotas and final consent/version checks. These session queries are part of the aggregate SQL time. Firebase customer and operator verification were not timed separately in this diagnostic.

Sizing and reuse need no external business fact request. Product answers use the existing public publication endpoint, a bounded 15-second fact cache and fresh per-turn snapshot consistency. The cached direct product samples omit a new publication fetch. Browser product samples can include it. Fact-fetch time and the owning API's separate database work were not independently instrumented, so they cannot be inferred by subtracting those differing samples. No cache TTL was increased. No model or provider request exists in this path. Encryption, deterministic response generation and application logic share the remaining approximately 3 ms server time in these staging samples. JSON serialization and browser parsing are not individually isolated.

Cloudflare currently omits upstream application Server-Timing from proxied responses. The new sanitized timing header is visible only through the staging backend's existing trusted proxy boundary. Timing includes fixed metric names, elapsed values and query counts, with no SQL parameters, identity or customer text.

## Implemented and hosted on staging

`d2ae178` adds staging-only request/query/acquisition timing and recognizes the exact Hinglish reuse wording. `a5acc0177358c8cdda807144a6d9bec5b84c2c8d` combines two pairs of locked reads into scoped joins, retaining both row locks, transaction boundaries, lease checks and consent/version fences. Production authentication and all session checks remain unchanged. Automatic approval review rejected a separate proposal to remove an early session lookup because of authentication risk. That proposal was abandoned and is absent from both commits.

Existing staging Render deployment is now `dep-dcelgmd9el5s73b5dumg`, on `a5acc01`. Pages staging stays `f1a67ee3-d539-439a-859d-a494ec2c79d1`. No frontend rebuild or deployment.

| Staging direct request | Before | After |
| --- | --- | --- |
| Initial sizing SQL requests | 41 | 39 |
| Initial sizing server time | 74.30 ms | 70.26 ms |
| Initial sizing SQL time | 71.46 ms | 67.64 ms |
| Cached product SQL requests | 37 | 35 |
| Cached product server time | 69.90 ms | 63.18 ms |
| Cached product SQL time | 66.99 ms | 60.29 ms |

The request count reduction is deterministic. The 5–10% measured server improvement is a small sample. Browser sizing was 535 → 518 ms, reuse 208 → 196 ms, while product was 474 → 879 ms, rounded. Browser variation and uncached fact retrieval prevent a claim of consistent end-to-end speedup. This patch alone will not resolve the full production gap. Do not claim a production latency improvement until separately approved deployment and measurement.

34 focused unit tests passed. Disposable PostgreSQL Divv2 suites, eight release groups and eleven identity groups passed, covering duplicates, concurrent rendering, takeover during generation, lease ownership, consent, cross-channel isolation, scoped grants, revocation and fixture-free release composition. An initial direct invocation of the release script correctly rejected the missing disposable harness. It was rerun through the required harness. The initial direct diagnostic client used an unsupported constructor and was corrected. `measured-before.json` is partial evidence; use `measured-before-fixed.json` and `measured-after.json` for server comparisons.

The exact production Hinglish phrase now produces a Hinglish reuse answer on hosted staging. Explicit language selection still wins, and existing product-context, removal, sizing, application, booking and handover tests pass. Ambiguous language and unrecognized phrasing remain heuristic. No GPT capability is implied.

## Recommendation and next approval

Keep the working production release. Review this modest backend patch independently of any further performance work. A larger improvement needs further reduction of sequential database exchanges, or a separately reviewed plan to place the backend nearer the existing database. No service relocation, database move or duplicate service was performed or assumed free. Any such infrastructure change needs its own quota and rollback assessment. No action or credential is required from the owner to complete this optimization task.

Staging rollback can redeploy the accepted backend `9388931` using the existing service and leave Pages untouched. Production rollback continues to follow RC2-PRODUCTION.md. The optimization is source-only for future production review; approved RC2 artifact manifests have not been regenerated or replaced.

## Shortest external integration sequence

1. Reuse the AppContainer Hermes worker, zero native tools, credential-free framed IPC, typed actions, deterministic fact validation and supervisor budget interface. Reuse `auth-phase3/protocol.cjs`. OpenAI's current [local/open-source guidance](https://developers.openai.com/siwc/token-sharing-open-source) directs remotely hosted applications to the partner-interest route. Obtain workload eligibility for this customer service and a separately approved NBD authorization before implementing its real OAuth controller. The installed personal Hermes Codex backend route is not proof of public SIWC entitlement. Do not inspect or copy its tokens.
2. An app registration does not create another usage allowance. [OpenAI's usage controls](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) confirm app caps share Work/Codex usage. Identify a separately authorized existing allowance, or obtain an explicit owner allocation before consuming any. The [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) still reject max_output_tokens. Resolve hard consumption enforcement before claiming the existing token budgets work with this route. No zero-cost eligible entitlement has been established. After those gates, use a distinct protected NBD credential store and one bounded synthetic public Responses request, requiring terminal completion and actual usage reconciliation. Credits and auto-purchase stay off. Provider eligibility is the blocker, not another architecture audit.
3. For WhatsApp, preserve the registered challenge and signed dashboard POST evidence and strict synthetic-account rejection. In a later explicitly authorized acceptance window, privately replace the exposed authorization, read the messages-field and exact WABA app subscriptions, then send one actual test-recipient enquiry. Check unpublished-app delivery restrictions and applicable cost eligibility then. Do not repeat registration. Reuse the official test-only transport and one-shot approval, exact recipient/WABA/phone binding, customer window, consent, delivery receipts and unknown-outcome controls for one approved reply. No Meta credential was requested or used here and the connector remains stopped.
4. Reuse the existing signed Instagram and Messenger adapters after WhatsApp acceptance. Authorize each test asset and required permissions separately, confirm signed messages from approved test senders, then exercise review and receipts before mounting either route. Keep identities isolated absent verified linking. No publication or production sending is implied.

The only future owner decisions are a separate production patch deployment approval, an eligible model entitlement and usage allocation, and the deferred Meta acceptance window. All external inference, messaging, lifecycle sending, marketing and new offers remain disabled. All work uses existing free services without changing plans or billing. Usage counters were not refreshed from the billing UI in this task, so no new exact remaining monthly allowance is claimed.
