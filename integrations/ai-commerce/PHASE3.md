# NBD AI Commerce — Phase 3 supervised test integration

Implemented 4–5 December 2026 IST on `feature/nbd-ai-commerce-phase1`, preserving the previously uncommitted Phase 1/2 foundation. No push or production deployment was performed. The storefront checkout/authentication, existing business number, production DNS records, Render services, Neon databases, mail routing and SEO configuration were not modified by Phase 3.

## Created resources

| Resource | Actual value |
| --- | --- |
| Verified existing Cloudflare account | `ed04101f3036b1f36eaec03face01b89` |
| Verified active free zone | `nailsbydivya.store`, `18ae09877ebe8bf744bce56f27d69605` |
| New locally managed tunnel | `nbd-ai-commerce-test`, `3b5b6113-4ce4-4cb1-9d3b-422f5f1ede74` |
| New DNS record | Proxied CNAME `commerce-test.nailsbydivya.store` → `3b5b6113-4ce4-4cb1-9d3b-422f5f1ede74.cfargotunnel.com`, TTL automatic |
| New DNS record ID | `c4df3d7fca51145f20cd6d5a11ca5bfa` |
| Official connector | `cloudflared` 2026.12.0, Windows amd64 |
| Verified official GitHub asset SHA-256 | `d0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba` |
| Persistent local cluster/database | `127.0.0.1:55483/nbd_ai_test_phase3`, distinct from existing PostgreSQL service on 5432 |
| Private backend / guard | `127.0.0.1:8848` / `127.0.0.1:8850` |
| Connector metrics | Loopback only `127.0.0.1:8851` |
| Only public callback | `https://commerce-test.nailsbydivya.store/meta/whatsapp` |

Both resource names were unoccupied before creation. Authorized native Cloudflare access worked; the separate app connection requested reauthentication and was not used to bypass its scopes. Only one tunnel and one DNS record were created. No subscription, paid resource, firewall/router rule, Windows service, scheduled task or startup entry was created. The additional recurring infrastructure target remains ₹0. Desktop availability is required; this is not a production uptime arrangement.

Private state lives under `%LOCALAPPDATA%\NBD-AI-Commerce\phase3`, outside source control. The directory allows only the current Windows user and SYSTEM. Meta/application/data/operator keys use Windows CurrentUser DPAPI. Connector credentials inherit the private directory ACL; cloudflared needs its dedicated credential file. Its transfer used RSA-OAEP encryption with a local temporary private key, removed after decryption. No connector secret was printed. The restricted Hermes AppContainer was independently denied access to both the Phase 3 DPAPI store and the real connector credential path. Personal Hermes credentials, conversations and sessions were not passed to this workload.

## Running the supervised session

From the backend repository root:

```powershell
& integrations/ai-commerce/phase3/session.ps1 -Action Start
& integrations/ai-commerce/phase3/session.ps1 -Action Status
node integrations/ai-commerce/phase3/status.cjs --draft-latest
```

`Start` verifies test-port ownership, starts only the dedicated cluster, writes private tunnel configuration, verifies the connector hash and launches hidden manual test processes. It installs no unattended service. `StopTunnel` closes public ingress while leaving local review available; `Stop` also stops this backend and dedicated cluster while retaining data. Do not stop or alter the existing 5432 service. Connector logging is fatal-only to prevent webhook query tokens appearing in origin-error logs. Guard observations contain only bounded status/code/time entries, never URLs, bodies, signatures or identities.

On 8 December, `Start` was tightened to wait for backend/guard readiness and a connected connector; `Status` now reports those readiness flags and the live HA connection count. Repeating `Start` on an already healthy session preserves its backend process. The local `accept-inbound.cjs` helper produces sanitized binding/draft/durable-storage evidence and checks a same-ID internal duplicate replay. It refuses when no non-synthetic admitted event exists and cannot send or authorize a reply. See [resume evidence](RESUME-2026-12-08.md).

The public guard defaults to WhatsApp only, with email disabled. It forwards only to fixed loopback 8848, drops cookies/authorization/forwarded headers, checks the exact Host and raw-body HMAC, caps bodies at 256 KiB and responses at 64 KiB, and sets no-store. Every operator/tool/account/admin/other-channel route is denied. The backend additionally binds the WhatsApp Business/Messaging account ID, phone ID and approved recipient. Storage failure returns retryable 503; no early acknowledgement occurs.

The local server starts only with inference, outbound and marketing kill switches engaged. A bounded review-only consumer prepares deterministic drafts from durable text events, retries failures at most three times and then marks a dead letter. It calls no model, approves nothing and sends nothing. Unmatched delivery receipts are encrypted and deduplicated before acknowledgement, retained for up to seven days and reconciled by the supervised worker. A receipt arriving before its send receipt cannot disappear merely because no matching outbox existed yet.

## Operator and single-reply workflow

Open `http://127.0.0.1:8848/operator/`. Obtain the local operator key through the private clipboard action:

```powershell
pwsh -NoProfile -STA -File integrations/ai-commerce/phase3/private-store.ps1 -Action CopyOperator
```

Paste only into that local password field and clear the clipboard. The UI supports enquiry/draft review, explicit support-consent evidence, pause/resume, kill switch and sanitized audit/delivery inspection. Consent is not inferred from marketing permission, account ownership or a generic greeting. Draft approval stages an outbox row; it does not send. Newer enquiries invalidate older reviews even when Meta timestamps fall in the same second.

The official WhatsApp v25.0 transport is prepared, fixed to the approved test phone/account/recipient, and **not wired into the listener**. There is no public or local HTTP send/activation endpoint. The trusted one-shot utility is a separate explicit mechanism:

```powershell
# Only after real inbound acceptance, explicit current support consent,
# fresh token verification, current zero-cost eligibility and exact draft review:
node integrations/ai-commerce/phase3/reply.cjs prepare <staged-outbox-uuid>
# Local GUI shows exact text/hash/recipient and two unchecked consent/cost confirmations.
# It signs only after the owner approves; approval expires after two minutes.
node integrations/ai-commerce/phase3/reply.cjs send-once <same-staged-outbox-uuid>
```

Neither command was activated against a real staged reply. Owner signing keys and proofs remain DPAPI-protected outside the runtime. `send-once` requires the exact fresh signature, verifies the fresh app/asset-bound token, temporarily enables only the local outbound control for this one reservation, and restores the kill switch in `finally`. Inference and marketing remain killed. Consent/takeover/window/route/facts/review freshness are checked again before network IO. A durable consumed nonce and one-attempt outbox prevent duplicates. An unknown result is never automatically retried. A crash after activation cannot make the HTTP listener send: it has no transport or approval key, and startup refuses cleared kill switches. If local storage prevents restoration, the utility reports `LOCAL_OUTBOUND_KILL_RESTORE_REQUIRED`. After local database recovery, run `node integrations/ai-commerce/phase3/reply.cjs kill` before restarting; it only engages all three local controls and never sends or infers.

Current [official Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/) does **not** justify treating every open 24-hour window as free. The monthly service-message free tier and exact test-account eligibility must be confirmed before a concrete send. No billing method is added by these utilities. Initial dispatcher acceptance remains one owner-approved free-form test reply; campaigns, templates, arbitrary recipients and production messaging are excluded.

## Promotions, shipping and GPT

[PROMOTIONS-PHASE3.md](PROMOTIONS-PHASE3.md) documents the inactive transactional promotional engine, test evidence and business terms required only before activation. The existing production checkout remains authoritative and does not yet accept the new coupon engine. Current hosted HTML/public catalogue were read directly: 20 products publish ₹599; no 10%/15%/B2G1 claim appeared in the rendered HTML body. Local and hosted HTML hashes differ, so an identical production build is not claimed. The live shipping text explicitly says delivery is confirmed separately before payment. Existing checkout stores zero as a placeholder and its numeric total is the items total; no fee was added or removed.

[GPT-AUTH-PHASE3.md](GPT-AUTH-PHASE3.md) replaces the older blanket entitlement conclusion. Separate official SIWC registration exists for eligible clients, but customer-facing NBD eligibility, use of a shared Codex allowance, and provider hard-budget compatibility remain unresolved. Real inference stays disabled; no personal OAuth record was reused, no client registered and no credit/billing purchase occurred. Offline authorization contract tests are not OAuth acceptance.

## Current acceptance boundary

See [PHASE3-TEST-EVIDENCE.md](PHASE3-TEST-EVIDENCE.md), [8 December resume evidence](RESUME-2026-12-08.md) and [PHASE3-META-ACCEPTANCE.md](PHASE3-META-ACCEPTANCE.md). Real TLS/ingress/database acceptance passed. Public signed probes were synthetic and created no customer events. On 8 December the owner saved the callback and messages subscription, and a real verification challenge returned 200. The subsequent reported dashboard Incoming Message test correlates with backend 403 responses after the POST signature gate; synthetic account metadata was not admitted. A physical recipient message remains unverified. The owner observed an unpublished-app restriction to dashboard test notifications; keep the app unpublished and distinguish those fixtures from customer-initiated messages. No real dispatcher acceptance is claimed.

## Rollback

1. Run `session.ps1 -Action Stop` to stop only these test processes, retaining test data and private credentials.
2. Remove only DNS record `c4df3d7fca51145f20cd6d5a11ca5bfa` from zone `18ae09877ebe8bf744bce56f27d69605`.
3. Delete only tunnel `3b5b6113-4ce4-4cb1-9d3b-422f5f1ede74` after connectors are stopped. No other DNS record or Cloudflare resource is part of this rollback.
4. Disable only this test app's webhook subscription and revoke only its test grants if configured. Do not delete the app/business/phone or alter production subscriptions.
5. Retain sanitized evidence. Any later deletion of the private test directory requires checking its resolved path first; no database or credential deletion is necessary for rollback. No production migration was registered or applied.
