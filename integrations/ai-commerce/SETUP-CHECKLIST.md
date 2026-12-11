# Consolidated external setup and approval checklist

## Phase 5 hosted acceptance · 12 December 2026

**Staging deployed. Production remains NO-GO.** See [hosted results, screenshots and exact rollback](phase5/HOSTED-ACCEPTANCE.md). Prior local preflight and login blockers are historical.

- [x] Existing staging Render and Pages deployed with automatic builds disabled. The scoped edge uses the fetch_redirect_error flag. Production services were excluded.
- [x] Empty acceptance and recovery databases, encrypted dump and verified restore through 009, migrations 010 and 011 and separate logins verified.
- [x] Three real controlled sign-ins in isolated Firebase, account ownership and negative permission tests. Both disposable identities were removed. Owner UID verified privately.
- [x] Hosted seven-width storefront, support consent, rate limit, STOP, booking dialog, disabled messaging, one synthetic pending order and all 36 canonical pages checked.
- [ ] Select a legitimate staging administrator verification route. The current provisioner requires a phone verified on the same UID, and staging phone sign-in is disabled. Email proof alone cannot grant a role. Do not bypass verification, enable SMS or attach billing. If an email-based provisioning change is preferred, it requires separate security review and authorization.
- [ ] Complete positive administrator and restricted staff acceptance, role removal, operator takeover, review-only approval and emergency controls. No fake persistent administrators.
- [ ] Resolve the checkout browser confirmation evidence gap, limited aggregate analytics permissions and cold-start suitability. Approve the exact production package, backup and recovery, retention, capacity and rollback separately.

Production still requires a separate exact-candidate approval, private backup/restore evidence, capacity review, real authentication acceptance and rollout/rollback sign-off. The proposed 10%/15%/lowest-eligible complimentary rules remain incomplete inactive review proposals; approve remaining dates/limits/history/product/coupon/grouping rules separately. Shipping remains the current zero accounting placeholder with delivery confirmed separately, not a free-delivery policy.

Deferred by the owner. No action is required now to continue using local previews or simulated-provider tests. Do not use this checklist as authorization to publish, buy credits, add billing, deploy production, migrate a phone or send a campaign.

## Meta subscriptions and real conversation acceptance

- Revoke only the screenshot-exposed test authorization; generating another token is not proof of revocation. Keep the app, business assets and existing business phone intact. The exact test-app revocation instructions remain in `PHASE3-META-ACCEPTANCE.md`.
- When ready, generate a **fresh temporary** credential for app `3554620398049239` and only test WABA `1662536298655967` / phone ID `1415796158291311`. Use required WhatsApp permissions, not optional ads, Pages or portfolio-wide administration. The local masked prompt now requires an explicit unchecked revocation confirmation before saving; never paste a token in chat.
- Read-only official checks must establish both layers: `GET /{app-id}/subscriptions` for `whatsapp_business_account.messages`, and `GET /{WABA-id}/subscribed_apps` for the exact app. Verify the intended phone belongs to the test WABA and inspect any callback override. Do not repeat callback registration: its real challenge already returned 200. API verification of the account subscription was deferred, not completed.
- Determine whether this precise test-account configuration permits a physical message while unpublished. The dashboard warning alone does not establish the app-to-WABA subscription, nor prove a test-number exemption. Do not accept/edit dashboard placeholder IDs as a customer message or as consent/window evidence.
- If publication is genuinely required, inspect the actual dedicated app's current publishing checklist. Present the exact click/action, required permissions/access review, existing approved privacy/data-deletion URLs, business/data-access requirements, test-asset list and cost implications **before asking for approval**. Do not invent a universal list of mandatory Meta requirements or publish automatically. Confirm separation from production phone registration, billing and other business assets. Rollback must include stopping test ingress, reverting app mode if Meta permits, and revoking only new test subscriptions/grants; publication's data-access effects cannot be assumed reversible merely by changing a local flag.
- After a permitted real enquiry: verify signed account/recipient admission, actual physical-origin evidence, durable inbox, deterministic current draft and internal duplicate replay. The acceptance helper explicitly does not establish physical origin by itself. Exercise STOP and human takeover with the approved test recipient. Keep consent/window/route checks and all kill switches.
- Before the one outbound test: independently confirm the current Meta pricing and available zero-cost test/service eligibility, obtain current explicit support consent and exact draft approval, verify the fresh token/app/asset/expiry, then obtain the separate expiring owner signature. Use only the existing one-shot test utility; no templates/campaigns/arbitrary recipients. Unknown outcomes cannot be retried blindly. No billing attachment or paid message is approved.

## GPT and restricted Hermes

- Establish that the customer-facing NBD workload is eligible for official Sign in with ChatGPT or identify another **already authorized** zero-additional-cost entitlement. Open-source Hermes alone does not grant a commercial service entitlement.
- Separately authorize the NBD client/host using the documented PKCE flow; never import personal Codex/Hermes credentials. Preserve app attribution, granted inference scopes, issuer/account/client validation, protected storage and usage accounting. Current protocol code is offline preparation only.
- Agree explicitly whether any shared ChatGPT Work/Codex allowance may be consumed. App caps do not create a separate allowance pool. Keep credit use and auto-purchase off. Confirm provider-side hard-budget compatibility: current plan-usage limitations reject `max_output_tokens`. A client timeout is not proof of a hard generation limit.
- Only after those gates, approve one bounded synthetic inference acceptance test. Keep zero native tools, no filesystem/network capability inside Hermes, typed actions and backend commercial revalidation. Until then the working deterministic core and existing AppContainer simulator are the selected paths.

## Website, account linking and administrative identity

- Phase 4 now connects customer sessions to the owning Firebase verifier, including the existing email-login customer's resulting ID token, and tests ownership/switching/logout in disposable databases. Real Firebase provider acceptance and an approved HTTPS cookie/origin deployment are still required before production embedding. Never trust body-supplied IDs or use the preview operator key as customer/admin authentication. Preserve live Divv and SEO until deployment approval.
- For cross-channel linking, implement the owning backend verifier for two explicit, fresh same-customer proofs. Keep conversations, histories and channel consent separate; linking is not blanket permission to message.
- The Phase 4 operator workspace uses owning backend authentication and live database RBAC checks; the disposable demo issuer and temporary administrator are fixture-only. Before release, use the existing genuine business administrator and remove all fixture routes. Offer management still requires current `discounts:manage`; an operator key never grants it.
- For Instagram/Messenger, supply dedicated test assets/secrets and obtain individual testing authorization before enabling their public callbacks. Their signed adapters are implemented but unmounted. No social provider send implementation is activated.

## Promotion and shipping decisions

- Approve actual offer definitions, not merely capabilities: percentage/code, validity, redemption caps, eligible SKUs/categories/exclusions, and verified guest treatment.
- Choose first/returning-customer history criteria and rules for verified historical guest-order claiming.
- For Buy 2 Get 1, choose complimentary-unit selection, grouping and repetition. Choose treatment of existing catalogue pricing, mutual stacking/order/exclusion groups, and confirmed shipping treatment. No choices are made by the model or console.
- Confirm shipping presentation/accounting before changing it. The website presently excludes delivery from items total and confirms it before payment; existing checkout stores zero as a placeholder. No fee, threshold or free-delivery policy has been introduced.
- Approve any eventual production migration/checkout adapter separately. Reuse existing ownership, sizing/address validation, transaction/idempotency and post-commit side effects. All current proposal creation is inactive; there is no live activation endpoint.

## Lifecycle, marketing and email

- Phase 4 implements the scheduler's authoritative adapter for verified subject ownership, actual cart/order conversion, owned saved products, requested follow-ups and takeover. Local acceptance covers these states; the pending production mount/migration must preserve the same ownership and consent checks. Browser events alone never prove commerce state.
- Approve actual quiet times, delays, frequency limits, retention, copy and eligible channels before sending. Existing test review defaults are not a production campaign policy.
- Connect consent-aware website events only after customer identity/origin and entity ownership verification. Do not treat support consent as promotional consent. Withdrawal, conversion and takeover must suppress queued work at review and delivery time.
- Complete marketing sender/address/domain and unsubscribe/suppression/delivery-webhook acceptance on the existing Resend integration, without changing authentication email behavior. Public Resend routes remain disabled until separately authorized. No actual email or campaign has been sent by these tests.
- Production rollout needs an approved zero-additional-recurring-cost hosting/availability decision, exact deployment/configuration and rollback. No paid worker, queue, database or new phone is proposed or provisioned here.

## Phase 4 release gate (one consolidated checklist)

- Review `phase4/PHASE4.md`, browser evidence, `phase4/OWNER-POLICIES.md`, `phase4/DEPLOYMENT.md` and `phase4/MIGRATIONS.md`. All new offers remain inactive. Approve exact commercial terms only when ready; the capabilities themselves do not activate discounts.
- Approve a concrete nonproduction/production candidate separately, after backup, migration ledger, scoped database credentials, real Firebase verification and HTTPS cookie/origin acceptance. Never deploy the disposable Phase 4 server, synthetic identity issuer, temporary demo administrator or local HTTP cookie settings.
- Confirm actual existing infrastructure allowances and acceptable cold-start behavior. The deterministic website backend can be desktop-independent; free-tier Render/Neon do not guarantee uninterrupted availability. Local Hermes stays optional, and paid inference remains off.
- Approve retention, recovery and monitoring policy before scheduling cleanup or enabling marketing. No production tracking, promotional email or campaigns are enabled by local preview use.
- Meta token provisioning, WABA subscription inspection and genuine WhatsApp inbound/approved-reply acceptance remain **deferred**. Existing challenge/dashboard POST evidence and strict test bindings remain preserved. No callback re-registration or credential request is needed during Phase 4.
- Optional local cleanup: when Meta testing is not in progress, run the existing `phase3/session.ps1 -Action StopTunnel` to stop only the supervised connector, retaining DNS/tunnel configuration. This is a recommendation; Phase 4 does not delete or recreate those resources.
