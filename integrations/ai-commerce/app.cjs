"use strict";

const express = require("express");
const { validate, equal, fault } = require("./config.cjs");
const { verifyMeta, unseal } = require("./security.cjs");
const { normalize, event } = require("./meta.cjs");
const { Store } = require("./store.cjs");
const { Broker } = require("./tools.cjs");
const { processOne } = require("./worker.cjs");

function createApp({ pool, config, fetcher, extensions = [], onVerifiedEvents, onVerifiedPayload, onVerifiedChallenge }) {
  validate(config);
  const store = new Store(pool, config), broker = new Broker(store, config, fetcher);
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    next();
  });
  const ops = (req, res, next) => equal(req.headers.authorization, "Bearer " + config.opsKey) ? next() : next(fault("UNAUTHORIZED", 401));
  const channelConfig = channel => {
    if (channel === "website" || !config.testBindings.some(b => b.channel === channel)) throw fault("CHANNEL_NOT_CONFIGURED", 404);
    return config.meta[channel];
  };
  app.get("/health", (req, res) => res.json({ mode: "dry-run", inference: "disabled", outbound: "disabled", testBindingsOnly: true }));
  app.get("/meta/:channel", async (req, res) => {
    const meta = channelConfig(req.params.channel);
    if (req.query["hub.mode"] !== "subscribe" || !equal(req.query["hub.verify_token"], meta.verifyToken) ||
        typeof req.query["hub.challenge"] !== "string" || req.query["hub.challenge"].length > 512) throw fault("VERIFICATION_FAILED", 403);
    if (onVerifiedChallenge) await onVerifiedChallenge(req.params.channel, { synthetic: req.query["hub.challenge"].startsWith("NBD_SYNTH_") });
    res.type("text/plain").send(req.query["hub.challenge"]);
  });
  app.post("/meta/:channel", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
    const meta = channelConfig(req.params.channel);
    if (!Buffer.isBuffer(req.body)) throw fault("JSON_CONTENT_TYPE_REQUIRED", 415);
    if (!verifyMeta(req.body, req.headers["x-hub-signature-256"], meta.appSecret)) throw fault("INVALID_SIGNATURE", 401);
    let body;
    try { body = JSON.parse(req.body.toString("utf8")); } catch { throw fault("INVALID_JSON"); }
    const events = normalize(config, req.params.channel, body);
    // A storage failure returns 503, allowing Meta to retry. No early acknowledgement.
    const stored = await store.ingest(events);
    if (onVerifiedEvents) await onVerifiedEvents(events, store);
    if (onVerifiedPayload) await onVerifiedPayload(body, req.params.channel);
    res.json({ status: "stored", ...stored, mode: "dry-run" });
  });
  app.post("/tools/call", express.json({ limit: "16kb" }), async (req, res) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    if (!req.body || Object.keys(req.body).some(k => !["name", "arguments"].includes(k))) throw fault("INVALID_TOOL_ARGUMENTS");
    const result = await broker.call(token, req.body.name, req.body.arguments || {});
    res.json({ result, mode: "dry-run" });
  });
  app.use("/ops", ops);
  app.post("/ops/control", express.json({ limit: "4kb" }), async (req, res) => {
    if (!req.body || Object.keys(req.body).some(k => !["conversationId", "action", "evidence"].includes(k))) throw fault("INVALID_CONTROL");
    res.json(await store.control(req.body.conversationId, req.body.action, req.body.evidence));
  });
  app.post("/ops/process-one", async (req, res) => res.json(await processOne(store, broker, config)));
  app.post("/ops/prune", async (req, res) => res.json(await store.prune()));
  app.get("/ops/status", async (req, res) => {
    const counts = (await pool.query("SELECT status,count(*)::integer AS count FROM nbd_ai.inbox GROUP BY status")).rows;
    res.json({ counts, mode: "dry-run", inferenceBudget: 0, messagingBudget: 0 });
  });
  app.get("/ops/inbox", async (req, res) => {
    const messages = await store.tx(async db => {
      const rows = (await db.query(`SELECT e.*,c.channel,c.state,c.support_consent FROM nbd_ai.inbox e
        JOIN nbd_ai.conversations c ON c.id=e.conversation_id WHERE e.expires_at>now()
        ORDER BY e.sequence DESC LIMIT 20`)).rows;
      await store.audit(db, "INBOX_REVIEWED", "operator");
      return rows.map(e => ({ eventId: e.id, conversationId: e.conversation_id, channel: e.channel,
        state: e.state, supportConsent: e.support_consent, status: e.status,
        text: e.ciphertext ? unseal(config, e.ciphertext, e.id).text : null, sendAllowed: false }));
    });
    res.json({ messages, mode: "dry-run" });
  });
  app.get("/ops/audit", async (req, res) => {
    res.json({ events: (await pool.query("SELECT * FROM nbd_ai.audit ORDER BY id DESC LIMIT 100")).rows });
  });
  app.get("/ops/drafts", async (req, res) => {
    const drafts = await store.tx(async db => {
      const rows = (await db.query(`SELECT d.*,c.state FROM nbd_ai.drafts d JOIN nbd_ai.conversations c ON c.id=d.conversation_id
        JOIN nbd_ai.inbox e ON e.id=d.event_id WHERE e.expires_at>now() ORDER BY d.created_at DESC LIMIT 20`)).rows;
      await store.audit(db, "DRAFTS_REVIEWED", "operator");
      return rows.map(d => ({ eventId: d.event_id, conversationId: d.conversation_id, conversationState: d.state,
        draft: unseal(config, d.ciphertext, d.event_id), sendAllowed: false }));
    });
    res.json({ drafts, mode: "dry-run" });
  });
  // Website prototype accepts operator-authenticated synthetic events only. No public customer session route.
  app.post("/test/website", ops, express.json({ limit: "16kb" }), async (req, res) => {
    const b = req.body;
    if (!b || Object.keys(b).some(k => !["accountId", "subjectId", "messageId", "text", "timestamp"].includes(k))) throw fault("INVALID_TEST_EVENT");
    const e = event(config, "website", b.accountId, b.subjectId, b.messageId, b.text, b.timestamp);
    res.json({ ...(await store.ingest(e ? [e] : [])), mode: "dry-run" });
  });
  for (const extend of extensions) extend({ app, store, broker, config, pool });
  app.use((req, res) => res.status(404).json({ code: "NOT_FOUND" }));
  app.use((err, req, res, next) => {
    const status = err.status === 413 ? 413 : err.type === "entity.parse.failed" ? 400 :
      Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 503;
    if ([429, 503].includes(status)) res.set("Retry-After", "5");
    const code = err.type === "entity.parse.failed" ? "INVALID_JSON" : status === 413 ? "BODY_TOO_LARGE" :
      /^[A-Z_]{1,64}$/.test(err.code || "") ? err.code : "TEMPORARILY_UNAVAILABLE";
    res.status(status).json({ code });
  });
  return { app, store, broker };
}
module.exports = { createApp };
