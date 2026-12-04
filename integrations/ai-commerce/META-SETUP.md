# Owner setup for Meta test assets

This checklist prepares test assets. It does not authorize deployment, live customer messages, campaigns, paid billing or migration of the current business phone. Dashboard labels and requirements can depend on the app's use case and account eligibility; confirm the current requirements in the app before making changes.

## Shared prerequisites

1. Sign in as the owner of Nails by Divya's Meta Business Portfolio and register a developer account if necessary. Identify the existing Facebook Page, Instagram professional account and WhatsApp Business account without changing their assignments or phone registration.
2. Create a separate **NBD AI Commerce – Test** development app with the required business messaging use cases. Add only Raghav/Divya and deliberate test users as app administrators/developers/testers. Keep access restricted to app-role/test accounts. Do not switch the app to public/live access.
3. Record non-secret IDs privately: app ID, portfolio ID, WhatsApp business account ID and **test** phone-number ID, test Page ID, Instagram professional account ID and approved test-subject IDs. The ingress allowlist must bind channel + business account + customer subject, not a global list of phone numbers.
4. Store app secrets, independent random webhook verify tokens and provider access tokens in a private server environment. The verify token is an independently generated shared challenge secret, not the Meta access token. Do not paste secrets into this chat, source files, screenshots or Hermes prompts. The new local service does not need an outbound access token.
5. Before configuring a callback, prepare a separately approved public HTTPS **test** ingress forwarding the exact raw body/signature to the new route. The local service listens on loopback and is currently unreachable by Meta. No public tunnel, staging deployment or subscription has been created. Reuse existing infrastructure after approval; do not route test traffic into the production receipt endpoint.

## WhatsApp Business Cloud API

In the app's WhatsApp/API Setup use case, select a **Meta-provided test number** and add only deliberate test recipients. If the dashboard does not offer a test asset, resolve that account-specific setup before proceeding. Do not register, deregister, transfer or migrate the existing NBD business number, scan a WhatsApp Web QR code, add a paid provider, or attach billing as part of Phase 1.

Configure the approved test callback as `/meta/whatsapp`, use the test app's secret for raw-body signature verification, and subscribe to the WhatsApp business account `messages` field. Confirm the app is subscribed to the intended **test** account and that the payload's `metadata.phone_number_id` matches `NBD_AI_TEST_BINDINGS`. The `entry.id` is the business account ID; it is not the phone-number ID.

When later outbound testing is approved, use an appropriately scoped test access token and the supported official Graph API version. Relevant permissions include `whatsapp_business_messaging` and, where needed for account management, `whatsapp_business_management`; do not request unrelated administration scopes. Test the challenge, incoming user message, duplicate delivery, delivery status, STOP and human takeover before testing one outbound reply to an approved test recipient. The new service currently has no send implementation, so supplying a token cannot activate it. Follow the current [official Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) and [system-user scope reference](https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens/).

## Instagram

Use a professional **test** account and choose one supported login route explicitly. For Instagram API with Instagram Login, Meta lists `instagram_business_basic` and `instagram_business_manage_messages`; it uses `graph.instagram.com` and does not require a Facebook Page. The Facebook Login/Page-linked integration uses a different permission/token model. Do not mix their tokens, account IDs, scopes or hosts. See the [Instagram platform changelog](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog).

Grant the test user's access, enable message access as required by the account settings, configure `/meta/instagram`, and subscribe to the message and relevant echo/handover events exposed for the chosen integration. Confirm the received object is `instagram`, `entry.id` is the approved business account, and the inbound `recipient.id` matches it. Start the conversation from the approved test customer's account. Check app-role acceptance and permission access if events do not arrive; do not broaden to live customers to diagnose a missing test event.

The parser handles text messages and conservative echo-triggered human takeover. Attachments escalate without downloading their URLs. It does not implement reactions, story context, group chats, comments, mentions, deletion/unsend, Page handover protocols or all provider event types. Add and verify any of these before relying on them operationally. [Meta's messaging guide](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api) describes customer initiation, permitted reply windows and human escalation. Phase 1 suppresses automated drafts for events older than 24 hours as a conservative rule; this is not a complete channel policy engine.

## Facebook Messenger

Use an owner-controlled **test Page**, a Page access token for an app-role tester with the relevant messaging task, and `pages_messaging`. Request `pages_manage_metadata`/other discovery scopes only when the selected subscription/login flow needs them. Configure `/meta/messenger`, select the Page object, subscribe the intended test Page to `messages` and the relevant echo/handover fields, and verify app-role testers can initiate the conversation. Standard development access does not establish public production permission. Follow [Messenger quick start](https://developers.facebook.com/docs/messenger-platform/getting-started/quick-start) and [Page webhook requirements](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/).

Match `entry.id` and the inbound `recipient.id` to the test Page allowlist. Business message echoes pause the conversation. The local operator can also record takeover explicitly. A later production implementation must honor Meta routing/handover state in addition to the local flag and recheck it immediately before sending.

## Website

No Meta setup is needed. The current website keeps its existing Divv and authenticated commerce flows. `/test/website` accepts operator-authenticated synthetic events only. Before a website pilot, implement a backend-verified Firebase/guest session exchange, bot/rate controls and server-derived conversation scope. Customer-supplied `userId`, phone, email or cart IDs must never establish identity.

## Gates before public use

Account-dependent requirements may include Business Verification, App Review/Advanced Access, privacy-policy and user-data-deletion URLs, appropriate token ownership/expiry and use-case permissions. Prepare those requirements for the selected routes, with a narrow NBD support/commerce purpose. Do not request broad advertising, content publishing or administrative permissions merely because marketing automation is a later objective.

Before any customer send, verify current channel policy, reply-window/template/category eligibility and actual costs, then enforce them in the dispatcher. Customer support permission does not authorize marketing. Marketing needs separate channel-specific opt-in evidence, suppression/unsubscribe controls, approved content/templates where required, a campaign audience preview and explicit campaign approval. [Messenger marketing requirements](https://developers.facebook.com/docs/messenger-platform/marketing-messages?locale=en_US) use their own opt-in mechanism; the ordinary support reply route is not a substitute.

The owner setup and sandbox acceptance are still outstanding. No app IDs or recipient IDs need to be posted publicly; provision the reviewed test configuration privately when the assets and hosting are ready.
