# Additive manifest — preparation only

The disposable harness applies the existing business migrations through 009, then these integration schemas in order:

1. `../schema.sql`
2. `../phase2.sql`
3. `../operator-phase3/schema.sql`
4. `../divv2/schema.sql`
5. `../promotions.sql`
6. `../phase3b/lifecycle/schema.sql`
7. `../phase3b/promotion-console/schema.sql`
8. `identity/schema.sql`
9. `lifecycle/schema.sql`
10. `commerce/schema.sql`
11. `operator/schema.sql`
12. `review.sql`

All paths are relative to this directory except the numbered parent paths. Existing migrations must be checked against the owning migration ledger: do not replay non-idempotent scripts or seed demo users/roles/offers into production. Each new schema file is a reviewable additive migration candidate, not approval for execution.

Identity adds hashed expiring customer sessions and scoped quotas. Lifecycle adds ownership-bound saved-product/follow-up state. Commerce adds authoritative request/idempotency records; operator adds sanitized management audit metadata. Existing customer/order/booking rows and production prices are not migrated by this phase.

Before release, wrap approved pending DDL in a single controlled transaction with a migration checksum/ledger and backup checkpoint, evaluate lock duration, and fail on schema drift. Validate restricted runtime grants before enabling any route. The local harness deliberately owns a fresh schema and creates disposable synthetic identities only there. Its fixture entrypoint is not a production migration tool.
