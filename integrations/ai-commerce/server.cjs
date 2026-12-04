"use strict";

const { Pool } = require("pg");
const { loadConfig, localDatabase } = require("./config.cjs");
const { createApp } = require("./app.cjs");

async function start() {
  const config = loadConfig();
  const connectionString = localDatabase(process.env.NBD_AI_DATABASE_URL);
  const pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  pool.on("error", () => console.error("NBD_AI_DATABASE_UNAVAILABLE"));
  // Schema setup is an explicit local test operation; never migrates on startup.
  await pool.query("SELECT 1 FROM nbd_ai.conversations LIMIT 0");
  const { app } = createApp({ pool, config });
  const server = app.listen(8848, "127.0.0.1", () => console.log("NBD AI Commerce: http://127.0.0.1:8848 (dry-run; inference and sending disabled)"));
  const stop = () => server.close(() => pool.end());
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  return { server, pool };
}
if (require.main === module) start().catch(() => { console.error("NBD_AI_LOCAL_START_FAILED: check local test configuration and schema"); process.exitCode = 1; });
module.exports = { start };
