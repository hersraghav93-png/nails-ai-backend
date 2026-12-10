# Isolated actual-storefront integration

This serves the existing release storefront read-only, with response-copy
integration changes. It is not a new standalone demo page or a production
deployment. No frontend source, DNS, SEO release artifact, customer database,
production backend, business phone or provider credential is changed.

```js
const {createStorefrontRouter} = require('./storefront/router.cjs');
// Mount authenticated customer API and operator routes FIRST.
app.use(createStorefrontRouter({
  frontendRoot: 'D:/Nails By Divya/nailsbydivya/nailsbydivya-catalogue-release',
  fixtureOrigin: 'http://127.0.0.1:8871'
}));
// Bind this app only to the separately approved loopback storefront port 8870.
```

The router selects the existing generated `catalogue/out/release-candidate`
artifact by default so canonical product pages, images, local fonts and existing
checkout UI remain genuine. Missing original `/assets/*` images can be read from
the owning frontend source when the generated release contains only optimized
derivatives. Every path is checked by resolved realpath. Dotfiles, admin files,
build internals and writes are denied.

HTML responses retain existing SEO metadata and add local `X-Robots-Tag:
noindex,nofollow`. The old floating Divv/modal and initializer are suppressed only
in response copies. Existing main/mobile/menu/product consultation triggers open
the new widget. Existing customer authentication/cart/checkout scripts remain;
their browser API base is changed in response copies to same-origin `/fixture`.
The proxy fixes its upstream to a loopback fixture, carries only commerce/auth
headers, and never forwards customer chat cookies or upstream Set-Cookie.
Administrative/model routes and redirects are denied. Production review-guard
behavior is replaced only in the served copy by an explicit loopback boundary:
remote fetch/beacons, external resources and external navigation are blocked.
The fixture itself must keep real notification providers disabled.

`loader.js` is the only new widget payload on page view. It loads widget JS/CSS
after consultation intent, creates no session automatically, and makes no model
request. Consent is unchecked by default. The customer widget has no operator
key, credential field, identity selector, auth bypass or browser token store.
It uses same-origin HttpOnly customer sessions, in-memory CSRF and the existing
customer token only when provided by the established authentication layer.
Existing `nails:auth-changed` clears visible context and ends the old chat.

Customer API contract:

- `POST /commerce/session {consent:true}` → `{csrfToken,...}` and HttpOnly cookie.
- `POST /commerce/message {text,requestId}` with X-CSRF-Token →
  `{draft:{body,disclosure,claims,products?},sendAllowed:false,paused?}`.
- `POST /commerce/handover {}` pauses automated assistance.
- `POST /commerce/logout {}` ends the current session.

Product cards require server-verified `{sku,name,imageUrl,url,unitPrice,
currency:'INR',available}`. Text is rendered with textContent, card URLs are
restricted to canonical product paths, and images to owning local asset paths.
No price, shipping amount, offer or booking availability is generated in this
frontend. Backend-authoritative commercial validation remains in the reply core
and checkout. Failures retain the logical request ID for explicit safe retries.
Human/STOP states disable the composer. Keyboard focus trapping, Escape close,
focus restoration, 44px controls and reduced-motion styles are included.

## Verification

`node scripts/withDisposableCheckoutDb.js D:/PostgreSQL/18/bin testAiCommerceStorefront4`
passed eleven suites covering actual release page/media serving, unchanged source
hashes, canonical metadata, old/new widget isolation, proxy boundaries, cart
headers, traversal/admin denial, Host/Origin, safe rendering and payload budgets.

After the actual Phase 4 app and temporary backend are running, use:

`node integrations/ai-commerce/phase4/storefront/browser-acceptance.cjs`

This reuses existing Playwright/Chrome, uses real loopback APIs and never mocks
browser requests. It creates synthetic guest conversations only in the
disposable fixture, tests cookie/CSRF consent, a real grounded product reply/card
and image, handover, keyboard close, logout and real product-page navigation at
375px/1440px. It records screenshots and local performance samples under
`evidence/`. Operator screenshots were captured using the explicit disposable
operator session; no secret was read. Provider delivery is a separate deferred
acceptance gate.

## Rollback

Stop only the isolated 8870 storefront/8871 disposable fixture processes and
remove this router mount. No production rollback or frontend restoration is
needed because no production/source file was written. Preserve the running
WhatsApp 8848 backend, 8850 guard and approved tunnel. Retain temporary evidence
or fixture backup as appropriate; do not delete production/customer tables.
