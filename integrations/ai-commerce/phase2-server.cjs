"use strict";
const { Pool } = require("pg");
const { loadConfig, localDatabase } = require("./config.cjs");
const { createPhase2App } = require("./phase2-app.cjs");
async function start() {
  const config = loadConfig();
  const pool = new Pool({ connectionString: localDatabase(process.env.NBD_AI_DATABASE_URL), max: 4, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  pool.on("error", () => console.error("NBD_AI_DATABASE_UNAVAILABLE"));
  await pool.query("SELECT id FROM nbd_ai.controls WHERE id=true");
  const { app } = createPhase2App({ pool, config, marketing: { webhookSecret: process.env.NBD_AI_RESEND_WEBHOOK_SECRET || "" } });
  const server = app.listen(8848, "127.0.0.1", () => console.log("NBD Phase 2 local dry-run; paid inference, sends and campaigns disabled"));
  const stop = () => server.close(() => pool.end());
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  return { server, pool };
}
if (require.main === module) start().catch(() => { console.error("NBD_AI_PHASE2_LOCAL_START_FAILED"); process.exitCode = 1; });
module.exports = { start };
