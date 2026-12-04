"use strict";

const crypto = require("node:crypto");
const { fault } = require("./config.cjs");
const { readCapability, identity } = require("./security.cjs");
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function cost(input, output, price) {
  if (![input, output, price.inputMicroPerMillion, price.outputMicroPerMillion].every(x => Number.isSafeInteger(x) && x >= 0)) throw fault("UNPRICED_MODEL", 403);
  const result = (BigInt(input) * BigInt(price.inputMicroPerMillion) + BigInt(output) * BigInt(price.outputMicroPerMillion) + 999999n) / 1000000n;
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw fault("BUDGET_OVERFLOW", 403);
  return Number(result);
}
class Budget {
  constructor(store, config, policy = {}) {
    this.store = store; this.config = config;
    this.policy = { dailyMicroUsd: 0, maxCallsPerDay: 0, maxRunMicroUsd: 0, maxOutputTokens: 256, maxInputBytes: 24000, prices: {}, ...policy };
    for (const k of ["dailyMicroUsd", "maxCallsPerDay", "maxRunMicroUsd", "maxOutputTokens", "maxInputBytes"])
      if (!Number.isSafeInteger(this.policy[k]) || this.policy[k] < 0) throw fault("INVALID_BUDGET_POLICY");
  }
  async reserve(token, request) {
    const claims = readCapability(this.config, token);
    const p = this.policy, price = p.prices[request.model];
    if (!Object.hasOwn(p.prices, request.model) || !price || !/^gpt-[\w.-]+$/.test(request.model)) throw fault("UNPRICED_MODEL", 403);
    const bytes = Buffer.byteLength(JSON.stringify(request));
    const output = request.max_completion_tokens ?? request.max_tokens;
    const keys = ["model", "messages", "max_tokens", "max_completion_tokens", "temperature", "top_p", "stream", "response_format", "reasoning_effort"];
    if (Object.keys(request).some(k => !keys.includes(k)) || !Array.isArray(request.messages) ||
        !request.messages.every(m => ["system", "developer", "user", "assistant"].includes(m.role) && typeof m.content === "string") ||
        bytes > p.maxInputBytes || !Number.isSafeInteger(output) || output < 1 || output > p.maxOutputTokens ||
        (request.max_tokens !== undefined && request.max_completion_tokens !== undefined) || request.stream) throw fault("INFERENCE_LIMIT_EXCEEDED", 403);
    // Conservative byte bound plus protocol overhead; output includes reasoning tokens. No tools/fallbacks.
    const reserved = cost(bytes + 4096, output, price);
    if (!p.dailyMicroUsd || !p.maxCallsPerDay || reserved > p.maxRunMicroUsd) throw fault("INFERENCE_BUDGET_DISABLED", 403);
    return this.store.tx(async db => {
      await this.store.authorize(db, claims);
      await db.query("SELECT pg_advisory_xact_lock(742910484)");
      if ((await db.query("SELECT inference_killed FROM nbd_ai.controls WHERE id=true FOR UPDATE")).rows[0]?.inference_killed !== false) throw fault("INFERENCE_KILLED", 403);
      const day = (await db.query("SELECT (now() AT TIME ZONE 'UTC')::date::text AS day")).rows[0].day;
      const hash = identity(this.config, "inference_request", request);
      const existing = (await db.query("SELECT id,status FROM nbd_ai.budget_reservations WHERE event_id=$1", [claims.e])).rows[0];
      if (existing) throw fault("INFERENCE_ALREADY_RESERVED", 409);
      await db.query("INSERT INTO nbd_ai.budget_days(day) VALUES($1) ON CONFLICT DO NOTHING", [day]);
      const changed = await db.query(`UPDATE nbd_ai.budget_days SET held_micro_usd=held_micro_usd+$2,calls=calls+1
        WHERE day=$1 AND held_micro_usd+$2 <= $3 AND calls < $4 RETURNING day`, [day, reserved, p.dailyMicroUsd, p.maxCallsPerDay]);
      if (!changed.rowCount) throw fault("DAILY_INFERENCE_BUDGET_EXHAUSTED", 429);
      const id = crypto.randomUUID();
      await db.query(`INSERT INTO nbd_ai.budget_reservations(id,conversation_id,event_id,day,request_digest,pricing_digest,model,reserved_micro_usd)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id, claims.c, claims.e, day, hash, digest(price), request.model, reserved]);
      await this.store.audit(db, "INFERENCE_RESERVED", "worker", claims.c, claims.e);
      return { id, reserved, inputBound: bytes + 4096, outputBound: output, price: { ...price } };
    });
  }
  async settle(reservation, usage) {
    return this.store.tx(async db => {
      await db.query("SELECT pg_advisory_xact_lock(742910484)");
      const row = (await db.query("SELECT * FROM nbd_ai.budget_reservations WHERE id=$1 FOR UPDATE", [reservation.id])).rows[0];
      if (!row || row.status !== "reserved") throw fault("RESERVATION_NOT_SETTLEABLE", 409);
      const valid = usage && Number.isSafeInteger(usage.prompt_tokens) && Number.isSafeInteger(usage.completion_tokens) &&
        usage.prompt_tokens >= 0 && usage.completion_tokens >= 0 && usage.prompt_tokens <= reservation.inputBound && usage.completion_tokens <= reservation.outputBound;
      if (!valid) {
        await db.query("UPDATE nbd_ai.budget_reservations SET status='unknown' WHERE id=$1", [row.id]);
        await db.query("UPDATE nbd_ai.controls SET inference_killed=true,version=version+1 WHERE id=true");
        await this.store.audit(db, "INFERENCE_USAGE_UNKNOWN", "worker", row.conversation_id, row.event_id);
        return { status: "unknown" }; // Retain full reservation; never assume a failed request was free.
      }
      if (digest(reservation.price) !== row.pricing_digest) throw fault("PRICING_CHANGED", 409);
      const actual = cost(usage.prompt_tokens, usage.completion_tokens, reservation.price);
      if (actual > Number(row.reserved_micro_usd)) throw fault("BUDGET_INVARIANT_FAILED", 403);
      await db.query("UPDATE nbd_ai.budget_days SET held_micro_usd=held_micro_usd-$2 WHERE day=$1", [row.day, Number(row.reserved_micro_usd) - actual]);
      await db.query("UPDATE nbd_ai.budget_reservations SET status='settled',actual_micro_usd=$2 WHERE id=$1", [row.id, actual]);
      await this.store.audit(db, "INFERENCE_SETTLED", "worker", row.conversation_id, row.event_id);
      return { status: "settled", actual };
    });
  }
  async postflight(token) {
    const claims = readCapability(this.config, token);
    return this.store.tx(async db => {
      await this.store.authorize(db, claims);
      if ((await db.query("SELECT inference_killed FROM nbd_ai.controls WHERE id=true")).rows[0]?.inference_killed !== false) throw fault("INFERENCE_KILLED", 403);
    });
  }
  async unknown(reservation) {
    await this.store.tx(async db => {
      const row = (await db.query("UPDATE nbd_ai.budget_reservations SET status='unknown' WHERE id=$1 AND status='reserved' RETURNING *", [reservation.id])).rows[0];
      if (row) await this.store.audit(db, "INFERENCE_OUTCOME_UNKNOWN", "worker", row.conversation_id, row.event_id);
    });
  }
}
// Production implementation intentionally unavailable until an authentication route and spending cap are approved.
function liveProvider() { throw fault("LIVE_INFERENCE_NOT_APPROVED", 403); }
module.exports = { Budget, cost, liveProvider };
