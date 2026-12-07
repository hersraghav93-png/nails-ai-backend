"use strict";

const { fault } = require("./config.cjs");
const { identity } = require("./security.cjs");
const OBJECTS = { whatsapp: "whatsapp_business_account", instagram: "instagram", messenger: "page" };
function id(value) {
  if (typeof value !== "string" || !/^[\w.:=+\/-]{1,256}$/.test(value)) throw fault("INVALID_EVENT_ID");
  return value;
}
function event(config, channel, accountId, subjectId, messageId, text, time, echo = false, now = Date.now()) {
  id(accountId); id(subjectId); id(messageId);
  const bindings = config.testBindings.filter(b => b.channel === channel && b.accountId === accountId);
  if (!bindings.length) throw fault("UNAPPROVED_TEST_ACCOUNT", 403);
  if (!bindings.some(b => b.subjectId === subjectId)) return null;
  if (typeof text !== "string" || text.length > 4000) throw fault("INVALID_MESSAGE");
  const timestamp = Number(time);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now + 300000) throw fault("INVALID_TIMESTAMP");
  const clean = text.trim().toLowerCase().replace(/[.!?।]+$/u, "").trim();
  const stopped = /^(stop|unsubscribe|opt out|stop messages|stop messaging|do not message me|don't message me|no more messages|band karo|message band karo|messages band karo|बंद करो|रोकें|मैसेज बंद करो|संदेश बंद करो)$/u.test(clean);
  const human = /^(human|agent|talk to divya|talk to a human|team se baat|divya se baat|mujhe divya se baat karni hai|टीम से बात|इंसान|एजेंट)$/u.test(clean);
  const kind = stopped ? "stop" : echo || human ? "human" : text ? "text" : "unsupported";
  return { id: identity(config, "event", channel, accountId, messageId),
    conversationId: identity(config, "conversation", channel, accountId, subjectId), channel, kind, text,
    providerAt: new Date(timestamp).toISOString(), customerInitiated: !echo, route: { accountId, subjectId } };
}
function normalize(config, channel, payload, now = Date.now()) {
  if (OBJECTS[channel] !== payload?.object || !Array.isArray(payload.entry)) throw fault("INVALID_META_OBJECT");
  if (payload.entry.length > 100) throw fault("BATCH_TOO_LARGE", 413);
  const results = [];
  const add = value => { if (value) results.push(value); if (results.length > 100) throw fault("BATCH_TOO_LARGE", 413); };
  for (const entry of payload.entry) {
    id(entry.id);
    if (channel === "whatsapp") {
      if (config.meta?.whatsapp?.businessAccountId && entry.id !== config.meta.whatsapp.businessAccountId) throw fault("UNAPPROVED_TEST_BUSINESS", 403);
      if (!Array.isArray(entry.changes) || entry.changes.length > 100) throw fault("INVALID_CHANGES");
      for (const change of entry.changes) {
        if (change.field !== "messages") continue;
        const value = change.value;
        if (!value || !Array.isArray(value.messages || [])) throw fault("INVALID_MESSAGES");
        const account = value.metadata?.phone_number_id;
        if (!config.testBindings.some(b => b.channel === channel && b.accountId === account)) throw fault("UNAPPROVED_TEST_ACCOUNT", 403);
        if ((value.messages || []).length > 100) throw fault("BATCH_TOO_LARGE", 413);
        for (const m of value.messages || []) add(event(config, channel, account, m.from, m.id,
          m.type === "text" ? m.text?.body : "", Number(m.timestamp) * 1000, false, now));
      }
    } else {
      if (!config.testBindings.some(b => b.channel === channel && b.accountId === entry.id)) throw fault("UNAPPROVED_TEST_ACCOUNT", 403);
      if (!Array.isArray(entry.messaging || []) || (entry.messaging || []).length > 100) throw fault("INVALID_MESSAGES");
      for (const m of entry.messaging || []) {
        if (!m.message) continue; // delivery/read/postback events cannot create agent prompts
        const echo = m.message.is_echo === true;
        if ((echo ? m.sender?.id : m.recipient?.id) !== entry.id) throw fault("ACCOUNT_MISMATCH", 403);
        add(event(config, channel, entry.id, echo ? m.recipient?.id : m.sender?.id, m.message.mid,
          typeof m.message.text === "string" ? m.message.text : "", m.timestamp, echo, now));
      }
    }
  }
  return results;
}
module.exports = { normalize, event };
