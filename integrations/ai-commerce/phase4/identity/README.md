# Customer session adapter

`sessions.cjs` delegates token verification to the owning backend's `src/services/firebaseService.verifyIdToken` by default. That verifier uses Firebase Admin's revoked-token check. The default customer resolver only reads an existing `users.firebase_uid` binding; it never creates/links a user, claims guest orders, verifies an email address or consumes a magic link.

The existing `emailAuthService.verifyMagicLink` issues a Firebase custom token after single-use link verification and binds its UID. The website exchanges that custom token for a Firebase ID token. This adapter accepts that resulting ID token, preserving the email login path alongside verified phone login. Raw email-link/custom/cart-session tokens are not alternative customer credentials.

## Service contract

```js
const sessions = new CustomerSessions({
  pool, identityKey,
  // optional trusted injections for fixture tests:
  verifyFirebase, resolveCustomer, now,
  secureCookies: false // only for the explicitly local HTTP preview
});
```

`secureCookies` defaults true. Apply the additive `identity/schema.sql` after the owning backend `users` tables and `nbd_ai` schema. No shared authentication middleware is changed. An injected resolver is a trusted backend callback and must not read a browser-supplied user ID.

- `session({authorization,cookie}, {consent:{support,tracking,marketing,followup}})` exchanges an existing verified bearer ID token, resumes a cookie session, or creates a separate guest session if neither credential exists. Raw `Bearer ...` or Cookie-header strings are also accepted. Extra identity/body parameters are rejected. A verified sign-in rotates the cookie and revokes the old cookie, including account switches; consent does not transfer to the new account.
- `validate(cookie)` verifies the opaque session against hashed database storage, expiry/revocation and the current active non-admin customer row/UID binding. Its backend-only result contains `sessionId`, `customerId`, `subjectId`, `verified`, `role`, `version`, `consent`, `publicSession` and `csrfToken`. **Return only `publicSession` and `csrfToken` to the browser**, never this full internal identity context.
- `consent(cookie, patch)` updates explicit optional consent and increments the session version. Call `LifecycleBackend.syncWebsiteConsent(cookie)` immediately afterwards for customers so the existing website consent/version/erasure mechanism receives the change. Revocations bypass grant rate limits; grants have a separate durable cap.
- `scope(cookie,'chat'|'events'|'lifecycle')` checks current consent and consumes a durable, separate per-customer/guest minute quota. Chat requires support consent; events require a verified customer and tracking consent; lifecycle additionally requires marketing consent. Guest sessions cannot acquire lifecycle identity or tracking/marketing/follow-up grants.
- `revoke(cookie)` revokes the one local cookie and returns a clearing Set-Cookie value. It does not sign the user out of unrelated Firebase or personal accounts.
- `csrfToken(cookie)` returns a domain-separated HMAC proof; `verifyCsrf(cookie,proof)` checks it. **The HTTP owner must enforce same-origin requests and this proof on cookie-authenticated mutations.** It is not an auth token. The service module has no HTTP router and cannot enforce Origin itself.

`session`, `consent` and `revoke` results contain `setCookie` and `publicSession`; successful active sessions additionally return `csrfToken`. Forward `setCookie` as an HTTP header rather than JSON. Cookie attributes are `HttpOnly`, `SameSite=Strict`, `Path=/`, no Domain, and Secure by default. A random 256-bit token is stored only as HMAC digest; Firebase bearer tokens are not persisted. Local lifetime is at most 30 minutes and never exceeds the exchanged ID token's expiry. Session creation and individual scopes are rate limited.

Subject IDs use the existing `security.identity(config,'website_subject',customerId)` mapping. A customer context can safely bootstrap `website.session({verified:true,role:'customer',id:customerId})` **inside the backend only**. Guest IDs do not map to `website_subjects` or any customer entity. Admin roles and disabled accounts are rechecked against actual backend rows on every validation.

Firebase revocation is checked at bearer-token exchange. Subsequent opaque cookie checks use the local database and bounded expiry; the adapter does not retain a bearer token or make repeated external Firebase calls. Disabled/local-role changes and local logout take effect immediately. This is not evidence of real Firebase acceptance: tests use a trusted injected verifier or the existing strict test-only Firebase verifier hook.

Run `node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceIdentity4`. Eleven groups passed against disposable local PostgreSQL; no external auth, real credentials, mail or provider requests occurred. The HTTP API/CSRF integration is tested by the owning Phase 4 application suite separately.

Rollback: remove optional adapter/routes and expire the local cookie; retain or drop only the dedicated test-session tables. No production auth or customer data migration is part of this module.
