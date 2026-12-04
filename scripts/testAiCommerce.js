"use strict";

// Runs ONLY through the disposable, loopback-only PostgreSQL harness. Its preload strips
// provider credentials, disables dotenv and rejects every non-loopback fetch.
require("./withDisposableCheckoutDb").verifyFixture();
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const { Readable, Writable } = require("node:stream");
const { getPool, query, closePool } = require("../src/db/pool");
const backendApp = require("../index");
const { createApp } = require("../integrations/ai-commerce/app.cjs");
const { validate, loadConfig, localDatabase } = require("../integrations/ai-commerce/config.cjs");
const { event } = require("../integrations/ai-commerce/meta.cjs");
const { identity, seal, unseal, mintCapability, readCapability } = require("../integrations/ai-commerce/security.cjs");
const { Broker, TOOLS } = require("../integrations/ai-commerce/tools.cjs");
const { processOne } = require("../integrations/ai-commerce/worker.cjs");
const { EXPECTED_TOOLS, assertRestrictedToolsets, inspectRestrictedHermes, inference } = require("../integrations/ai-commerce/hermes.cjs");
const { serve } = require("../integrations/ai-commerce/mcp-bridge.cjs");

const root = path.join(__dirname, "../integrations/ai-commerce");
const key = () => crypto.randomBytes(32).toString("hex");
let backendServer, sidecarServer, sidecar, config, origin, backendOrigin, backendReads = 0, checks = 0;
const opsHeaders = () => ({ Authorization: "Bearer " + config.opsKey });
async function request(route, { method = "POST", data, raw, headers = {}, status = 200 } = {}) {
  const response = await fetch(origin + route, { method, headers: { "Content-Type": "application/json", ...headers },
    body: raw === undefined ? data === undefined ? undefined : JSON.stringify(data) : raw });
  const text = await response.text();
  assert.equal(response.status, status, route + ": " + text);
  return { response, body: response.headers.get("content-type")?.includes("application/json") ? JSON.parse(text) : text };
}
function payload(channel, { account = "1001", subject = "2001", mid = "m1", text = "price WORK-002", timestamp = Date.now(), echo = false } = {}) {
  if (channel === "whatsapp") return { object: "whatsapp_business_account", entry: [{ id: "3001", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: account }, messages: [{ id: mid, from: subject, timestamp: String(Math.floor(timestamp / 1000)), type: "text", text: { body: text } }],
  } }] }] };
  return { object: channel === "instagram" ? "instagram" : "page", entry: [{ id: account, messaging: [{
    sender: { id: echo ? account : subject }, recipient: { id: echo ? subject : account }, timestamp,
    message: { mid, text, is_echo: echo },
  }] }] };
}
async function webhook(channel, options = {}, status = 200, mutate) {
  const raw = JSON.stringify(payload(channel, options));
  const signature = "sha256=" + crypto.createHmac("sha256", config.meta[channel].appSecret).update(raw).digest("hex");
  return request("/meta/" + channel, { raw: mutate ? mutate(raw) : raw, headers: { "x-hub-signature-256": signature }, status });
}
async function reset() { await query("TRUNCATE nbd_ai.conversations,nbd_ai.inbox,nbd_ai.drafts,nbd_ai.audit,nbd_ai.quota,nbd_ai.consent_events RESTART IDENTITY CASCADE"); backendReads = 0; }
async function check(label, fn) { await reset(); await fn(); checks++; console.log("PASS " + label); }
function makeEvent(subject = "2001", mid = crypto.randomUUID(), text = "price WORK-002", timestamp = Date.now()) {
  return event(config, "whatsapp", "1001", subject, mid, text, timestamp);
}
async function ready(subject = "2001", text = "price WORK-002") {
  const e = makeEvent(subject, crypto.randomUUID(), text);
  await sidecar.store.ingest([e]);
  await sidecar.store.control(e.conversationId, "support_grant", "Synthetic explicit consent after AI disclosure");
  const job = await sidecar.store.claim();
  assert.ok(job && job.id === e.id);
  const token = mintCapability(config, { conversationId: e.conversationId, version: job.conversationVersion, eventId: e.id, leaseId: job.lease_id });
  return { e, job, token };
}
async function count(table) { return (await query("SELECT count(*)::integer AS count FROM " + table)).rows[0].count; }

async function main() {
  await query(fs.readFileSync(path.join(root, "schema.sql"), "utf8"));
  const baseline = {};
  for (const table of ["users", "carts", "orders", "bookings", "notification_jobs", "email_login_tokens"]) baseline[table] = await count(table);
  backendServer = backendApp.listen(0, "127.0.0.1"); await once(backendServer, "listening");
  backendOrigin = "http://127.0.0.1:" + backendServer.address().port;
  config = validate({ mode: "dry-run", identityKey: key(), toolKey: key(), opsKey: key(), dataKey: crypto.randomBytes(32), backendOrigin,
    testBindings: ["whatsapp", "instagram", "messenger", "website"].flatMap(channel => Array.from({ length: 20 }, (_, i) => ({ channel, accountId: "1001", subjectId: String(2001 + i) })))
      .concat([{ channel: "whatsapp", accountId: "1002", subjectId: "2001" }]),
    meta: Object.fromEntries(["whatsapp", "instagram", "messenger"].map(c => [c, { appSecret: key(), verifyToken: key() }])),
  });
  const safeFetch = async (url, opts) => { assert.equal(new URL(url).origin, backendOrigin); backendReads++; return fetch(url, opts); };
  sidecar = createApp({ pool: getPool(), config, fetcher: safeFetch });
  sidecarServer = sidecar.app.listen(0, "127.0.0.1"); await once(sidecarServer, "listening");
  origin = "http://127.0.0.1:" + sidecarServer.address().port;

  await check("fail-closed startup, separate keys, local test database, zero inference budget", async () => {
    assert.throws(() => validate({ ...config, mode: "live" }), { code: "LIVE_MODE_NOT_IMPLEMENTED" });
    assert.throws(() => loadConfig({ NODE_ENV: "production" }), { code: "PHASE1_PRODUCTION_FORBIDDEN" });
    assert.throws(() => validate({ ...config, testBindings: [] }), { code: "TEST_BINDINGS_REQUIRED" });
    assert.throws(() => validate({ ...config, opsKey: config.toolKey }), { code: "SEPARATE_KEYS_REQUIRED" });
    assert.throws(() => localDatabase("postgres://fixture@production.example.invalid/business"), { code: "LOCAL_TEST_DATABASE_REQUIRED" });
    assert.throws(() => localDatabase("postgres://fixture@127.0.0.1/production"), { code: "LOCAL_TEST_DATABASE_REQUIRED" });
    assert.throws(() => inference(), { code: "PHASE1_INFERENCE_DISABLED" });
    const health = (await request("/health", { method: "GET" })).body;
    assert.equal(health.outbound, "disabled"); assert.equal(health.inference, "disabled");
  });
  await check("signed raw-byte webhooks and challenges for all three Meta channels", async () => {
    for (const channel of ["whatsapp", "instagram", "messenger"]) {
      const challenge = await request(`/meta/${channel}?hub.mode=subscribe&hub.verify_token=${config.meta[channel].verifyToken}&hub.challenge=42`, { method: "GET" });
      assert.equal(challenge.body, "42");
      await request(`/meta/${channel}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42`, { method: "GET", status: 403 });
      await webhook(channel, { text: "Synthetic unicode: नमस्ते", mid: channel });
      await webhook(channel, { mid: "tamper" }, 401, raw => raw + " ");
      await request("/meta/" + channel, { data: payload(channel), status: 401 });
    }
    assert.equal(await count("nbd_ai.inbox"), 3);
    await request("/meta/whatsapp", { raw: "x".repeat(262145), status: 413 });
  });
  await check("test account/sender boundaries, malformed batches and delivery receipts", async () => {
    await webhook("whatsapp", { account: "unknown" }, 403);
    assert.equal((await webhook("instagram", { subject: "unknown" })).body.accepted, 0);
    const bad = payload("instagram"); bad.entry[0].messaging[0].recipient.id = "other";
    const raw = JSON.stringify(bad), sig = "sha256=" + crypto.createHmac("sha256", config.meta.instagram.appSecret).update(raw).digest("hex");
    await request("/meta/instagram", { raw, headers: { "x-hub-signature-256": sig }, status: 403 });
    const receipt = { object: "page", entry: [{ id: "1001", messaging: [{ sender: { id: "2001" }, delivery: { mids: ["receipt"] } }] }] };
    const receiptRaw = JSON.stringify(receipt);
    await request("/meta/messenger", { raw: receiptRaw, headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", config.meta.messenger.appSecret).update(receiptRaw).digest("hex") } });
    const malformed = payload("whatsapp"); malformed.entry[0].changes[0].value.messages.push({ id: "malformed" });
    const malformedRaw = JSON.stringify(malformed);
    await request("/meta/whatsapp", { raw: malformedRaw, headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", config.meta.whatsapp.appSecret).update(malformedRaw).digest("hex") }, status: 400 });
    assert.equal(await count("nbd_ai.inbox"), 0);
  });
  await check("concurrent webhook retries deduplicate; account and channel identities stay separate", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => webhook("whatsapp", { mid: "same" })));
    assert.equal(results.reduce((n, r) => n + r.body.accepted, 0), 1);
    await webhook("whatsapp", { account: "1002", mid: "same" });
    await webhook("instagram", { mid: "same" });
    assert.equal(await count("nbd_ai.inbox"), 3); assert.equal(await count("nbd_ai.conversations"), 3);
  });
  await check("durable acknowledgement: storage failure returns retryable 503 with no secret leakage", async () => {
    const broken = createApp({ pool: { connect: async () => { throw new Error("SENSITIVE_SENTINEL"); } }, config });
    const server = broken.app.listen(0, "127.0.0.1"); await once(server, "listening");
    const old = origin;
    try { origin = "http://127.0.0.1:" + server.address().port;
      const result = await webhook("whatsapp", {}, 503);
      assert.equal(result.response.headers.get("retry-after"), "5"); assert.ok(!JSON.stringify(result.body).includes("SENSITIVE_SENTINEL"));
    } finally { origin = old; await new Promise(resolve => server.close(resolve)); }
    assert.equal(await count("nbd_ai.inbox"), 0);
    assert.equal((await webhook("whatsapp")).body.accepted, 1);
  });
  await check("encrypted data with context binding; no provider identifiers or message text in audit", async () => {
    const e = makeEvent("2001", "private-message-id", "private customer text"); await sidecar.store.ingest([e]);
    const row = (await query("SELECT * FROM nbd_ai.inbox")).rows[0];
    assert.ok(!JSON.stringify(row).includes("private")); assert.equal(unseal(config, row.ciphertext, e.id).text, "private customer text");
    assert.throws(() => unseal(config, row.ciphertext, "different-context"));
    const audits = JSON.stringify((await query("SELECT * FROM nbd_ai.audit")).rows);
    assert.ok(!audits.includes("private") && !audits.includes('"2001"'));
    const packed = seal(config, { test: true }, e.id); const corrupted = Buffer.from(packed, "base64"); corrupted[15] ^= 1;
    assert.throws(() => unseal(config, corrupted.toString("base64"), e.id));
  });
  await check("support requires explicit evidence; marketing cannot be granted; operator auth is separate", async () => {
    const e = makeEvent(); await sidecar.store.ingest([e]);
    const result = await processOne(sidecar.store, sidecar.broker, config);
    assert.equal(result.status, "suppressed"); assert.equal(backendReads, 0); assert.equal(await count("nbd_ai.drafts"), 0);
    await request("/ops/control", { data: {}, status: 401 });
    await request("/ops/control", { headers: opsHeaders(), data: { conversationId: e.conversationId, action: "support_grant", evidence: "" }, status: 400 });
    await request("/ops/control", { headers: opsHeaders(), data: { conversationId: e.conversationId, action: "marketing_grant", evidence: "synthetic consent" }, status: 403 });
    await assert.rejects(() => getPool().query("UPDATE nbd_ai.conversations SET marketing_consent=true"), { code: "23514" });
  });
  await check("all 20 real catalogue SKUs and prices come from the existing backend", async () => {
    const { token } = await ready();
    const catalogue = await (await fetch(backendOrigin + "/api/products/publication")).json(); assert.equal(catalogue.products.length, 20);
    for (const p of catalogue.products) {
      const quote = await sidecar.broker.call(token, "product_quote", { sku: p.sku, quantity: 2 });
      assert.equal(quote.product.effectivePrice, p.effectivePrice); assert.equal(quote.productTotal, p.effectivePrice * 2);
      assert.equal(quote.product.isAvailable, p.isAvailable); assert.equal(quote.revision, catalogue.revision);
      assert.equal(quote.finalPayableTotal, null); assert.equal(quote.shippingFee, null); assert.equal(quote.couponStatus, "not_supported_by_checkout");
    }
  });
  await check("fresh pricing/stock changes and retirement are reflected without invented offers", async () => {
    const { token } = await ready();
    const original = (await query("SELECT base_price,is_available FROM products WHERE sku='WORK-002'")).rows[0];
    try {
      const first = await sidecar.broker.call(token, "product_quote", { sku: "WORK-002" });
      await query("UPDATE products SET base_price=499,is_available=false WHERE sku='WORK-002'");
      const changed = await sidecar.broker.call(token, "product_quote", { sku: "WORK-002" });
      assert.equal(changed.product.effectivePrice, 499); assert.equal(changed.product.isPromoApplied, false); assert.equal(changed.purchaseAllowed, false);
      assert.notEqual(changed.revision, first.revision);
      await assert.rejects(() => sidecar.broker.call(token, "product_quote", { sku: "PAR-009" }), { code: "PRODUCT_NOT_FOUND" });
    } finally { await query("UPDATE products SET base_price=$1,is_available=$2 WHERE sku='WORK-002'", [original.base_price, original.is_available]); }
  });
  await check("service custom quotes and appointment request windows retain backend meaning", async () => {
    const { token } = await ready();
    const services = await sidecar.broker.call(token, "services_list", {});
    assert.ok(services.services.length); assert.ok(services.services.some(s => s.isCustomQuote && s.effectivePrice === null));
    const windows = await sidecar.broker.call(token, "booking_request_windows", {});
    assert.equal(windows.confirmedAvailability, null); assert.equal(windows.requiresHumanConfirmation, true);
    assert.equal(windows.schedule.timeZone, "Asia/Kolkata"); assert.equal(windows.schedule.minNoticeDays, 2); assert.equal(windows.schedule.requestWindows.length, 2);
  });
  await check("tool allowlist rejects administrative actions, forged scope, SQL and model-supplied URLs", async () => {
    const { token, e } = await ready();
    for (const name of ["terminal", "read_file", "sql", "adminUpdateOrderStatus", "send_email", "send_message", "constructor"]) {
      await assert.rejects(() => sidecar.broker.call(token, name, {}), { code: "TOOL_NOT_ALLOWED" });
    }
    await assert.rejects(() => sidecar.broker.call(token, "product_quote", { sku: "WORK-002", unit_price: 1 }), { code: "INVALID_TOOL_ARGUMENTS" });
    await assert.rejects(() => sidecar.broker.call(token, "catalogue_search", { url: "https://evil.example.invalid" }), { code: "INVALID_TOOL_ARGUMENTS" });
    await assert.rejects(() => sidecar.broker.call(token + "x", "services_list", {}), { code: "INVALID_CAPABILITY" });
    const claims = readCapability(config, token);
    const crossed = mintCapability(config, { conversationId: identity(config, "other-customer"), version: claims.v, eventId: e.id, leaseId: claims.l });
    await assert.rejects(() => sidecar.broker.call(crossed, "services_list", {}), { code: "CAPABILITY_REVOKED" });
    assert.throws(() => readCapability(config, token, Date.now() + 301000), { code: "INVALID_CAPABILITY" }); assert.equal(backendReads, 0);
  });
  await check("STOP revokes in-flight capabilities; resume requires fresh consent and operator action", async () => {
    const { token, job, e } = await ready(); await webhook("whatsapp", { text: "STOP", mid: "stop" });
    await assert.rejects(() => sidecar.broker.call(token, "services_list", {}), { code: "CAPABILITY_REVOKED" });
    assert.equal((await sidecar.store.finish(job, { unsafe: true })).status, "suppressed");
    await assert.rejects(() => sidecar.store.control(e.conversationId, "resume", "synthetic operator action"), { code: "FRESH_SUPPORT_CONSENT_REQUIRED" });
    await sidecar.store.control(e.conversationId, "support_grant", "Fresh explicit consent after opt-out");
    assert.equal((await query("SELECT state FROM nbd_ai.conversations")).rows[0].state, "human");
    await sidecar.store.control(e.conversationId, "resume", "Operator verified renewed consent");
    assert.equal((await query("SELECT state FROM nbd_ai.conversations")).rows[0].state, "active");
    assert.equal(await count("nbd_ai.drafts"), 0); assert.equal(await count("nbd_ai.consent_events"), 4);
  });
  await check("human requests and business echoes pause automation without an AI resume tool", async () => {
    const { token, job } = await ready();
    assert.equal((await sidecar.broker.call(token, "human_request", {})).automationPaused, true);
    assert.equal((await sidecar.store.finish(job, { unsafe: true })).status, "suppressed");
    await webhook("instagram", { text: "Reply by synthetic human", echo: true, mid: "echo" });
    assert.equal((await query("SELECT state FROM nbd_ai.conversations WHERE channel='instagram'")).rows[0].state, "human");
    assert.ok(!TOOLS.some(t => /resume|confirm|pay|send/.test(t.name)));
  });
  await check("concurrent workers serialize conversations; expired leases recover and fence old workers", async () => {
    await sidecar.store.ingest([makeEvent("2001", "one"), makeEvent("2001", "two")]);
    const jobs = (await Promise.all(Array.from({ length: 8 }, () => sidecar.store.claim()))).filter(Boolean); assert.equal(jobs.length, 1);
    const old = jobs[0]; await query("UPDATE nbd_ai.inbox SET lease_until=now()-interval '1 second' WHERE id=$1", [old.id]);
    const recovered = await sidecar.store.claim(); assert.equal(recovered.id, old.id); assert.notEqual(recovered.lease_id, old.lease_id); assert.equal(recovered.attempts, 2);
    await assert.rejects(() => sidecar.store.finish(old, {}), { code: "LEASE_LOST" });
    await sidecar.store.finish(recovered, null);
    const next = await sidecar.store.claim(); assert.notEqual(next.id, old.id); await sidecar.store.finish(next, null);
  });
  await check("bounded retries and durable dead letters on backend outage", async () => {
    const e = makeEvent(); await sidecar.store.ingest([e]); await sidecar.store.control(e.conversationId, "support_grant", "Synthetic consent fixture");
    const failing = new Broker(sidecar.store, config, async () => { throw new Error("private upstream failure"); });
    for (let i = 0; i < 3; i++) {
      assert.equal((await processOne(sidecar.store, failing, config)).status, "retry_or_dead_letter");
      await query("UPDATE nbd_ai.inbox SET available_at=now()");
    }
    const row = (await query("SELECT status,attempts FROM nbd_ai.inbox")).rows[0]; assert.equal(row.status, "dead"); assert.equal(row.attempts, 3);
    assert.equal(await count("nbd_ai.drafts"), 0);
  });
  await check("corrupt encrypted payloads and crashed final attempts become dead letters", async () => {
    const e = makeEvent(); await sidecar.store.ingest([e]);
    await query("UPDATE nbd_ai.inbox SET ciphertext='invalid-envelope'");
    assert.equal(await sidecar.store.claim(), null);
    assert.equal((await query("SELECT status FROM nbd_ai.inbox")).rows[0].status, "dead");
    await reset();
    await sidecar.store.ingest([makeEvent()]); const job = await sidecar.store.claim();
    await query("UPDATE nbd_ai.inbox SET attempts=3,lease_until=now()-interval '1 second' WHERE id=$1", [job.id]);
    assert.equal(await sidecar.store.claim(), null);
    assert.deepEqual((await query("SELECT status,attempts FROM nbd_ai.inbox")).rows[0], { status: "dead", attempts: 3 });
  });
  await check("backlog backpressure preserves STOP; unsupported media escalates without inference", async () => {
    const e = makeEvent(); await sidecar.store.ingest([e]);
    await query(`INSERT INTO nbd_ai.inbox(id,conversation_id,kind,provider_at)
      SELECT md5('synthetic'||n::text)||md5('event'||n::text),$1,'text',now() FROM generate_series(1,999) n`, [e.conversationId]);
    await webhook("whatsapp", { mid: "backlog" }, 503);
    await webhook("whatsapp", { mid: "stop-during-backlog", text: "STOP" });
    assert.equal((await query("SELECT state FROM nbd_ai.conversations")).rows[0].state, "blocked");
    await reset();
    const media = payload("instagram", { text: "" }); media.entry[0].messaging[0].message.attachments = [{ type: "image", payload: { url: "https://untrusted.example.invalid/image" } }];
    const raw = JSON.stringify(media);
    await request("/meta/instagram", { raw, headers: { "x-hub-signature-256": "sha256=" + crypto.createHmac("sha256", config.meta.instagram.appSecret).update(raw).digest("hex") } });
    assert.equal((await query("SELECT state FROM nbd_ai.conversations")).rows[0].state, "human"); assert.equal(backendReads, 0);
  });
  await check("takeover during backend I/O prevents tool results and draft creation", async () => {
    const { token, e, job } = await ready(); let release, started;
    const begun = new Promise(resolve => { started = resolve; }); const gate = new Promise(resolve => { release = resolve; });
    const racing = new Broker(sidecar.store, config, async (url, options) => { started(); await gate; return safeFetch(url, options); });
    const pending = racing.call(token, "services_list", {}); await begun;
    await sidecar.store.control(e.conversationId, "takeover", "Synthetic operator takeover during tool call"); release();
    await assert.rejects(() => pending, { code: "CAPABILITY_REVOKED" });
    assert.equal((await sidecar.store.finish(job, { unsafe: true })).status, "suppressed");
  });
  await check("durable rate limits do not block opt-out; stale/future events do not generate drafts", async () => {
    for (let i = 0; i < 10; i++) await webhook("whatsapp", { mid: "rate" + i });
    await webhook("whatsapp", { mid: "rate11" }, 429);
    await webhook("whatsapp", { mid: "rateStop", text: "STOP" });
    assert.equal((await query("SELECT state FROM nbd_ai.conversations")).rows[0].state, "blocked");
    assert.equal(await count("nbd_ai.inbox"), 11);
    await webhook("instagram", { mid: "future", timestamp: Date.now() + 600000 }, 400);
    await reset();
    const stale = makeEvent("2001", "stale", "price", Date.now() - 25 * 3600000); await sidecar.store.ingest([stale]);
    await sidecar.store.control(stale.conversationId, "support_grant", "Synthetic stale event consent");
    assert.equal((await processOne(sidecar.store, sidecar.broker, config)).status, "suppressed"); assert.equal(backendReads, 0);
  });
  await check("review-only deterministic drafts, synthetic website ingress and retention erasure", async () => {
    await request("/test/website", { data: {}, status: 401 });
    await request("/test/website", { headers: opsHeaders(), data: { accountId: "1001", subjectId: "2001", messageId: "web1", text: "book appointment", timestamp: Date.now() } });
    const c = (await query("SELECT id FROM nbd_ai.conversations")).rows[0].id;
    await sidecar.store.control(c, "support_grant", "Synthetic website explicit AI disclosure consent");
    await request("/ops/inbox", { method: "GET", status: 401 });
    const inbox = (await request("/ops/inbox", { method: "GET", headers: opsHeaders() })).body.messages;
    assert.equal(inbox[0].text, "book appointment"); assert.equal(inbox[0].sendAllowed, false);
    assert.equal((await request("/ops/process-one", { headers: opsHeaders() })).body.status, "drafted");
    const drafts = (await request("/ops/drafts", { method: "GET", headers: opsHeaders() })).body.drafts;
    assert.equal(drafts.length, 1); assert.equal(drafts[0].sendAllowed, false); assert.equal(drafts[0].draft.inference, "disabled");
    assert.equal(drafts[0].draft.facts.confirmedAvailability, null);
    await query("UPDATE nbd_ai.inbox SET expires_at=now()-interval '1 second'");
    assert.equal((await request("/ops/prune", { headers: opsHeaders() })).body.drafts, 1);
    assert.equal((await query("SELECT ciphertext FROM nbd_ai.inbox")).rows[0].ciphertext, null);
    for (const route of ["/send", "/campaigns", "/ops/send", "/api/admin"]) await request(route, { headers: opsHeaders(), status: 404 });
  });
  await check("MCP stdio bridge discovers and calls only scoped tools through authenticated HTTP", async () => {
    const { token } = await ready(); const responses = [];
    const input = Readable.from([
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }) + "\n",
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n",
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "product_quote", arguments: { sku: "WORK-002" } } }) + "\n",
      JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "terminal", arguments: { command: "echo unsafe" } } }) + "\n",
    ]);
    const output = new Writable({ write(chunk, encoding, done) { responses.push(JSON.parse(chunk.toString())); done(); } });
    await serve({ input, output, env: { NBD_AI_BROKER_ORIGIN: origin, NBD_AI_TOOL_CAPABILITY: token } });
    assert.equal(responses[0].result.protocolVersion, "2025-03-26"); assert.equal(responses[1].result.tools.length, 5);
    assert.equal(JSON.parse(responses[2].result.content[0].text).product.sku, "WORK-002"); assert.ok(responses[3].error);
    assert.ok(!JSON.stringify(responses).includes(token));
  });
  await check("Hermes read-only preflight rejects personal/default/unknown tool surfaces", async () => {
    const inventory = { object: "list", platform: "api_server", data: [{ name: "mcp-nbd", enabled: true, configured: true, tools: EXPECTED_TOOLS }] };
    assert.equal(assertRestrictedToolsets(inventory).status, "tool_inventory_verified");
    assert.throws(() => assertRestrictedToolsets({ ...inventory, data: [...inventory.data, { enabled: true, configured: true, tools: ["terminal"] }] }), { code: "HERMES_TOOL_SURFACE_REJECTED" });
    assert.throws(() => assertRestrictedToolsets([]), { code: "HERMES_TOOL_INVENTORY_REQUIRED" });
    let reads = 0;
    const result = await inspectRestrictedHermes({ origin: "http://127.0.0.1:8643", apiKey: key(), fetcher: async (url, opts) => {
      assert.equal(url, "http://127.0.0.1:8643/v1/toolsets"); assert.equal(opts.method, "GET"); reads++; return Response.json(inventory);
    } });
    assert.equal(reads, 1); assert.equal(result.inference, "disabled");
  });
  for (const [table, expected] of Object.entries(baseline)) assert.equal(await count(table), expected, "Existing business data changed: " + table);
  console.log(`PASS ${checks} AI Commerce security/integration groups; existing customer/cart/order/booking/email/notification row counts unchanged; external fetch blocked by harness`);
}
main().catch(err => { console.error(err); process.exitCode = 1; }).finally(async () => {
  for (const server of [sidecarServer, backendServer]) if (server) await new Promise(resolve => server.close(resolve));
  await closePool();
});
