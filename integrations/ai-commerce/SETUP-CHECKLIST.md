# NBD AI Commerce · single release checklist

Updated 12 December 2026 IST. [RC2 hosted results](phase5/RC2-HOSTED.md) · [Production and rollback runbook](phase5/RC2-RELEASE.md) · [RC1 evidence](phase5/HOSTED-ACCEPTANCE.md)

## Staging complete

- [x] Existing isolated Pages, Render and Neon targets, automatic deployments off, separate logins, pre-010 staging dump and independent restore, 010 ledger and 011 grants. No RC2 schema change.
- [x] RC1 genuine customer isolation, login/logout, consent, rate and ownership controls. RC2 real owner and restricted staff, role revocation and temporary identity cleanup. Owner grant restricted to staging.
- [x] Hosted review without dispatch, takeover, consent withdrawal, inactive offer revision, emergency pause and website-only recovery.
- [x] Checkout confirmation and duplicate-safe retry, booking dialog, analytics scope, language changes, seven widths, lazy loading, canonical set and staging noindex. Real Render wake recovered automatically. Neon was already active.
- [x] Original staging rollback export verified against 21 keys. Preserve the protected receipt and encrypted backup.

## Production release status after authorized preflight

- [x] Owner approved the exact [RC2 hashes](phase5/evidence/hosted-rc2/acceptance.json), existing-service configuration, website-only scope, release window, responsible operator, recovery point and rollback triggers. Accept the observed cold-start tradeoff and temporary outage behavior.
- [ ] Production preflight failed the Firebase phone-bound administrator gate. The database UID matches, but Firebase has no linked phone and email verification is false. Confirm access and resolve that discrepancy through the existing approved mechanism. Never copy the staging role, UID, keys, accounts or authentication settings into production.
- [ ] Retention proposals and private recovery exercise were authorized. The encrypted backup and diagnostic restore completed, but two provider-managed default grants remain unrecovered. restoreVerified is false. Check live deployment IDs, account usage and zero-cost headroom immediately before the change. Obtain an encrypted production backup and verify an independent private recovery against a consistent snapshot. Require the matching signed-off receipt before 010.
- [ ] After the failed administrator and recovery gates pass within the authorized scope, perform [the ordered release](phase5/RC2-RELEASE.md), test scoped grants and business API access, then complete live operator, privacy, storefront and SEO smoke checks. Stop on drift or failure. Keep all provider and promotion controls disabled.

## Deferred independently of website release

- **WhatsApp** · Preserve the successful challenge and signed dashboard POST with strict synthetic-identity rejection. Leave the connector stopped. Later revoke the exposed test authorization, provision fresh least-privilege test access privately, verify the messages field and WABA subscription, check unpublished-app rules, and seek separate permission before any publication. Real inbound, cost eligibility, consent, customer window, exact draft, one-shot approval and receipt reconciliation remain required before any test send. No production phone changes.
- **Instagram, Messenger and identity linking** · Obtain separate test authorizations and signed route acceptance before mounting adapters. Keep channel histories, consent and identities separate until both accounts are independently proved.
- **GPT and Hermes** · Require explicit workload entitlement, separate credentials, hard spend and usage limits, isolation and synthetic acceptance before inference. No personal OAuth, shared allowance consumption, credits or billing.
- **Promotions** · [Owner policy decisions](phase4/OWNER-POLICIES.md) and [review examples](phase5/OFFER-REVIEW.md) remain inactive. Confirm eligibility dates, history, limits, eligible items, exclusions, complimentary grouping, coupons, stacking and shipping policy before activation. Delivery is confirmed separately.
- **Lifecycle and Resend** · Keep marketing, reminders and campaigns off. Require separate marketing consent, server ownership, conversion and withdrawal suppression, takeover checks, quiet hours, sender approval, unsubscribe and verified delivery events. Preserve authentication mail independently.

Current result is NO-GO. Stable production is retained. See [production preflight evidence](phase5/PRODUCTION-PREFLIGHT-2026-12-12.md). No migration or production deployment occurred.
