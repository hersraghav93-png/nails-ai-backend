"use strict";

const crypto = require("node:crypto");
const CHANNELS = Object.freeze(["whatsapp", "instagram", "messenger", "website"]);

function fault(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}
function equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function secret(value) {
  if (typeof value !== "string" || value.length < 32) throw fault("SECRET_REQUIRED");
  return value;
}
function loopbackUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw fault("LOOPBACK_URL_REQUIRED");
  }
  return url.origin;
}
function localDatabase(value) {
  const url = new URL(value);
  if (!/^(postgres|postgresql):$/.test(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !/^\/(nbd_ai_test[\w-]*|checkout_\d+)$/.test(url.pathname)) throw fault("LOCAL_TEST_DATABASE_REQUIRED");
  return value;
}
function validate(config) {
  if (config.mode !== "dry-run") throw fault("LIVE_MODE_NOT_IMPLEMENTED");
  for (const key of ["identityKey", "toolKey", "opsKey"]) secret(config[key]);
  if (new Set([config.identityKey, config.toolKey, config.opsKey]).size !== 3) throw fault("SEPARATE_KEYS_REQUIRED");
  if (!Buffer.isBuffer(config.dataKey) || config.dataKey.length !== 32) throw fault("DATA_KEY_REQUIRED");
  if (!Array.isArray(config.testBindings) || !config.testBindings.length || config.testBindings.length > 100) throw fault("TEST_BINDINGS_REQUIRED");
  for (const binding of config.testBindings) {
    if (!CHANNELS.includes(binding.channel) || ![binding.accountId, binding.subjectId].every(x =>
      typeof x === "string" && /^[\w.-]{1,128}$/.test(x) && x !== "*")) throw fault("INVALID_TEST_BINDING");
    if (binding.channel !== "website") {
      secret(config.meta?.[binding.channel]?.appSecret);
      secret(config.meta?.[binding.channel]?.verifyToken);
    }
  }
  const backend = new URL(config.backendOrigin);
  if (!(["https://nails-ai-backend.onrender.com","https://nailsbydivya-staging-api.onrender.com"].includes(backend.origin) && backend.pathname === "/" && !backend.search && !backend.hash && !backend.username && !backend.password)) {
    config.backendOrigin = loopbackUrl(config.backendOrigin);
  } else config.backendOrigin = backend.origin;
  return config;
}
function loadConfig(env = process.env) {
  // Deliberately never loads .env, existing CONFIG, Hermes auth, or DATABASE_URL.
  if (env.NODE_ENV === "production") throw fault("PHASE1_PRODUCTION_FORBIDDEN");
  return validate({
    mode: env.NBD_AI_MODE || "dry-run",
    identityKey: env.NBD_AI_IDENTITY_KEY, toolKey: env.NBD_AI_TOOL_KEY, opsKey: env.NBD_AI_OPS_KEY,
    dataKey: Buffer.from(env.NBD_AI_DATA_KEY || "", "base64"),
    backendOrigin: env.NBD_AI_BACKEND_ORIGIN || "https://nails-ai-backend.onrender.com",
    testBindings: JSON.parse(env.NBD_AI_TEST_BINDINGS || "[]"),
    meta: Object.fromEntries(CHANNELS.filter(c => c !== "website").map(channel => [channel, {
      appSecret: env[`NBD_AI_${channel.toUpperCase()}_APP_SECRET`],
      verifyToken: env[`NBD_AI_${channel.toUpperCase()}_VERIFY_TOKEN`],
    }])),
  });
}
module.exports = { CHANNELS, fault, equal, loopbackUrl, localDatabase, validate, loadConfig };
