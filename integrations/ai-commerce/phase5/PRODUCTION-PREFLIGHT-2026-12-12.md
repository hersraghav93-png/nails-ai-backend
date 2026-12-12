# Production RC2 preflight · 12 December 2026

**NO-GO. Stable production retained. No application deployment, production migration, new production login, role change, promotion activation or provider configuration change.** The exact RC2 artifacts passed verification, but administrator and complete recovery gates did not.

## Verified release and isolation

Backend source 9388931e9d6a2cf5f6970259f0555b12a7cbbd1f and all 72 packaged files match manifest 977ebfaaf328923dff7b3aa1414bca94c4b43cf59cf9a3576638e0b15fb0195f. Frontend source 71360115f50d205d5f4de345cc7af72f685bf9c8 and all 611 production files match manifest 1584d0b4f41659f54d1c4ac25ca0ae2418201be692ca13a32639969ff6248dc1. No artifact changes.

Production Pages remains 0630d2e9-a43a-4e47-ac79-028862c8a049. Render remains dep-dc8vjtuc6qcc73a6o190 on 717e3fd395654e598b44260bf0908f1c661dabd1 with auto-deploy off and branch main. Existing Pages compatibility flags remain unchanged. Encrypted full project settings, Render metadata/deployment pointers and nine-setting production environment export are stored privately with DPAPI. The export decrypted byte-for-byte and its temporary plaintext file was removed. Production export has no explicit NODE_ENV. The future approved configuration must set production deliberately and preserve existing Firebase, Resend and catalogue values. Never use the staging export here.

Verified Neon production project snowy-field-03627992, branch br-lucky-boat-b32cw1oo, direct TLS hostname ep-late-sun-b3glienp.c-4.ap-southeast-1.aws.neon.tech and database neondb. Existing owner principal used read-only transactions and the dump. No new migration principal or runtime principal was created. Migration 009 exists. Integration namespace and release ledger are absent, so 010 and 011 remain unapplied. No retention cleanup or startup job was executed. retention.sql references absent integration tables, so running it on stable production would fail. Its report is deferred until an approved successful migration.

## Administrator blocker

The production database owner row has super_operator, required orders:read, orders:update_status, discounts:manage, config:edit and audit:view permissions, plus email and phone verification timestamps. The Firebase account for the same UID and approved owner email has emailVerified false, no linked phone, and password as its listed provider. It is not disabled. A service-account lookup of that exact UID and an independent getUserByEmail confirmed the match and discrepancy.

The dedicated production account browser has no current Firebase or NailsAuth user. A database timestamp is insufficient evidence of a Firebase-verified phone. No owner role, phone, verification bit or UID was changed, and the staging provisioner was never used. Owner authentication was requested through the dedicated visible tab. Even a successful email sign-in will not itself prove phone binding.

Before activation, the existing account must satisfy the existing phone-bound verification and a fresh revocation-checked token must pass backend RBAC and emergency access. If that account cannot do so through the existing mechanism, the discrepancy needs an explicitly reviewed correction. This preflight does not authorize modifying production identity bindings or enabling SMS.

## Encrypted backup and recovery

[Sanitized recovery evidence](evidence/production-preflight-20261212/recovery.json)

A repeatable-read exported snapshot was used for the full pg_dump custom archive and private inventory. The 548,091-byte dump was encrypted immediately with CurrentUser DPAPI and decrypted for equality before restore. SHA-256 is 8155a12986c305e70f7571ead54f15ca86b00a5f97136d579f05f26bf57a105d. All customer values and inventories remain encrypted outside Git. Keep this archive and dependent keys for at least the proposed 30 days, with no automatic expiry. Recheck freshness before a future release window.

Created only one private production recovery branch rc2-production-recovery-20261212, br-super-moon-b3krvgiz, under the production Neon project. Dedicated endpoint ep-crimson-mouse-b3wa7awq is fixed at 0.25 CU. The branch inherits production privately. Actual restore was into the separate initially empty template0 database nbd_rc2_production_recovery. No application, staging, public preview or existing staging recovery target points to it. Existing archived branches remain untouched. A requested suspend interval was rejected before creation. Retrying without that unsupported setting created one branch. The provider's Free idle behavior is retained.

The strict full restore failed on two DEFAULT ACL entries owned by Neon's managed cloud_admin role. Its single transaction rolled back. After confirming the target was empty, a diagnostic restore omitted exactly those two entries from a temporary TOC. The original encrypted dump was unchanged. This diagnostic restore succeeded. All 64 tables, snapshot row counts/digests including users/orders/bookings, indexes, sequences, extensions, existing business table grants and role attributes match. All 646 constraint definitions match after narrowly normalizing varchar-array casts and generated NOT NULL names. Original definitions remain privately preserved.

**restoreVerified remains false.** The two managed defaults are absent from the recovery database and cannot be set by the available owner principal. No broad privilege escalation or grant was attempted. This is a failed complete-recovery gate even though business data and object access grants were recovered. The default-grant recreation strategy needs provider-supported resolution and another complete verification. The receipt must not be used for migration 010. No restoration over the live database is authorized.

## Capacity, health and policy

Render dashboard showed 26.37/750 instance hours, 2/500 build minutes, 8 MB/5 GB bandwidth, 2/25 services and USD 0 accrued/projected. Reserve against the higher earlier 26.72-hour reading. Neon reported a Free organization, five original branches and six after recovery creation, 5,307 production compute seconds and 1,437,171 transfer bytes before recovery. These counters can lag. Production database was 15,867,904 bytes, with 12–13 connections observed against max_connections 901. No plans, billing or paid resources changed. Existing plan limits were checked against [Neon documentation](https://neon.com/docs/introduction/plans). Recovery is not attached to a continuous worker.

[Production health evidence](evidence/production-preflight-20261212/health.json) verified all 36 public pages, canonical URLs and structured-data hashes. Homepage and sitemap SHA-256 remain unchanged. Account and admin noindex remain present. There were no new production test orders, bookings, payments, carts or conversation writes. New operator and Divv production acceptance is blocked before deployment.

The proposed retention targets remain under review with no deletion enabled. [CERT-In directions](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf) specify 180-day logs within India for covered entities. Their applicability and storage location require confirmation for the business. The [DPDP Rules 2025](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) include one-year processing/log retention in Rule 8(3), with relevant rules commencing eighteen months after Gazette publication under Rule 1(4). Reassess the 30-day content and 180-day audit targets before any deletion or that commencement. Do not apply blanket short expiry to transactions, authentication, suppression, consent or idempotency records. This review does not assert that every category has the same legal retention period.

## Resume and rollback

Resolve the production Firebase phone-binding discrepancy and prove live emergency access. Resolve the managed default-grant recovery limitation and obtain a fully verified matching receipt. Then refresh quota, snapshot freshness and deployment identities, and follow RC2-RELEASE.md within a new supervised window. Existing authorization remains recorded. No new approval is needed for unchanged authorized actions, but any material identity or artifact correction needs its own concrete review.

No rollback is needed because cutover never began. Retain both current stable deployments and encrypted settings. No destructive DOWN, database restore or resource deletion was performed. If a future deployment regresses, pause support first and use the exact stable deployment IDs and protected snapshots in RC2-RELEASE.md. Retain the recovery branch, dump, receipts and original acceptance evidence privately.

GPT/Hermes, Meta, marketing, campaigns, lifecycle dispatch and new offers were not activated. Staging RC1/RC2 and the stopped Meta connector were untouched.

