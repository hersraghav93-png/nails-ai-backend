# GPT authentication finding — 4 December 2026 IST

Historical Phase 2 finding. The current official Sign in with ChatGPT investigation and remaining workload/allowance/budget gates are in [GPT-AUTH-PHASE3.md](GPT-AUTH-PHASE3.md). The older general API-entitlement conclusion below must not substitute for that updated result.

## What was verified locally

The personal Hermes configuration selects provider `openai-codex` and model `gpt-6.1-sol`. A metadata-only inspection of the credential store found access-token and refresh-token fields for that provider. The source's default route is `https://chatgpt.com/backend-api/codex`. No credential value was printed, copied into the NBD runtime, refreshed or used for an inference request. No personal conversation/session was inspected. There was no account/billing/entitlement probe.

These findings establish an existing personal Codex OAuth route. They do not establish an NBD application registration, supported commercial unattended-workload permission, current model entitlement, a usable project API key, remaining allowance or an approved spending cap. The absence of a scope field in the inspected record is not proof that no scope was granted; it means no suitable application grant was established by this inspection.

## Current official options

OpenAI now documents optional ChatGPT plan usage in eligible participating apps, with app limits and controls over whether credits can be used. Its developer quickstart distinguishes selected commercial/private clients from the supported open-source flow, and separates identity sign-in from inference scopes. Therefore it would be wrong to conclude that every third-party integration requires purchased API credits. It would also be wrong to treat the existing personal Codex token as proof that this customer-facing business workload is authorized. See [ChatGPT plan usage](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) and the [Sign in with ChatGPT quickstart](https://developers.openai.com/siwc/quickstart).

The documented app-server integration uses an app's own authorized token and app attribution; a client model catalogue is not an entitlement check. Actual successful inference verifies entitlement for that request. We have not performed that request. See the [official app-server contract](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server).

## Decision for this branch

**The existing authentication is not verified suitable for direct reuse as the NBD service credential.** Do not point the customer system at the personal gateway or import its `auth.json`. The sandbox receives no provider credential; a trusted supervisor must own any future approved provider authorization outside the runtime.

Before a real test, select and authorize one supported route:

1. **Eligible registered app/ChatGPT plan route:** Establish that this NBD workload and client are eligible, use a distinct app authorization/storage boundary and correct inference scopes, apply app usage limits, and keep credit use disabled under the ₹0 goal. Do not assume eligibility or extract a token from another app's login.
2. **Approved OpenAI API project route:** Provision a dedicated project credential privately, approve model/pricing and a hard local cap, and verify billing/quota terms. Do not buy credits, attach billing, enable recharge or activate paid inference merely to test this branch. Existing ChatGPT access alone does not establish API project billing or credit availability.

The currently implemented inference transport is simulator-only. `liveProvider()` always rejects; the standalone server has zero inference budget and a kill switch enabled. The positive integration test uses the actual isolated Hermes engine, a single synthetic GPT response and synthetic token prices. It is not provider acceptance, model-quality evaluation, proof of free entitlement or permission to consume credits.

No action is needed to finish local code verification. An authentication/usage decision is needed before the first real GPT sandbox request. Credentials should be provisioned through a private process/secret store after that decision, never pasted into chat or committed.
