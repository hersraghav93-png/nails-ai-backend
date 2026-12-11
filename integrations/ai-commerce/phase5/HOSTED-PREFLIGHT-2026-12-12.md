# RC1 hosted staging preflight — 12 December 2026

Owner approved the documented staging-only changes. Approval remains valid; it is not being requested again. Deployment has not started because the owner explicitly required actual quota verification before creating/resuming compute and protection of production's shared allowance.

## Confirmed read-only state

- Candidate source: `990393889e0f0e7848f36401ed7c5ebc09a82786`, feature branch clean at start. Existing artifact files were hashed against their manifests; no local architecture/test audit was repeated.
- Staging Render: `srv-dbq9l567bikc73dclqdg`, Free/Singapore, branch `feature/phase-4a-staging-integration`, automatic deployment on commit, start `npm run start`, build `npm install`. Live deployment `dep-dc8npp97lnhs73evihh0`, source `9f87ee45262149c08702398d59195bb5d4a4f32e`.
- Production Render: live deployment `dep-dc8vjtuc6qcc73a6o190`, source `717e3fd395654e598b44260bf0908f1c661dabd1`.
- Staging Pages: canonical deployment `d8dcb191-d1c0-441d-adf7-474dd523a1b2`, source `585522225ddf3f96d77d4928ee4ca9d779737979`, branch label `feature/phase-4a-staging-integration`.
- Production Pages: canonical deployment `0630d2e9-a43a-4e47-ac79-028862c8a049`, recorded artifact revision `dcf3961b42c065fc985a6e88b97464fa2d8648fd`.
- Neon: organization Free (`free_v3`); approved staging project `bitter-dream-68885275`; endpoint `ep-muddy-frost-bi7mztlj` idle with configured 0.25 CU maximum. Both historical branches remain archived. December project readout: compute_time_seconds 4581, active_time_seconds 18140, data_transfer_bytes 2977862. Period 2026-12-01 through 2027-01-01. These are reported metrics, not an invented total-balance calculation. No compute was resumed.

## Genuine unresolved gates

1. **Render shared quota:** available connector tools expose service performance metrics, but not remaining monthly Free instance hours, build/pipeline allowance or account bandwidth allowance. Remaining allowance must be read from the owner's Render Billing/Monthly Included Usage dashboard before staging work can consume it. Do not substitute the general 750-hour plan limit or CPU metrics for actual remaining quota.
2. **Private staging rollback settings:** the connector returns environment key names only, never values. Current keys were inventoried (including DATABASE_URL, Firebase and Resend keys). A full private pre-change snapshot of values has not been captured. Do not claim the rollback snapshot is complete, overwrite DATABASE_URL, or blindly use a Blueprint as a workaround. A signed-in owner dashboard/private export is needed; no secrets should be sent in chat.
3. **Controlled authentication identities:** owner must confirm two controlled test mailbox addresses and the genuine administrator email/Firebase UID. Chat identity alone is not authentication; the owning Firebase verifier and approved provisioning must still verify the signed-in identity. No authentication emails have been sent.

All three can be resolved in one owner response/session. No Meta credentials are requested. The previously approved deployment scope does not need fresh approval.

## Changes performed

Read-only cloud discovery, candidate artifact hash checks and this sanitized evidence note only. No push, cloud configuration mutation, auto-deploy change, deployment, new database/role, migration, email, provider send, production alteration or billing action occurred. Existing Meta connector configuration/evidence were not changed or restarted.

## Resume point

After the actual Render allowance and private rollback snapshot are available, disable staging auto-deploy, prepare the approved empty acceptance/recovery databases without changing archived data, verify real backup/restore, apply 010/011, configure independent private secrets and deploy exactly RC1. Continue the already-approved hosted/auth acceptance checklist. Production remains NO-GO; no hosted RC1 result is claimed yet.
