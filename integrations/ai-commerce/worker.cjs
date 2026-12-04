"use strict";

const { mintCapability } = require("./security.cjs");

async function processOne(store, broker, config) {
  const job = await store.claim();
  if (!job) return { status: "idle", mode: "dry-run" };
  try {
    if (!job.canProcess || job.kind !== "text" || new Date(job.expires_at).getTime() <= Date.now() ||
        new Date(job.provider_at).getTime() <= Date.now() - 86400000) return await store.finish(job, null);
    const token = mintCapability(config, { conversationId: job.conversation_id, version: job.conversationVersion, eventId: job.id, leaseId: job.lease_id });
    const sku = job.text.toUpperCase().match(/\b[A-Z]{2,10}-\d{2,8}\b/)?.[0];
    const name = sku ? "product_quote" : /book|appointment|slot/i.test(job.text) ? "booking_request_windows" :
      /service|extension|polish/i.test(job.text) ? "services_list" : "catalogue_search";
    const facts = await broker.call(token, name, sku ? { sku } : {});
    // Phase 1 is deterministic. No customer text is sent to a model, no free-form claims are sent to a channel.
    return await store.finish(job, { disclosure: "Divv is Nails by Divya's AI assistant. A human can help at any time.",
      reviewRequired: true, intent: name, facts, inference: "disabled", outbound: "disabled" });
  } catch {
    await store.fail(job);
    return { status: "retry_or_dead_letter", eventId: job.id, mode: "dry-run" };
  }
}
module.exports = { processOne };
