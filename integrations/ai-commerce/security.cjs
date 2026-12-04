"use strict";

const crypto = require("node:crypto");
const { equal, fault } = require("./config.cjs");

function identity(config, ...parts) {
  return crypto.createHmac("sha256", config.identityKey).update(JSON.stringify(parts)).digest("hex");
}
function verifyMeta(raw, header, appSecret) {
  return Buffer.isBuffer(raw) && typeof header === "string" && /^sha256=[a-f0-9]{64}$/.test(header) &&
    equal(header, "sha256=" + crypto.createHmac("sha256", appSecret).update(raw).digest("hex"));
}
function seal(config, value, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", config.dataKey, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(JSON.stringify(value), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}
function unseal(config, value, context) {
  const data = Buffer.from(value, "base64");
  if (data.length < 30) throw fault("INVALID_ENCRYPTED_PAYLOAD");
  const cipher = crypto.createDecipheriv("aes-256-gcm", config.dataKey, data.subarray(0, 12), { authTagLength: 16 });
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString("utf8"));
}
function mintCapability(config, { conversationId, version, eventId, leaseId }, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ typ: "nbd-tool", c: conversationId, v: version, e: eventId, l: leaseId,
    iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 300 })).toString("base64url");
  return body + "." + crypto.createHmac("sha256", config.toolKey).update(body).digest("base64url");
}
function readCapability(config, token, now = Date.now()) {
  if (typeof token !== "string" || token.length > 2048) throw fault("INVALID_CAPABILITY", 401);
  const [body, sig, extra] = token.split(".");
  const expected = crypto.createHmac("sha256", config.toolKey).update(body || "").digest("base64url");
  if (!sig || extra !== undefined || !equal(sig, expected)) throw fault("INVALID_CAPABILITY", 401);
  let c;
  try { c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { throw fault("INVALID_CAPABILITY", 401); }
  const seconds = Math.floor(now / 1000);
  if (c.typ !== "nbd-tool" || !/^[a-f0-9]{64}$/.test(c.c) || !/^[a-f0-9]{64}$/.test(c.e) ||
      !/^[a-f0-9-]{36}$/.test(c.l) || !Number.isSafeInteger(c.v) || c.v < 1 || !Number.isSafeInteger(c.exp) || !Number.isSafeInteger(c.iat) ||
      c.iat > seconds + 10 || c.exp <= seconds || c.exp > seconds + 300 || c.exp - c.iat !== 300) throw fault("INVALID_CAPABILITY", 401);
  return c;
}
module.exports = { identity, verifyMeta, seal, unseal, mintCapability, readCapability };
