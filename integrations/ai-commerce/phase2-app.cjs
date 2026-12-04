"use strict";

const express = require("express");
const { createApp } = require("./app.cjs");
const { equal, fault } = require("./config.cjs");
const { verifyMeta } = require("./security.cjs");
const { Outbound } = require("./outbound.cjs");
const { WebsiteEvents } = require("./website-events.cjs");
const { EmailMarketing } = require("./email-marketing.cjs");
const { metaDelivery } = require("./delivery.cjs");

const DISCLOSURES = Object.freeze({
  tracking: "Use my shopping activity to prepare relevant Nails by Divya follow-ups. Optional; I can withdraw this permission.",
  marketing: "Send me optional Nails by Divya product updates and shopping reminders, at most once a day. I can unsubscribe at any time.",
  followup: "Contact me about the specific follow-up I request. I can withdraw this permission.",
});
function createPhase2App(options) {
  let services;
  const extend = ({ app, store, broker, config }) => {
    const outbound = new Outbound(store, config), website = new WebsiteEvents(store, config), marketing = new EmailMarketing(store, config, options.marketing);
    services = { outbound, website, marketing };
    const ops = (req, res, next) => equal(req.headers.authorization, "Bearer " + config.opsKey) ? next() : next(fault("UNAUTHORIZED", 401));
    const token = req => /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    const websiteOrigin = (req, res, next) => {
      const origins = options.websiteOrigins || ["https://nailsbydivya.store", "https://www.nailsbydivya.store"];
      if (!origins.includes(req.headers.origin)) return next(fault("WEBSITE_ORIGIN_REJECTED", 403));
      res.set({ "Access-Control-Allow-Origin": req.headers.origin, Vary: "Origin" }); next();
    };
    app.options(/^\/p2\/website\//, websiteOrigin, (req, res) => res.set({ "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Authorization, Content-Type" }).sendStatus(204));
    app.use("/p2/website", websiteOrigin);
    async function verified(req) {
      if (!options.verifyCustomerToken) throw fault("WEBSITE_IDENTITY_EXCHANGE_NOT_CONNECTED", 503);
      const proof = await options.verifyCustomerToken(token(req));
      if (proof?.verified !== true || proof.role !== "customer") throw fault("VERIFIED_CUSTOMER_REQUIRED", 401);
      return proof;
    }
    app.post("/p2/website/session", async (req, res) => res.json(await website.session(await verified(req))));
    app.post("/p2/website/consent", express.json({ limit: "4kb" }), async (req, res) => {
      const b = req.body;
      if (!b || Object.keys(b).some(k => !["purpose", "granted", "disclosureVersion"].includes(k)) || !Object.hasOwn(DISCLOSURES, b.purpose) || b.disclosureVersion !== "nbd-ai-commerce-v1") throw fault("INVALID_WEBSITE_CONSENT");
      res.json(await website.consent(token(req), b.purpose, b.granted, b.disclosureVersion + ":" + DISCLOSURES[b.purpose]));
    });
    app.post("/p2/website/events", express.json({ limit: "8kb" }), async (req, res) => res.json(await website.record(token(req), req.body, { verifyEntity: options.verifyWebsiteEntity })));
    app.post("/p2/email/request-opt-in", websiteOrigin, async (req, res) => {
      const proof = await verified(req);
      if (proof.emailVerified !== true) throw fault("VERIFIED_EMAIL_REQUIRED", 403);
      const session = await website.session(proof);
      const result = await marketing.requestOptIn(session.subjectId, proof.email, "Explicit email confirmation request after nbd-ai-commerce-v1 consent");
      // Tokens remain server-side. No confirmation message is sent in Phase 2.
      res.json({ status: "confirmation_prepared", contactId: result.contactId, delivery: "disabled" });
    });
    const page = kind => (req, res) => {
      res.set({ "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", "X-Frame-Options": "DENY" });
      const valid = /^[A-Za-z0-9_-]{43}$/.test(req.params.token);
      const title = kind === "unsubscribe" ? "Unsubscribe from Nails by Divya updates" : "Confirm Nails by Divya email updates";
      res.type("html").send(`<!doctype html><html lang="en"><head><meta name="robots" content="noindex,nofollow"><title>${title}</title></head><body><h1>${title}</h1>${valid ? `<form method="post"><button type="submit">${kind === "unsubscribe" ? "Unsubscribe" : "Confirm email updates"}</button></form>` : "<p>This request has been recorded.</p>"}</body></html>`);
    };
    app.get("/p2/email/unsubscribe/:token", page("unsubscribe"));
    app.post("/p2/email/unsubscribe/:token", express.urlencoded({ extended: false, limit: "2kb" }), async (req, res) => res.json(await marketing.unsubscribe(req.params.token)));
    app.get("/p2/email/confirm/:token", page("confirm"));
    app.post("/p2/email/confirm/:token", async (req, res) => res.json(await marketing.confirm(req.params.token)));
    app.post("/p2/email/webhook", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
      if (!marketing.settings.webhookSecret) throw fault("RESEND_MARKETING_WEBHOOK_UNCONFIGURED", 503);
      res.json(await marketing.webhook(req.body, req.headers));
    });
    app.post("/p2/meta-delivery/:channel", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
      const channel = req.params.channel, secret = config.meta?.[channel]?.appSecret;
      if (!["whatsapp", "instagram", "messenger"].includes(channel) || !secret) throw fault("CHANNEL_NOT_CONFIGURED", 404);
      if (!verifyMeta(req.body, req.headers["x-hub-signature-256"], secret)) throw fault("INVALID_SIGNATURE", 401);
      let body; try { body = JSON.parse(req.body.toString("utf8")); } catch { throw fault("INVALID_JSON"); }
      res.json({ status: "recorded", ...(await metaDelivery(body, channel, outbound, config)), sending: "disabled" });
    });
    app.post("/ops/p2/kill", ops, express.json({ limit: "2kb" }), async (req, res) => res.json(await outbound.kill(req.body?.reason)));
    app.post("/ops/p2/prune", ops, async (req, res) => res.json(await website.prune()));
    app.get("/ops/p2/outbox/:id", ops, async (req, res) => {
      if (!/^[a-f0-9-]{36}$/.test(req.params.id)) throw fault("INVALID_OUTBOX_ID");
      res.json(await outbound.preview(req.params.id));
    });
    app.post("/ops/p2/inference", ops, (req, res) => { throw fault("LIVE_INFERENCE_NOT_APPROVED", 403); });
    app.get("/ops/p2/status", ops, async (req, res) => res.json({ controls: (await store.pool.query("SELECT * FROM nbd_ai.controls")).rows[0],
      runtime: "appcontainer-stdio", paidInference: "disabled", outbound: "disabled", marketing: "review_only" }));
  };
  const base = createApp({ ...options, extensions: [extend, ...(options.extensions || [])], onVerifiedEvents: async events => {
    for (const e of events) await services.outbound.bindRoute(e);
    if (options.onVerifiedEvents) await options.onVerifiedEvents(events);
  }, onVerifiedPayload: async (body, channel) => {
    const result = await metaDelivery(body, channel, services.outbound, options.config);
    if (options.onVerifiedPayload) await options.onVerifiedPayload(body, channel);
    return result;
  } });
  return { ...base, ...services };
}
module.exports = { createPhase2App, DISCLOSURES };
