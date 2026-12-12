# RC2 website-only release and recovery procedure

**Prepared, no production execution.** Use the exact hashes and deployment IDs in [the acceptance record](evidence/hosted-rc2/acceptance.json). Keep the staging-only owner module out of production operations. No production account or permission change is included.

## Before a production window

1. Require explicit approval of the two production hashes, window, operator, retention and rollback. Verify the Cloudflare project `nailsbydivya-production`, host `nailsbydivya.store`, deployment `0630d2e9-a43a-4e47-ac79-028862c8a049` and Render service `srv-d9cki8u1a83c7398rklg`, deployment `dep-dc8vjtuc6qcc73a6o190` at `717e3fd395654e598b44260bf0908f1c661dabd1`. Stop on drift. Preserve encrypted snapshots of both services' settings, bindings, release pointers and original auto-deploy policy. Include the stable Pages release and original compatibility date/flags. Never synchronize the staging blueprint.
2. Check remaining workspace hours, build and transfer quotas, Neon disk, compute and connection headroom including the pool of three and recovery target. Confirm the existing phone-bound production administrator can authenticate and has the intended support and emergency permissions. A staging role has no effect in production. Freeze other deployments for the approved window.
3. Use protected local service definitions with verified TLS and a dedicated migration principal. Independently check the approved live Neon project, branch, hostname, database, current_user and checkout migration 009. Prepare a separate empty private **production recovery** target within approved capacity. Never use either staging database for live data. Stop without a safe target.
4. Use a restricted encrypted volume outside the repository. The following examples assume a new private directory, PostgreSQL clients compatible with the server, and service names mapped privately to the verified targets. Stop on any nonzero exit. Record the dump digest before and after protected storage. Verify recovery from the decrypted copy, and cover existing extensions, roles, ownership and grants in the private recovery inventory.

```powershell
pg_dump --format=custom --file="$private/live-before-010.dump" --dbname=service=nbd_live_migrate
Get-FileHash -LiteralPath "$private/live-before-010.dump" -Algorithm SHA256
pg_restore --list "$private/live-before-010.dump" | Out-Null
pg_restore --exit-on-error --single-transaction --dbname=service=nbd_live_recovery "$private/live-before-010.dump"
```

Compare restored tables, counts at the dump snapshot, constraints, indexes, sequences, catalogue totals and user/order/booking integrity privately. Preserve migration, grant and key recovery evidence. The signed-off private receipt must include `environment=production`, exact `database`, `restoreVerified=true`, dump digest, distinct recovery identity, time, operator and `targetFingerprint` equal to hex SHA-256 of the migration URL's hostname followed by pathname. Verify independently before invoking the runner. The receipt fields alone do not prove a restore. RC1's staging receipt is ineligible.

## Additive deployment after approval only

Set `NBD5_MIGRATION_DATABASE_URL` via private injection, only for the migration process. From the backend repository use the pinned RC2 checkout with its production manifest. Inspect status and compare normalized 010 checksum `e6d70d2f537022295b705d10e27d8c720c29d70d7448931e0dd4b821badadfcf`. Stop on any partial schema, missing prerequisite or mismatch. Review existing memberships and PUBLIC privileges before 011.

```powershell
$p = 'integrations/ai-commerce/phase5'
$env:NBD5_APPROVED_CANDIDATE = '1584d0b4f41659f54d1c4ac25ca0ae2418201be692ca13a32639969ff6248dc1'
node "$p/migrate.cjs" --status
if ($LASTEXITCODE) { throw 'Status failed' }
node "$p/migrate.cjs" --apply --approve-production "$private/live-restore-receipt.json"
if ($LASTEXITCODE) { throw 'Migration failed' }
node "$p/migrate.cjs" --status
if ($LASTEXITCODE) { throw 'Ledger check failed' }
psql service=nbd_live_migrate --single-transaction --set=ON_ERROR_STOP=1 --file="$p/migrations/011_scoped_runtime.sql"
if ($LASTEXITCODE) { throw 'Grants failed' }
```

- Confirm 010 in `public.nbd_release_migrations`. Record 011 separately in the private change log with its file checksum and effective grant checks. Bind only a new restricted LOGIN to `nbd_divv2_runtime` on this database. No elevated, owner, role creation, schema creation or inherited business writes. Confirm reads of required facts and no writes to business settings, users, products, orders or roles. Preserve the owning API's existing `DATABASE_URL` and verify its existing analytics rights separately. The staging-only in-memory path does not change production aggregation. Do not grant general settings access.
- Keep website disabled in the database, inference/outbound/marketing/lifecycle killed and active proposals zero. Render uses reviewed backend commit `9388931e9d6a2cf5f6970259f0555b12a7cbbd1f`, existing service, `npm ci`, `npm start`, health `/health`, production environment and existing Firebase/Resend authentication settings. Set both `NBD5_ENABLED` and `NBD5_OPERATOR_ENABLED` false, `WHATSAPP_SENDS_ENABLED=false`. Set `NBD5_STOREFRONT_ORIGIN=https://nailsbydivya.store`, `NBD5_BACKEND_ORIGIN=https://nails-ai-backend.onrender.com`. Store the dedicated `NBD5_DATABASE_URL`, unique `NBD5_IDENTITY_KEY`, `NBD5_OPERATOR_KEY`, `NBD5_CSRF_KEY`, `NBD5_PROXY_KEY` and base64 `NBD5_DATA_KEY` privately. Use independent 32-byte randomness for each. Never copy staging values. The proxy key alone is shared with Pages via secret settings. Remove migration secrets from the process after use.
- Verify stable site and business APIs while disabled. Enable Render website and operator mounts behind the proxy, still paused in SQL. Review [Pages settings](pages.production.json), including `fetch_redirect_error`, before uploading only `out/production` from `71360115f50d205d5f4de345cc7af72f685bf9c8` to the existing Pages project under label `main`. No Git merge required for a direct upload. Preserve bindings and routing. Verify host denial, proof, same-origin, no-store, noindex for private pages and 36 public canonicals. The replacement launcher is present even when the edge flag is off. Minimize that transition and restore stable Pages on delay.
- Enable the Pages flag with the approved artifact. Require owner sign-in through existing production authentication, guest denial and a live emergency operator before opening support. In the pinned live database enable only `nbd_ai.website_release_controls.website_enabled` for `id=true`, increment version and require all kills intact. Require exactly one updated row. Test readiness, consent, single conversation, verified product link, review without sending, cart, booking dialog, sitemap and robots. Do not submit a production order or contact a customer. Compare health, response latency, errors, DB activity and usage during the window and after natural idle. No keepalive.
- Run [retention.sql](retention.sql) in report-only mode. Approve periods for message content, audit, encrypted backups and decryption keys before scheduling cleanup. Preserve consent and deduplication tombstones. No cleanup job is bundled.

## Emergency and rollback

On a privacy, pricing, authentication, delivery, quota or reliability regression, pause in the operator UI or execute this only on the independently matched target.

```sql
UPDATE nbd_ai.website_release_controls SET website_enabled=false, version=version+1
WHERE id=true AND website_enabled RETURNING website_enabled,version;
```

Verify 503 on readiness, legacy API health and no sends. Restore the stable Pages deployment and its saved settings first. Turn off both Render flags, restore the pinned prior Render deployment and protected pre-change configuration, and verify both IDs and public/private smoke tests. Preserve disabled provider settings. Restore the prior trigger policy only after verifying its branch. Keep additive schemas, audit and post-cutover orders intact. Do not restore a stale dump over incoming transactions. A full database recovery requires separate authorization and reconciliation.

For **staging RC2 → RC1** use Pages `693b093a-8d85-4cd7-b502-88f4c7b71807` and Render `dep-dce85i5bedkc73ejdchg` on the same acceptance DB. Keep the RC1 bindings, compatibility flag and both auto-deploy policies off. Do not load the older 21-setting archive into RC1. If removing the owner grant as part of rollback, require a fresh approved owner session, run the private provisioner with action `remove` and corresponding removal authorization, then check the matching audit entry and 403 on the same session. The provisioner matches the exact assignment timestamp. The spent grant cannot be reused. No destructive schema rollback.
