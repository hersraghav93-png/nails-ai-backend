# Local browser evidence

Checked the actual loopback preview HTML at `http://127.0.0.1:8860/divv2/`
with a dedicated Playwright browser session. No real credentials were read.
Authenticated API responses were intercepted in the browser and replaced with
synthetic fixture responses; the entered key was explicitly synthetic. These
screenshots demonstrate UI behavior, not real provider or persistent backend
acceptance. No real inbox, customer, provider or model request was made.

- `divv2-mobile.png`: initial connection state, 375 × 812 viewport.
- `divv2-mobile-conversation.png`: explicit consent and review-only fixture reply,
  375 × 812 viewport.
- `divv2-desktop-handover.png`: human handover state and disabled composer,
  1440 × 1000 viewport.

Verified consent feedback before submission, review-only disclosure, handover
feedback/disabled composer, Escape close and launcher focus restoration. Browser
console reported zero errors and warnings. Desktop document width equalled its
1440px viewport; mobile screenshots were visually inspected without horizontal
overflow. No external images, fonts or scripts are loaded.

The embedded Close/Escape trap discovered during review was corrected: an
embedded frame hides Close and cannot be blanked by Escape. The local preview
process must reload the updated module to pick up that correction.

Separately, `testAiCommerceDivv2` passed 16 disposable PostgreSQL suites, including
atomic worker ownership, encrypted transcripts, dedupe/concurrency, consent and
takeover races, sanitized timeout/error, signed channel envelopes and strict
WhatsApp account bindings, dual verified linking and HTTP isolation. Its core
and signatures were synthetic; it is not evidence of live Meta acceptance.
