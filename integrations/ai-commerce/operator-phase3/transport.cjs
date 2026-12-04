"use strict";
const crypto = require("node:crypto");
const { fault } = require("../config.cjs");
const TEST = Object.freeze({ appId: "3554620398049239", wabaId: "1662536298655967", phoneId: "1415796158291311", recipient: "917307622189", version: "v25.0" });
const ENDPOINT = `https://graph.facebook.com/${TEST.version}/${TEST.phoneId}/messages`;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function approvalClaims({ outboxId, text, nonce, issuedAt = Date.now(), expiresAt = issuedAt + 120000, policyVerifiedAt, policyEvidence }) {
  return { type: "nbd-one-whatsapp-test-reply-v1", ...TEST, outboxId, textHash: hash(text), nonce, issuedAt, expiresAt,
    policy: { customerInitiated: true, freeFormWithin24h: true, testNumber: true, zeroCostConfirmed: true, verifiedAt: policyVerifiedAt, evidence: policyEvidence } };
}
// This helper belongs in an OWNER-controlled local approval prompt only. The
// runtime receives the PUBLIC verification key; never provide it a private key.
function signApproval(claims, ownerPrivateKey) {
  const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return body + "." + crypto.sign(null, Buffer.from(body), ownerPrivateKey).toString("base64url");
}
function verifyApproval(token, { publicKey, outboxId, text, now = Date.now() }) {
  try {
    if (typeof token !== "string" || token.length > 4096 || !publicKey) throw Error();
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra !== undefined || !crypto.verify(null, Buffer.from(body), publicKey, Buffer.from(signature, "base64url"))) throw Error();
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    const keys = ["type", ...Object.keys(TEST), "outboxId", "textHash", "nonce", "issuedAt", "expiresAt", "policy"].sort();
    if (JSON.stringify(Object.keys(c).sort()) !== JSON.stringify(keys)) throw Error();
    if (c.type !== "nbd-one-whatsapp-test-reply-v1" || Object.entries(TEST).some(([k,v]) => c[k] !== v) || c.outboxId !== outboxId || c.textHash !== hash(text) || !/^[a-f0-9]{64}$/.test(c.nonce)) throw Error();
    if (![c.issuedAt,c.expiresAt].every(Number.isSafeInteger) || c.issuedAt > now + 5000 || c.issuedAt < now - 300000 || c.expiresAt <= now || c.expiresAt > c.issuedAt + 300000) throw Error();
    const p = c.policy;
    if (!p || JSON.stringify(Object.keys(p).sort()) !== JSON.stringify(["customerInitiated","freeFormWithin24h","testNumber","zeroCostConfirmed","verifiedAt","evidence"].sort()) ||
        ![p.customerInitiated,p.freeFormWithin24h,p.testNumber,p.zeroCostConfirmed].every(v => v === true) ||
        !Number.isSafeInteger(p.verifiedAt) || p.verifiedAt > now + 5000 || p.verifiedAt < now - 86400000 ||
        typeof p.evidence !== "string" || !/^https:\/\/(developers\.facebook\.com|business\.whatsapp\.com)\//.test(p.evidence) || p.evidence.length > 500) throw Error();
    return c;
  } catch { throw fault("CONCRETE_OWNER_TEST_APPROVAL_REQUIRED", 403); }
}
class WhatsAppTestTransport {
  constructor({ activationProvider = async () => false, tokenProvider, approvalPublicKey, fetcher = fetch } = {}) {
    this.activationProvider = activationProvider; this.tokenProvider = tokenProvider; this.approvalPublicKey=approvalPublicKey; this.fetcher = fetcher;
  }
  async send({ target, text, outboxId, ownerApproval, authorize }) {
    // No environment boolean, URL parameter, model output or browser endpoint
    // can activate this. The separate server wiring supplies activationProvider.
    if (await this.activationProvider() !== "OWNER_APPROVED_SINGLE_TEST_REPLY") throw fault("LIVE_TEST_TRANSPORT_DISABLED", 403);
    if (target?.channel !== "whatsapp" || target.accountId !== TEST.phoneId || target.subjectId !== TEST.recipient ||
        typeof text !== "string" || !text.length || text.length > 4096) throw fault("TEST_TRANSPORT_BINDING_REJECTED", 403);
    verifyApproval(ownerApproval,{publicKey:this.approvalPublicKey,outboxId,text});
    if (typeof authorize !== "function" || typeof this.tokenProvider !== "function") throw fault("TEST_TRANSPORT_NOT_PROVISIONED", 403);
    // The secret provider is invoked only AFTER separate activation, approval,
    // durable reservation and current policy checks. Never reads personal OAuth.
    await authorize();
    const credentials = await this.tokenProvider();
    if (!credentials || credentials.provenance !== "fresh-owner-provisioned-test-token" || credentials.appId !== TEST.appId ||
        credentials.phoneId !== TEST.phoneId || !Array.isArray(credentials.scopes) || !credentials.scopes.includes("whatsapp_business_messaging") ||
        typeof credentials.accessToken !== "string" || credentials.accessToken.length < 20 || !Number.isSafeInteger(credentials.expiresAt) || credentials.expiresAt <= Date.now() + 30000) throw fault("FRESH_TEST_TOKEN_REQUIRED", 403);
    await authorize(); // STOP/takeover/kill during secret retrieval still wins.
    verifyApproval(ownerApproval,{publicKey:this.approvalPublicKey,outboxId,text});
    const payload = { messaging_product: "whatsapp", recipient_type: "individual", to: TEST.recipient,
      type: "text", text: { preview_url: false, body: text } };
    try {
      const response = await this.fetcher(ENDPOINT, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: "Bearer " + credentials.accessToken, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      // Never echo the provider body: it may contain tokens, identifiers or user data.
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        return { status: [400,401,403,404,422].includes(response.status) ? "failed" : "unknown", code: "META_HTTP_" + response.status };
      }
      const reader = response.body.getReader(); let length = 0; const parts = [];
      try { while (true) { const part = await reader.read(); if (part.done) break; length += part.value.length; if (length > 16384) return { status: "unknown", code: "META_RESPONSE_TOO_LARGE" }; parts.push(Buffer.from(part.value)); } }
      finally { await reader.cancel().catch(() => {}); }
      const data = JSON.parse(Buffer.concat(parts).toString("utf8"));
      const providerId = data.messages?.[0]?.id;
      if (data.messaging_product !== "whatsapp" || typeof providerId !== "string" || !/^wamid\.[\w+/=-]{1,250}$/.test(providerId)) return { status: "unknown", code: "META_RECEIPT_MISSING" };
      return { status: "accepted", providerId };
    } catch { return { status: "unknown", code: "META_OUTCOME_UNKNOWN" }; }
  }
}
module.exports = { TEST, ENDPOINT, hash, approvalClaims, signApproval, verifyApproval, WhatsAppTestTransport };
