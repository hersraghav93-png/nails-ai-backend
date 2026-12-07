# GPT authorization — Phase 3

Verified 4 December 2026. No sign-in, registration, token exchange/refresh, model-entitlement probe, inference or billing action occurred. No personal credential file or session was opened in this investigation.

Rechecked 8 December against the official plan-usage overview, preview limitations and usage-controls documentation. The applicable constraints remain: the documented local/OSS authorization route does not establish this customer-facing gateway's eligibility, plan usage shares Work/Codex allowance, and `max_output_tokens` remains unsupported. No new authorization or inference was attempted. Existing nine offline protocol tests passed again. This recheck does not require repeating the completed Hermes architecture audit.

## Current decision

Real GPT inference remains disabled. A supported **separate application authorization** mechanism exists, but a suitable entitlement for this customer-facing NBD workload has not been established under the owner's present constraints. Continue real messaging acceptance with deterministic grounded drafts and the existing simulator.

There are three distinct gates:

1. **Workload eligibility.** OpenAI's public local/open-source route exists. Its documentation directs paid or remotely hosted applications to a partner-interest process; the quickstart also distinguishes selected commercial/private clients. That does not establish that a locally supervised gateway serving remote WhatsApp customers qualifies as an open-source personal tool. Obtain an explicit eligibility determination for this concrete NBD workload or an approved private-client route; do not infer permission from Hermes being open source. [Local/open-source integration](https://developers.openai.com/siwc/token-sharing-open-source), [quickstart](https://developers.openai.com/siwc/quickstart), [partner-interest route](https://openai.com/form/sign-in-with-chatgpt-interest/).
2. **Preserving normal Codex allowance.** SIWC requests use the account's shared ChatGPT Work/Codex allowance. App percentage limits cap consumption and do not create or reserve a separate pool. Thus a nonzero test on the same owner plan cannot leave the normal Codex allowance untouched. The current instruction is preserved. A future test needs either a separately authorized entitlement or explicit owner authorization to allocate some shared allowance. Credits and auto-purchase must remain off; a percentage below 100% also prevents that app from using credits. No additional purchase is proposed. [Official usage and app-limit explanation](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites).
3. **Hard usage enforcement.** The public SIWC preview requires streaming Responses requests and currently rejects `max_output_tokens`. A client timeout or stopping reads does not prove a provider-side generation cap. Existing synthetic rupee/token budget tests therefore cannot prove a hard consumption bound on this route. Validate provider-enforced limits and reconcile actual terminal usage before claiming compatibility with the inference budget. Never switch to paid API credentials, auto-retry or another account after an error. [Preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

No NBD inference request or credit purchase occurred. Development in Codex is separate from authorizing this customer workload. A new app registration alone would not create another allowance pool.

## Installed Hermes compatibility

The installed public Hermes source still sets its Codex default to `https://chatgpt.com/backend-api/codex` in `hermes_cli/auth_constants.py:74`. Its login path includes reuse of existing OAuth credentials. Neither that login helper nor personal credential discovery was invoked. This is **not** the public SIWC plan-usage route.

The existing NBD AppContainer worker already intercepts one internal Hermes Chat Completions request through a credential-free SDK mock and framed stdio. A future trusted supervisor can map a separately authorized public Responses call back into that internal contract; simply changing a base URL is insufficient. No provider credential should enter Hermes, its copied home, request file, child environment or conversation. Keep zero tools, strict typed actions, deterministic facts and commercial validation intact. Current sandbox/simulator code was not changed.

SIWC inference uses `https://api.openai.com/v1/responses`, account-specific available models, `store:false`, `stream:true`, and a complete context array. Success requires a terminal `response.completed`; an entitlement/usage error can arrive after deltas have begun. A catalogue result or partial answer does not establish acceptance. [Public inference contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).

## Concrete preparation delivered

`auth-phase3/protocol.cjs` is an offline preparation module. It has **no network implementation, OAuth listener, system-browser launch, credential persistence, refresh or live inference transport**. It does not activate the shared runtime. Its readiness report defaults to closed and always reports that live transport is absent.

It prepares distinct NBD attribution, a stable opaque host identifier, fresh state/nonce/PKCE S256, exact `127.0.0.1` callback binding, denial handling, replay protection and issued-client binding. Mock token validation checks RSA/JWKS signature, issuer, audience, expiry, nonce, returning subject and actual granted scopes. It returns sanitized metadata rather than credentials. Protocol forms and authorization URLs are never automatically printed; treat them as transient sensitive data.

First registration uses the documented bootstrap client ID; only the subsequently issued client ID may be exchanged/reused. Identity-only scopes are insufficient: the requested and verified grant includes `offline_access`, `resource.invoke`, and `chatgpt.tokens.use.direct` alongside identity scopes. No client secret is used. The production discovery document currently advertises RS256 and the official issuer/JWKS endpoints. [Registration protocol](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [public discovery metadata](https://auth.openai.com/.well-known/openid-configuration).

No credential store has been provisioned because no eligible authorization is available. After the gates above, the actual controller must write a separately protected NBD record outside the repository/AppContainer, using Windows DPAPI and owner-only ACLs, with atomic replacement and serialized refresh. Never import personal Hermes/Codex tokens. Persist the issued client ID with the verified identity and stable host ID; keep account/workspace registrations separate. Sign-out must attempt the discovered revocation endpoint, clear the NBD record, and report unconfirmed revocation. [Account/session and storage rules](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

The owner-facing operator UI, if authorization is later enabled, must clearly identify NBD, the selected account and use of its ChatGPT plan, provide a first-use confirmation, and link to ChatGPT usage controls. Reaching a limit must stop inference and surface that control. No credit-purchase flow belongs in this ₹0 implementation. [Attribution and usage UI requirements](https://developers.openai.com/siwc/ui-ux-guidelines).

## Test evidence

Run from the backend checkout:

```powershell
node --test integrations/ai-commerce/auth-phase3/protocol.test.cjs
```

Nine tests pass. All tokens, authorization codes, models and RSA keys are generated fixtures; the tests do not call an issuer, open a callback socket or contact any provider. Covered: RFC 7636 S256 vector; independently random attempts; NBD attribution/scopes/resource; exact host/path/port/method/state; duplicate callback parameters; expiration/denial/replay; issued client and returning identity isolation; signed mock-token validation and malformed/unauthorized grants; public Responses request shape; incomplete streams and late usage failures; complete consistent usage accounting. This is protocol preparation evidence, **not real OAuth or model entitlement acceptance**.

## Precise remaining owner/provider steps

- Establish NBD workload/client eligibility through OpenAI's documented route. No form was submitted and no external client registered.
- Identify a separate existing authorized entitlement, or explicitly authorize a bounded share of the existing allowance. Keeping the owner's current Codex allowance wholly untouched rules out using that same allowance for a real test.
- Once those are resolved, confirm provider app limits, credits off and auto-purchase off in [ChatGPT usage settings](https://chatgpt.com/settings/usage), then approve one concrete synthetic test. Verify the hard-budget limitation before implementing live SIWC transport.
- Only then implement the real independent browser/loopback authorization controller and protected storage, followed by one bounded entitlement test. Never request credentials in chat or copy another application's credential record.

Rollback: remove `auth-phase3/` and this document. They are isolated and not imported by the runtime, package scripts or servers; no resource or credential revocation is necessary because none was created.
