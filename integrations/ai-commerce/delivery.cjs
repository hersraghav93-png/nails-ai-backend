"use strict";
const { fault } = require("./config.cjs");
const { identity } = require("./security.cjs");

async function metaDelivery(body, channel, outbound, config) {
  const object = { whatsapp: "whatsapp_business_account", instagram: "instagram", messenger: "page" }[channel];
  if (body?.object !== object || !Array.isArray(body.entry) || body.entry.length > 100) throw fault("INVALID_META_OBJECT");
  const receipts = [];
  const add = receipt => { receipts.push(receipt); if (receipts.length > 100) throw fault("DELIVERY_BATCH_TOO_LARGE", 413); };
  for (const entry of body.entry) {
    if (channel === "whatsapp") {
      for (const change of entry.changes || []) {
        const accountId = change.value?.metadata?.phone_number_id;
        if (!config.testBindings.some(b => b.channel === channel && b.accountId === accountId)) throw fault("UNAPPROVED_TEST_ACCOUNT", 403);
        for (const s of change.value?.statuses || []) {
          const status = { sent: "accepted", delivered: "delivered", read: "read", failed: "failed" }[s.status];
          if (!status) continue;
          if (!Number.isFinite(Number(s.timestamp)) || !s.id || !s.recipient_id) throw fault("INVALID_DELIVERY_EVENT");
          add({ channel, accountId, subjectId: s.recipient_id, providerId: s.id, eventId: `${s.id}:${s.status}:${s.timestamp}`,
            status, timestamp: new Date(Number(s.timestamp) * 1000).toISOString() });
        }
      }
    } else {
      const accountId = entry.id;
      if (!config.testBindings.some(b => b.channel === channel && b.accountId === accountId)) throw fault("UNAPPROVED_TEST_ACCOUNT", 403);
      for (const m of entry.messaging || []) {
        if (!m.delivery && !m.read) continue;
        if (m.recipient?.id !== accountId || typeof m.sender?.id !== "string") throw fault("DELIVERY_ACCOUNT_MISMATCH", 403);
        const subjectId = m.sender.id, stamp = m.delivery?.watermark || m.read?.watermark || m.timestamp;
        if (!Number.isFinite(Number(stamp))) throw fault("INVALID_DELIVERY_EVENT");
        const timestamp = new Date(Number(stamp)).toISOString();
        const mids = m.delivery?.mids || m.read?.mids || (m.read?.mid ? [m.read.mid] : []);
        if (!Array.isArray(mids) || mids.length > 100) throw fault("INVALID_DELIVERY_EVENT");
        for (const mid of mids) add({ channel, accountId, subjectId, providerId: mid, eventId: `${mid}:${m.read ? "read" : "delivered"}:${stamp}`,
          status: m.read ? "read" : "delivered", timestamp });
        if (m.read?.watermark && !mids.length) {
          const conversation = identity(config, "conversation", channel, accountId, subjectId);
          const rows = (await outbound.store.pool.query(`SELECT provider_id FROM nbd_ai.outbox WHERE conversation_id=$1
            AND status IN ('accepted','delivered') AND provider_accepted_at<=$2 AND provider_id IS NOT NULL LIMIT 100`, [conversation, timestamp])).rows;
          for (const r of rows) add({ channel, accountId, subjectId, providerId: r.provider_id, eventId: `${r.provider_id}:read:${stamp}`, status: "read", timestamp });
        }
      }
    }
  }
  for (const receipt of receipts) await outbound.delivery(receipt);
  return { processed: receipts.length };
}
module.exports = { metaDelivery };
