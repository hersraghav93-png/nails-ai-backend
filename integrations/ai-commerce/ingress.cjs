"use strict";

const http = require("node:http");
const { loopbackUrl, equal } = require("./config.cjs");
const { verifyMeta } = require("./security.cjs");
const { verifySvix } = require("./email-marketing.cjs");

function createIngress({ target = "http://127.0.0.1:8848", publicHost = "commerce-test.nailsbydivya.store", meta, resendWebhookSecret = "", fetcher = fetch, enabledChannels = ["whatsapp"], enableEmail = false, observe = () => {} }) {
  const backend = loopbackUrl(target);
  const record = (status, code) => { try { observe({ status, code }); } catch {} };
  return http.createServer(async (req, res) => {
    const finish = (status, code) => {
      record(status, code);
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
      res.end(JSON.stringify({ code }));
    };
    try {
      if (req.headers.host !== publicHost) return finish(421, "INGRESS_HOST_REJECTED");
      const url = new URL(req.url, "https://" + publicHost), path = url.pathname;
      const channel = /^\/meta\/(whatsapp|instagram|messenger)$/.exec(path)?.[1];
      const emailToken = enableEmail && /^\/p2\/email\/(unsubscribe|confirm)\/[A-Za-z0-9_-]{43}$/.test(path);
      const resend = enableEmail && path === "/p2/email/webhook";
      if ((channel && !enabledChannels.includes(channel)) || (!channel && !emailToken && !resend)) return finish(404, "INGRESS_ROUTE_NOT_PUBLIC");
      if (!["GET", "POST"].includes(req.method) || ((channel || resend) && req.method === "GET" && resend)) return finish(405, "INGRESS_METHOD_REJECTED");
      if (channel && !meta?.[channel]?.appSecret) return finish(503, "INGRESS_CHANNEL_UNCONFIGURED");
      if (req.method === "GET" && channel && (url.searchParams.get("hub.mode") !== "subscribe" ||
          !equal(url.searchParams.get("hub.verify_token"), meta[channel].verifyToken))) return finish(403, "VERIFICATION_FAILED");
      const limit = emailToken ? 2048 : 262144;
      const chunks = []; let length = 0;
      for await (const chunk of req) { length += chunk.length; if (length > limit) return finish(413, "INGRESS_BODY_TOO_LARGE"); chunks.push(chunk); }
      const raw = Buffer.concat(chunks);
      if (req.method === "POST" && channel && !verifyMeta(raw, req.headers["x-hub-signature-256"], meta[channel].appSecret)) return finish(401, "INVALID_SIGNATURE");
      if (req.method === "POST" && resend && !verifySvix(raw, req.headers, resendWebhookSecret)) return finish(401, "INVALID_RESEND_SIGNATURE");
      const headers = {};
      for (const key of ["content-type", "x-hub-signature-256", "svix-id", "svix-timestamp", "svix-signature"]) if (req.headers[key]) headers[key] = req.headers[key];
      // Client authorization/cookies/forwarded headers can never cross into operator or customer APIs.
      const response = await fetcher(backend + path + url.search, { method: req.method, headers,
        body: req.method === "POST" ? raw : undefined, redirect: "error", signal: AbortSignal.timeout(10000) });
      const reader = response.body?.getReader(), parts = []; let bytes = 0;
      if (reader) try { while (true) { const part = await reader.read(); if (part.done) break; bytes += part.value.length; if (bytes > 65536) throw new Error("RESPONSE_LIMIT"); parts.push(Buffer.from(part.value)); } }
      finally { await reader.cancel().catch(() => {}); }
      record(response.status, "BACKEND_RESPONSE");
      res.writeHead(response.status, { "Content-Type": response.headers.get("content-type") || "application/json", "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        ...(response.status >= 500 ? { "Retry-After": "5" } : {}) });
      res.end(Buffer.concat(parts)); // Never acknowledge before backend durable acceptance.
    } catch { finish(503, "INGRESS_BACKEND_UNAVAILABLE"); }
  });
}
if (require.main === module) {
  const channels = ["whatsapp", "instagram", "messenger"];
  const meta = Object.fromEntries(channels.map(c => [c, { appSecret: process.env[`NBD_AI_${c.toUpperCase()}_APP_SECRET`], verifyToken: process.env[`NBD_AI_${c.toUpperCase()}_VERIFY_TOKEN`] }]));
  createIngress({ meta, resendWebhookSecret: process.env.NBD_AI_RESEND_WEBHOOK_SECRET }).listen(8850, "127.0.0.1", () => console.log("NBD private ingress guard on 127.0.0.1:8850; no tunnel is started"));
}
module.exports = { createIngress };
