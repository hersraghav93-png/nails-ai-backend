"use strict";
require("./withDisposableCheckoutDb").verifyFixture();
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), crypto = require("node:crypto");
const { once } = require("node:events");
const { getPool, query, closePool } = require("../src/db/pool");
const backendApp = require("../index");
const { validate, fault } = require("../integrations/ai-commerce/config.cjs");
const { createPhase2App } = require("../integrations/ai-commerce/phase2-app.cjs");
const { createIngress } = require("../integrations/ai-commerce/ingress.cjs");
const { event } = require("../integrations/ai-commerce/meta.cjs");
const { identity, mintCapability, unseal } = require("../integrations/ai-commerce/security.cjs");
const { Budget, liveProvider, cost } = require("../integrations/ai-commerce/budget.cjs");
const { infer } = require("../integrations/ai-commerce/inference.cjs");
const { ground, validateGrounded, validateAction } = require("../integrations/ai-commerce/actions.cjs");
const { realTransport } = require("../integrations/ai-commerce/outbound.cjs");
const { runSandbox } = require("../integrations/ai-commerce/runtime/supervisor.cjs");
const { extractHtmlKnowledge } = require("../src/builder/extractor");
const { load } = require("cheerio");
const { BackendState } = require("../integrations/ai-commerce/backend-state.cjs");

const dir = path.resolve(__dirname, "../integrations/ai-commerce"), model = "gpt-6.1-sol";
let backendServer, server, guard, origin, backendOrigin, integration, config, checks = 0;
const key = () => crypto.randomBytes(32).toString("hex");
const headers = () => ({ Authorization: "Bearer " + config.opsKey });
const policy = () => ({ dailyMicroUsd: 500000, maxRunMicroUsd: 200000, maxCallsPerDay: 10, maxInputBytes: 100000,
  prices: { [model]: { inputMicroPerMillion: 1000000, outputMicroPerMillion: 2000000 } } }); // Synthetic test prices, not provider pricing.
const reqModel = () => ({ model, messages: [{ role: "user", content: "Synthetic planning input" }], max_tokens: 128, stream: false });
const reply = (request, action) => ({ id: "sim_completion", object: "chat.completion", created: 1, model: request.model,
  choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(action) }, finish_reason: "stop" }],
  usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130 } });
async function http(route, { method = "POST", body, raw, h = {}, expected = 200, base = origin } = {}) {
  const data = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const r = h.Host ? await new Promise((resolve, reject) => {
    assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
    const request = require("node:http").request(base + route, { method, headers: { "Content-Type": "application/json", ...h } }, response => {
      const parts = []; response.on("data", c => parts.push(c)); response.on("end", () => resolve(new Response(Buffer.concat(parts), { status: response.statusCode, headers: response.headers })));
    }); request.on("error", reject); request.end(data);
  }) : await fetch(base + route, { method, headers: { "Content-Type": "application/json", ...h }, body: data });
  const text = await r.text(); assert.equal(r.status, expected, route + ": " + text);
  return { r, body: r.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : text };
}
async function reset() {
  const tables = (await query("SELECT tablename FROM pg_tables WHERE schemaname='nbd_ai'")).rows;
  await query("TRUNCATE " + tables.map(t => 'nbd_ai."' + t.tablename.replaceAll('"', '""') + '"').join(",") + " RESTART IDENTITY CASCADE");
  await query("INSERT INTO nbd_ai.controls(id) VALUES(true)");
}
async function check(name, fn) { await reset(); await fn(); checks++; console.log("PASS " + name); }
async function ready(subject = "2001", channel = "whatsapp") {
  const e = event(config, channel, "1001", subject, crypto.randomUUID(), "price WORK-002", Date.now());
  await integration.store.ingest([e]); await integration.outbound.bindRoute(e);
  await integration.store.control(e.conversationId, "support_grant", "Synthetic explicit AI support consent");
  const job = await integration.store.claim(); assert.equal(job.id, e.id);
  const token = mintCapability(config, { conversationId: e.conversationId, version: job.conversationVersion, eventId: e.id, leaseId: job.lease_id });
  return { e, job, token };
}
async function support(subject = "2001", channel = "whatsapp") {
  const context = await ready(subject, channel);
  const response = await ground({ type: "product", sku: "WORK-002", quantity: 1 }, integration.broker, context.token);
  const outbox = await integration.outbound.stageSupport(context.job, response);
  return { ...context, response, outbox };
}
const refresh = context => () => ground(context.response.action, integration.broker, context.token);
async function enableSimulation(id) {
  await query("UPDATE nbd_ai.controls SET outbound_killed=false WHERE id=true");
  await query("UPDATE nbd_ai.outbox SET approved=true WHERE id=$1", [id]);
}
async function website(purposes = ["tracking", "marketing", "followup"]) {
  let session = await integration.website.session({ verified: true, id: "customer-fixture", role: "customer" });
  for (const purpose of purposes) session.token = (await integration.website.consent(session.token, purpose, true, "Synthetic unchecked optional box after disclosure")).token;
  return session;
}
async function emailContact() {
  const s = await website(); const c = await integration.marketing.requestOptIn(s.subjectId, "phase2@example.invalid", "Synthetic explicit email opt-in request");
  await integration.marketing.confirm(c.confirmationToken); return { s, c };
}
function svix(payload, mid = crypto.randomUUID(), timestamp = Math.floor(Date.now() / 1000)) {
  const raw = JSON.stringify(payload), stamp = String(timestamp);
  const signature = crypto.createHmac("sha256", Buffer.from(integration.marketing.settings.webhookSecret.slice(6), "base64")).update(`${mid}.${stamp}.${raw}`).digest("base64");
  return { raw, h: { "svix-id": mid, "svix-timestamp": stamp, "svix-signature": "v1," + signature } };
}
async function main() {
  for (const sql of ["schema.sql", "phase2.sql"]) await query(fs.readFileSync(path.join(dir, sql), "utf8"));
  backendServer = backendApp.listen(0, "127.0.0.1"); await once(backendServer, "listening"); backendOrigin = "http://127.0.0.1:" + backendServer.address().port;
  config = validate({ mode: "dry-run", identityKey: key(), toolKey: key(), opsKey: key(), dataKey: crypto.randomBytes(32), backendOrigin,
    testBindings: ["whatsapp", "instagram", "messenger", "website"].flatMap(channel => Array.from({ length: 20 }, (_, i) => ({ channel, accountId: "1001", subjectId: String(2001 + i) }))),
    meta: Object.fromEntries(["whatsapp", "instagram", "messenger"].map(c => [c, { appSecret: key(), verifyToken: key() }])) });
  integration = createPhase2App({ pool: getPool(), config, fetcher: (url, opts) => { assert.equal(new URL(url).origin, backendOrigin); return fetch(url, opts); },
    websiteOrigins: ["http://localhost:8080"], verifyCustomerToken: async token => {
      if (token !== "fixture-customer") throw fault("VERIFIED_CUSTOMER_REQUIRED", 401);
      return { verified: true, role: "customer", id: "customer-fixture", email: "phase2@example.invalid", emailVerified: true };
    }, verifyWebsiteEntity: async (subject, entity) => entity.startsWith("owned-"), marketing: {
      origin: "https://commerce-test.nailsbydivya.store", from: "Nails by Divya <updates@auth.nailsbydivya.store>",
      mailingAddress: "Synthetic test address; not approved business sender details", approvedTestEmails: ["phase2@example.invalid"],
      webhookSecret: "whsec_" + crypto.randomBytes(32).toString("base64") } });
  server = integration.app.listen(0, "127.0.0.1"); await once(server, "listening"); origin = "http://127.0.0.1:" + server.address().port;
  const originalPrices = (await query("SELECT sku,base_price FROM products ORDER BY sku")).rows;

  await check("OS-enforced AppContainer isolation: host files, active loopback, child processes and inherited credentials denied", async () => {
    const sentinel = path.join(os.tmpdir(), "nbd-private-probe-" + crypto.randomUUID()); fs.writeFileSync(sentinel, "synthetic private data");
    try {
      const privatePhase3 = path.join(os.homedir(), "AppData/Local/NBD-AI-Commerce/phase3");
      const result = await runSandbox({ mode: "probe" }, { deniedPaths: [sentinel, path.resolve("package.json"), path.join(os.homedir(), "AppData/Local/hermes/config.yaml"),
        path.join(privatePhase3, "secrets.dpapi.json"), path.join(privatePhase3, "tunnel/credentials.json")] });
      assert.deepEqual(result.isolation.filesystemDenied, [true, true, true, true, true]); assert.equal(result.isolation.networkDenied, true);
      assert.equal(result.isolation.childProcessDenied, true); assert.equal(result.requests, 0); assert.equal(result.isolation.credentialVariablesPresent, false);
    } finally { fs.unlinkSync(sentinel); }
  });
  await check("zero-budget/default authentication cannot call a live model or outbound provider", async () => {
    const { token } = await ready(); const b = new Budget(integration.store, config);
    await assert.rejects(() => b.reserve(token, reqModel()), { code: "UNPRICED_MODEL" });
    assert.throws(() => liveProvider(), { code: "LIVE_INFERENCE_NOT_APPROVED" }); assert.throws(() => realTransport(), { code: "LIVE_OUTBOUND_DISABLED" });
    await http("/ops/p2/inference", { h: headers(), expected: 403 });
    assert.equal((await http("/ops/p2/status", { method: "GET", h: headers() })).body.paidInference, "disabled");
  });
  await check("atomic budget reservation deduplicates concurrent requests and retains unknown charges", async () => {
    const { token } = await ready(); await query("UPDATE nbd_ai.controls SET inference_killed=false"); const b = new Budget(integration.store, config, policy());
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => b.reserve(token, reqModel())));
    const successes = results.filter(r => r.status === "fulfilled"); assert.equal(successes.length, 1);
    const reserved = successes[0].value, before = (await query("SELECT held_micro_usd FROM nbd_ai.budget_days")).rows[0].held_micro_usd;
    await b.unknown(reserved); assert.equal((await query("SELECT status FROM nbd_ai.budget_reservations")).rows[0].status, "unknown");
    assert.equal((await query("SELECT held_micro_usd FROM nbd_ai.budget_days")).rows[0].held_micro_usd, before);
    await assert.rejects(() => b.reserve(token, { ...reqModel(), messages: [{ role: "user", content: "changed retry" }] }), { code: "INFERENCE_ALREADY_RESERVED" });
  });
  await check("budget settlement, daily caps, model allowlist and malformed usage fail closed", async () => {
    const a = await ready(); await query("UPDATE nbd_ai.controls SET inference_killed=false");
    const b = new Budget(integration.store, config, { ...policy(), maxCallsPerDay: 1 }); const r = await b.reserve(a.token, reqModel());
    assert.equal((await b.settle(r, { prompt_tokens: 100, completion_tokens: 10 })).actual, cost(100, 10, r.price));
    const other = await ready("2002"); await assert.rejects(() => b.reserve(other.token, reqModel()), { code: "DAILY_INFERENCE_BUDGET_EXHAUSTED" });
    await assert.rejects(() => b.reserve(other.token, { ...reqModel(), model: "unpriced" }), { code: "UNPRICED_MODEL" });
    await assert.rejects(() => b.reserve(other.token, { ...reqModel(), tools: [{ type: "web_search" }] }), { code: "INFERENCE_LIMIT_EXCEEDED" });
    await query("UPDATE nbd_ai.budget_days SET calls=0"); const reservation = await b.reserve(other.token, reqModel());
    assert.equal((await b.settle(reservation, { prompt_tokens: -1, completion_tokens: 999 })).status, "unknown");
    assert.equal((await query("SELECT inference_killed FROM nbd_ai.controls")).rows[0].inference_killed, true);
  });
  await check("real isolated Hermes AIAgent plus simulated GPT produces a budgeted typed action and grounded response", async () => {
    const { token } = await ready(); await query("UPDATE nbd_ai.controls SET inference_killed=false"); let calls = 0;
    const result = await infer({ token, message: "price WORK-002", model, budget: new Budget(integration.store, config, policy()), broker: integration.broker,
      deniedPaths: [path.resolve("package.json")], provider: { simulated: true, complete: async request => { calls++; return reply(request, { type: "product", sku: "WORK-002", quantity: 1 }); } } });
    assert.equal(calls, 1); assert.deepEqual(result.runtime.inventory.tools, []); assert.equal(result.runtime.isolation.networkDenied, true);
    assert.equal(result.response.claims.find(c => c.kind === "unit_price").value, 599); assert.equal(result.response.sendAllowed, false);
    assert.equal((await query("SELECT status FROM nbd_ai.budget_reservations")).rows[0].status, "settled");
  });
  await check("typed actions and deterministic renderer reject invented prices, offers, links and stale commercial facts", async () => {
    const { token } = await ready(); const action = { type: "product", sku: "WORK-002", quantity: 2 };
    assert.throws(() => validateAction({ ...action, price: 1 }), { code: "MODEL_ACTION_REJECTED" });
    assert.throws(() => validateAction({ type: "send_email", sku: "", quantity: 1 }), { code: "MODEL_ACTION_REJECTED" });
    const response = await ground(action, integration.broker, token);
    assert.match(response.body, /₹1198\.00/); assert.ok(!response.body.includes("free delivery"));
    await assert.rejects(() => validateGrounded({ ...response, body: response.body + " Use SAVE10 for 10% off." }, integration.broker, token), { code: "COMMERCIAL_CLAIMS_CHANGED" });
    await query("UPDATE products SET is_available=false WHERE sku='WORK-002'");
    try { await assert.rejects(() => validateGrounded(response, integration.broker, token), { code: "COMMERCIAL_CLAIMS_CHANGED" }); }
    finally { await query("UPDATE products SET is_available=true WHERE sku='WORK-002'"); }
    const services = await ground({ type: "services", sku: "", quantity: 1 }, integration.broker, token); assert.match(services.body, /custom quote/);
  });
  await check("support outbox binds the verified recipient, deduplicates and enforces kill/approval/window rules", async () => {
    const context = await support(); const { id } = context.outbox;
    assert.equal((await integration.outbound.stageSupport(context.job, context.response)).id, id);
    assert.equal((await integration.outbound.preview(id)).policy, "GLOBAL_KILL_SWITCH");
    await query("UPDATE nbd_ai.controls SET outbound_killed=false"); assert.equal((await integration.outbound.preview(id)).policy, "HUMAN_APPROVAL_REQUIRED");
    await query("UPDATE nbd_ai.outbox SET approved=true WHERE id=$1", [id]);
    assert.equal((await integration.outbound.preview(id)).policy, "ELIGIBLE_FOR_TEST_SIMULATION");
    await query("UPDATE nbd_ai.conversations SET last_customer_at=now()-interval '25 hours'");
    assert.equal((await integration.outbound.preview(id)).policy, "CHANNEL_WINDOW_CLOSED");
    await assert.rejects(() => integration.outbound.bindRoute({ ...context.e, route: { accountId: "1001", subjectId: "2002" } }), { code: "ROUTE_SCOPE_MISMATCH" });
    await assert.rejects(() => integration.outbound.stageSupport(context.job, { ...context.response }), { code: "GROUNDED_RESPONSE_REQUIRED" });
  });
  await check("business echoes pause automation without opening or extending the customer messaging window", async () => {
    const c = await ready("2001", "instagram");
    await query("UPDATE nbd_ai.conversations SET last_customer_at=now()-interval '25 hours' WHERE id=$1", [c.e.conversationId]);
    const old = (await query("SELECT last_customer_at FROM nbd_ai.conversations WHERE id=$1", [c.e.conversationId])).rows[0].last_customer_at;
    const echo = event(config, "instagram", "1001", "2001", "business-echo", "Business reply", Date.now(), true);
    await integration.store.ingest([echo]);
    const after = (await query("SELECT state,last_customer_at FROM nbd_ai.conversations WHERE id=$1", [c.e.conversationId])).rows[0];
    assert.equal(after.state, "human"); assert.equal(after.last_customer_at.getTime(), old.getTime());
  });
  await check("concurrent dispatch simulation accepts once; ambiguous outcomes are never blindly retried", async () => {
    const c = await support(); await enableSimulation(c.outbox.id); let sends = 0;
    const transport = { simulated: true, send: async payload => { sends++; assert.equal(payload.target.subjectId, "2001"); return { id: "sim_one" }; } };
    const outcomes = await Promise.allSettled(Array.from({ length: 5 }, () => integration.outbound.simulate(c.outbox.id, { renderFresh: refresh(c), transport })));
    assert.equal(sends, 1); assert.equal(outcomes.filter(o => o.status === "fulfilled" && o.value.status === "accepted").length, 1);
    await reset(); const unknown = await support(); await enableSimulation(unknown.outbox.id);
    assert.equal((await integration.outbound.simulate(unknown.outbox.id, { renderFresh: refresh(unknown), transport: { simulated: true, send: async () => { throw new Error("ambiguous timeout"); } } })).status, "unknown");
    await assert.rejects(() => integration.outbound.simulate(unknown.outbox.id, { renderFresh: async () => unknown.response, transport }), { code: "OUTBOUND_NOT_DISPATCHABLE" });
  });
  await check("takeover/global kill during response refresh prevents simulated sends", async () => {
    const c = await support(); await enableSimulation(c.outbox.id); let enter, release, sends = 0;
    const entered = new Promise(r => { enter = r; }), wait = new Promise(r => { release = r; });
    const running = integration.outbound.simulate(c.outbox.id, { renderFresh: async () => { enter(); await wait; return c.response; }, transport: { simulated: true, send: async () => { sends++; return { id: "sim_blocked" }; } } });
    await entered; await http("/ops/p2/kill", { h: headers(), body: { reason: "Synthetic emergency stop" } }); release();
    assert.equal((await running).status, "suppressed"); assert.equal(sends, 0);
  });
  await check("signed delivery events for WhatsApp, Instagram and Messenger deduplicate and never downgrade read status", async () => {
    for (const channel of ["whatsapp", "instagram", "messenger"]) {
      const c = await support("2001", channel), id = c.outbox.id; await enableSimulation(id);
      await integration.outbound.simulate(id, { renderFresh: refresh(c), transport: { simulated: true, send: async () => ({ id: "sim_" + channel }) } });
      const stamp = Date.now() + 1000;
      const payload = channel === "whatsapp" ? { object: "whatsapp_business_account", entry: [{ id: "3001", changes: [{ field: "messages", value: { metadata: { phone_number_id: "1001" }, statuses: [{ id: "sim_" + channel, recipient_id: "2001", status: "read", timestamp: String(Math.floor(stamp / 1000)) }] } }] }] } :
        { object: channel === "instagram" ? "instagram" : "page", entry: [{ id: "1001", messaging: [{ sender: { id: "2001" }, recipient: { id: "1001" }, timestamp: stamp, read: { mid: "sim_" + channel } }] }] };
      const raw = JSON.stringify(payload), h = { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", config.meta[channel].appSecret).update(raw).digest("hex") };
      await http("/meta/" + channel, { raw, h }); await http("/meta/" + channel, { raw, h });
      assert.equal((await query("SELECT status FROM nbd_ai.outbox WHERE id=$1", [id])).rows[0].status, "read");
      await integration.outbound.delivery({ channel, accountId: "1001", subjectId: "2001", providerId: "sim_" + channel, eventId: "late-failure", status: "failed", timestamp: new Date().toISOString() });
      assert.equal((await query("SELECT status FROM nbd_ai.outbox WHERE id=$1", [id])).rows[0].status, "read");
    }
    assert.equal((await query("SELECT count(*)::integer AS n FROM nbd_ai.delivery_events")).rows[0].n, 6);
  });
  await check("website session exchange verifies identity/origin; events reject spoofing and unconsented tracking", async () => {
    await http("/p2/website/session", { h: { Origin: "https://evil.example.invalid", Authorization: "Bearer fixture-customer" }, expected: 403 });
    await http("/p2/website/session", { h: { Origin: "http://localhost:8080", Authorization: "Bearer wrong" }, expected: 401 });
    let s = (await http("/p2/website/session", { h: { Origin: "http://localhost:8080", Authorization: "Bearer fixture-customer" } })).body;
    const input = { id: "event-website-01", type: "cart_updated", entity: "owned-cart", skus: ["WORK-002"] };
    await assert.rejects(() => integration.website.record(s.token, input, { verifyEntity: async () => true }), { code: "TRACKING_CONSENT_REQUIRED" });
    const old = s.token; s.token = (await integration.website.consent(s.token, "tracking", true, "Synthetic explicit shopping tracking consent")).token;
    await assert.rejects(() => integration.website.record(old, input, { verifyEntity: async () => true }), { code: "WEBSITE_SESSION_REVOKED" });
    await assert.rejects(() => integration.website.record(s.token, { ...input, entity: "someone-elses-cart" }, { verifyEntity: async () => false }), { code: "ENTITY_OWNERSHIP_REQUIRED" });
    await assert.rejects(() => integration.website.record(s.token, { ...input, type: "order_completed" }), { code: "BACKEND_EVENT_REQUIRED" });
    await assert.rejects(() => integration.website.record(s.token, { ...input, price: 1 }), { code: "INVALID_WEBSITE_EVENT" });
    assert.equal((await integration.website.record(s.token, input, { verifyEntity: async () => true })).status, "stored");
    assert.equal((await integration.website.record(s.token, input, { verifyEntity: async () => true })).status, "duplicate");
  });
  await check("all five website lifecycle workflows are consent-aware, quiet-period/frequency-capped and review-only", async () => {
    const s = await website();
    for (const [i, type] of ["cart_updated", "product_saved", "checkout_started", "customer_registered", "followup_requested"].entries())
      await integration.website.record(s.token, { id: "workflow-event-" + i, type, entity: "owned-entity-" + i, skus: ["WORK-002"] }, { source: "backend", verifyEntity: async () => true });
    await query("UPDATE nbd_ai.website_events SET occurred_at=now()-interval '1 hour'");
    const planned = await integration.website.plan(s.subjectId, { readAuthoritativeState: async () => ({ verifiedAt: new Date().toISOString(), converted: false, emptyCart: false, takeover: false }) });
    assert.equal(planned.length, 5); assert.equal(planned.filter(p => p.reason === "REVIEW_REQUIRED").length, 1); assert.ok(planned.every(p => p.sendAllowed === false));
    assert.equal((await integration.website.plan(s.subjectId, { readAuthoritativeState: async () => ({ verifiedAt: new Date().toISOString() }) })).length, 0);
    await integration.website.consent(s.token, "marketing", false, "Synthetic customer withdraws marketing consent");
    assert.equal((await query("SELECT count(*)::integer AS n FROM nbd_ai.workflows WHERE status='review'")).rows[0].n, 0);
  });
  await check("backend workflow adapter reads only a verified customer's owned cart and denies administrative identities", async () => {
    const user = (await query("INSERT INTO users(email,email_verified_at) VALUES('phase2-state@example.invalid',now()) RETURNING id")).rows[0];
    const cart = (await query("INSERT INTO carts(user_id,session_token,expires_at) VALUES($1,$2,now()+interval '1 day') RETURNING id", [user.id, crypto.randomUUID()])).rows[0];
    const adapter = new BackendState(getPool(), config);
    const session = await integration.website.session({ verified: true, role: "customer", id: user.id });
    assert.equal(await adapter.verifyEntity(session.subjectId, cart.id, "cart_updated"), true);
    assert.equal(await adapter.verifyEntity(identity(config, "website_subject", crypto.randomUUID()), cart.id, "cart_updated"), false);
    const entity = { entity: cart.id, type: "cart_updated", digest: identity(config, "website_entity", session.subjectId, cart.id) };
    const state = await adapter.read({ subjectId: session.subjectId, customerId: user.id, entities: [entity] });
    assert.deepEqual(state.entities[entity.digest], { owned: true, converted: false, emptyCart: true });
    await query("INSERT INTO user_roles(user_id,role_id) VALUES($1,'artist_divya')", [user.id]);
    await assert.rejects(() => adapter.read({ subjectId: session.subjectId, customerId: user.id, entities: [entity] }), { code: "VERIFIED_CUSTOMER_REQUIRED" });
  });
  await check("tracking revocation and retention erase event payloads without altering business records", async () => {
    const s = await website();
    const e = await integration.website.record(s.token, { id: "retention-event", type: "product_saved", entity: "saved-design", skus: ["WORK-002"] });
    await integration.website.consent(s.token, "tracking", false, "Synthetic customer withdraws optional tracking");
    const row = (await query("SELECT ciphertext,erased_at FROM nbd_ai.website_events WHERE id=$1", [e.eventId])).rows[0];
    assert.ok(row.erased_at); assert.deepEqual(unseal(config, row.ciphertext, e.eventId), { erased: true });
    await http("/ops/p2/prune", { h: headers() });
  });
  await check("email double opt-in uses hashed expiring single-use tokens; GET/prefetch cannot subscribe or unsubscribe", async () => {
    const s = await website(); const c = await integration.marketing.requestOptIn(s.subjectId, "phase2@example.invalid", "Synthetic consent request");
    const stored = JSON.stringify((await query("SELECT * FROM nbd_ai.email_tokens")).rows); assert.ok(!stored.includes(c.confirmationToken));
    await http("/p2/email/confirm/" + c.confirmationToken, { method: "GET" }); assert.equal((await query("SELECT confirmed_at FROM nbd_ai.email_contacts")).rows[0].confirmed_at, null);
    await http("/p2/email/confirm/" + c.confirmationToken); await http("/p2/email/confirm/" + c.confirmationToken);
    assert.ok((await query("SELECT confirmed_at FROM nbd_ai.email_contacts")).rows[0].confirmed_at);
    const token = await integration.marketing.unsubscribeToken(c.contactId); await http("/p2/email/unsubscribe/" + token, { method: "GET" });
    assert.equal((await query("SELECT count(*)::integer AS n FROM nbd_ai.email_suppressions")).rows[0].n, 0);
    await http("/p2/email/unsubscribe/" + token, { raw: "List-Unsubscribe=One-Click", h: { "Content-Type": "application/x-www-form-urlencoded" } });
    assert.equal((await query("SELECT reason FROM nbd_ai.email_suppressions")).rows[0].reason, "unsubscribe");
    await integration.marketing.confirm(c.confirmationToken); assert.equal((await query("SELECT confirmed_at FROM nbd_ai.email_contacts")).rows[0].confirmed_at, null);
  });
  await check("email staging provides one-click headers, stable idempotency and suppression without touching auth emails", async () => {
    const { s, c } = await emailContact();
    const e = await integration.website.record(s.token, { id: "email-welcome-event", type: "customer_registered", entity: "registered", skus: [] }, { source: "backend" });
    const flow = (await integration.website.plan(s.subjectId, { readAuthoritativeState: async () => ({ verifiedAt: new Date().toISOString() }) }))[0];
    const { token } = await ready(); const response = await ground({ type: "catalogue", sku: "", quantity: 1 }, integration.broker, token);
    const a = await integration.marketing.stage(c.contactId, response, flow.id), b = await integration.marketing.stage(c.contactId, response, flow.id); assert.equal(a.id, b.id);
    const row = (await query("SELECT * FROM nbd_ai.outbox WHERE id=$1", [a.id])).rows[0], mail = unseal(config, row.ciphertext, row.id);
    assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click"); assert.equal(mail.idempotencyKey, "nbd-marketing/" + a.id); assert.equal(mail.sendAllowed, false);
    const unsub = new URL(mail.headers["List-Unsubscribe"].slice(1, -1)).pathname.split("/").pop(); await integration.marketing.unsubscribe(unsub);
    assert.equal((await query("SELECT status FROM nbd_ai.outbox WHERE id=$1", [a.id])).rows[0].status, "suppressed");
    await assert.rejects(() => integration.marketing.render(c.contactId, response), { code: "DOUBLE_OPT_IN_REQUIRED" });
  });
  await check("Resend raw-body/timestamp signatures, delivery dedupe, complaint suppression and auth-event isolation", async () => {
    const { c } = await emailContact(); const id = crypto.randomUUID();
    await query(`INSERT INTO nbd_ai.outbox(id,channel,purpose,recipient_digest,dedupe_key,ciphertext,status,provider_id) VALUES($1,'email','marketing',$2,$3,'fixture','accepted','sim_email')`, [id, c.contactId, "resend-test"]);
    const p = { type: "email.complained", created_at: new Date().toISOString(), data: { email_id: "sim_email" } }, signed = svix(p);
    await http("/p2/email/webhook", { ...signed, raw: signed.raw + " ", expected: 401 });
    await http("/p2/email/webhook", { ...svix(p, "stale", Math.floor(Date.now() / 1000) - 301), expected: 401 });
    assert.equal((await http("/p2/email/webhook", signed)).body.status, "recorded"); assert.equal((await http("/p2/email/webhook", signed)).body.status, "duplicate");
    assert.deepEqual((await query("SELECT reason,permanent FROM nbd_ai.email_suppressions")).rows[0], { reason: "complaint", permanent: true });
    const auth = svix({ ...p, data: { email_id: "existing-authentication-email" } }); assert.equal((await http("/p2/email/webhook", auth)).body.status, "ignored");
    const renewed = await website();
    await assert.rejects(() => integration.marketing.requestOptIn(renewed.subjectId, "phase2@example.invalid", "New explicit request"), { code: "EMAIL_PERMANENTLY_SUPPRESSED" });
  });
  await check("transient bounces accumulate once per event; hard bounces suppress immediately", async () => {
    const { c } = await emailContact(), id = crypto.randomUUID();
    await query(`INSERT INTO nbd_ai.outbox(id,channel,purpose,recipient_digest,dedupe_key,ciphertext,status,provider_id) VALUES($1,'email','marketing',$2,'bounce-test','fixture','accepted','sim_bounce')`, [id, c.contactId]);
    for (let i = 0; i < 3; i++) {
      const packet = svix({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: "sim_bounce", bounce: { type: "Transient" } } });
      await http("/p2/email/webhook", packet); await http("/p2/email/webhook", packet);
    }
    assert.equal((await query("SELECT soft_bounces FROM nbd_ai.email_contacts")).rows[0].soft_bounces, 3);
    assert.deepEqual((await query("SELECT reason,permanent FROM nbd_ai.email_suppressions")).rows[0], { reason: "soft_bounce", permanent: false });
    await http("/p2/email/webhook", svix({ type: "email.bounced", created_at: new Date().toISOString(), data: { email_id: "sim_bounce", bounce: { type: "Permanent" } } }));
    assert.deepEqual((await query("SELECT reason,permanent FROM nbd_ai.email_suppressions")).rows[0], { reason: "hard_bounce", permanent: true });
  });
  await check("private ingress guard exposes only signed test callbacks and token pages; acknowledgement follows backend storage", async () => {
    guard = createIngress({ target: origin, meta: config.meta, resendWebhookSecret: integration.marketing.settings.webhookSecret }); guard.listen(0, "127.0.0.1"); await once(guard, "listening");
    const base = "http://127.0.0.1:" + guard.address().port, h = { Host: "commerce-test.nailsbydivya.store" };
    await http("/ops/p2/status", { method: "GET", h, base, expected: 404 }); await http("/tools/call", { h, base, expected: 404 });
    await http("/meta/whatsapp", { raw: "{}", h, base, expected: 401 }); await http("/meta/whatsapp", { raw: "{}", h: { Host: "wrong.example.invalid" }, base, expected: 421 });
    const payload = { object: "whatsapp_business_account", entry: [{ id: "3001", changes: [{ field: "messages", value: { metadata: { phone_number_id: "1001" },
      messages: [{ id: "ingress-fixture", from: "2001", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "Synthetic test" } }] } }] }] };
    const raw = JSON.stringify(payload); h["x-hub-signature-256"] = "sha256=" + crypto.createHmac("sha256", config.meta.whatsapp.appSecret).update(raw).digest("hex");
    await http("/meta/whatsapp", { raw, h, base }); assert.equal((await query("SELECT count(*)::integer AS n FROM nbd_ai.inbox")).rows[0].n, 1);
    await new Promise(resolve => guard.close(resolve)); guard = null;
  });
  await check("website offers/services reconcile with backend prices; unsupported coupons reject without a silent charge", async () => {
    const frontend = path.resolve(__dirname, "../../../nailsbydivya/nailsbydivya-catalogue-release/index.html"), html = fs.readFileSync(frontend, "utf8"), $ = load(html);
    const services = await (await fetch(backendOrigin + "/api/services")).json();
    for (const [type, id] of [["extensions", "gel_extensions"], ["overlay", "natural_overlay"], ["polish", "power_polish"]]) {
      const card = $(`.service-card[data-service-type='${type}']`); assert.ok(card.length, type);
      assert.equal(Number(card.find(".service-promo-price").text().replace(/[^0-9]/g, "")), services.services.find(s => s.id === id).effectivePrice);
    }
    assert.ok(!/10%|15%|buy 2|first order/i.test($("body").text()));
    const legacy = '<section id="diwali-offers"><div class="diwali-offer-card"><h3>First Order: 10% OFF</h3><p>Buy 2 Get 1 FREE</p></div></section>';
    const file = path.join(os.tmpdir(), "nbd-legacy-offer-" + crypto.randomUUID() + ".html"); fs.writeFileSync(file, legacy);
    try { const result = JSON.stringify(extractHtmlKnowledge(file, {})); assert.ok(!/10%|15%|Buy 2|Confirmed Active/.test(result)); assert.match(result, /not supported/); } finally { fs.unlinkSync(file); }
    const catalogue = await (await fetch(backendOrigin + "/api/products/publication")).json(); assert.equal(catalogue.products.length, 20); assert.ok(catalogue.products.every(p => p.effectivePrice === 599));
    const cartResponse = await http("/api/cart", { method: "GET", base: backendOrigin }); const cart = cartResponse.body.cart, h = { "X-Cart-Session": cart.sessionToken };
    await http("/api/cart/items", { base: backendOrigin, h, expected: 201, body: { sku: "WORK-002", shape: "Almond", length: "Medium", sizing_preset: "M", quantity: 3 } });
    const order = { cart_id: cart.id, idempotency_key: crypto.randomUUID(), customer: { name: "Phase Two Fixture", phone: "+919000000001" },
      shipping_address: { recipient_name: "Phase Two Fixture", phone: "+919000000001", address_line1: "123 Sample Road", city: "Delhi", state: "Delhi", postal_code: "110001" } };
    const ordersBefore = (await query("SELECT count(*)::integer AS n FROM orders")).rows[0].n;
    await http("/api/orders", { base: backendOrigin, h, body: { ...order, coupon_code: "WELCOME10" }, expected: 422 });
    assert.equal((await query("SELECT count(*)::integer AS n FROM orders")).rows[0].n, ordersBefore);
    const placed = (await http("/api/orders", { base: backendOrigin, h, body: order, expected: 201 })).body;
    assert.equal(placed.order.totalAmount, 1797); assert.equal(placed.order.shippingFee, 0); // Existing behavior preserved, not a free-delivery policy.
  });
  assert.deepEqual((await query("SELECT sku,base_price FROM products ORDER BY sku")).rows, originalPrices);
  console.log(`PASS ${checks} Phase 2 groups; isolated real Hermes with simulated provider, no remote inference or sends, prices unchanged`);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
  for (const s of [guard, server, backendServer]) if (s) await new Promise(resolve => s.close(resolve));
  await closePool();
});
