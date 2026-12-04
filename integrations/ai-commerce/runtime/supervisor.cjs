"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const readline = require("node:readline");
const net = require("node:net");
const { build } = require("./build.cjs");

async function runSandbox(request, { deniedPaths = [], onProviderRequest, timeoutMs = 50000 } = {}) {
  const runtime = build();
  const home = fs.mkdtempSync(path.join(runtime.runs, "run-"));
  let networkConnections = 0;
  const canary = net.createServer(socket => { networkConnections++; socket.end(); });
  await new Promise((resolve, reject) => canary.once("error", reject).listen(0, "127.0.0.1", resolve));
  const env = Object.fromEntries(["SystemRoot", "WINDIR", "PATH", "TEMP", "TMP"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  const child = spawn("C:/Python315/python.exe", ["-I", "-S", path.join(__dirname, "win_sandbox.py")], { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => {});
  child.stdin.write(JSON.stringify({ cache: runtime.cache, home, worker: runtime.workerPath,
    request: { ...request, probePort: canary.address().port }, denied_paths: deniedPaths }) + "\n");
  const result = { runtime, isolation: null, action: null, requests: 0 };
  let failed = false, exitCode, providerError;
  const exited = new Promise(resolve => { child.once("exit", code => { exitCode = code; resolve(); }); });
  const timer = setTimeout(() => { failed = true; child.kill(); }, timeoutMs);
  child.stderr.resume();
  try {
    for await (const line of readline.createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      if (line.length > 131072) throw new Error("SANDBOX_PROTOCOL_LIMIT");
      const message = JSON.parse(line);
      if (message.type === "isolation") result.isolation = message;
      else if (message.type === "runtime_stage") result.stage = message.stage;
      else if (message.type === "runtime_diagnostic") result.diagnostic = message.frames;
      else if (message.type === "runtime_inventory") {
        if (message.tools?.length !== 0 || message.memoryEnabled !== false || message.isolatedProfile !== true) throw new Error("HERMES_INVENTORY_REJECTED");
        result.inventory = message;
      } else if (message.type === "provider_request") {
        if (++result.requests > 1 || !onProviderRequest) throw new Error("PROVIDER_REQUEST_NOT_ALLOWED");
        try {
          const response = await onProviderRequest(message.request);
          child.stdin.write(JSON.stringify({ type: "provider_response", response }) + "\n");
        } catch (e) {
          providerError = e;
          child.stdin.write(JSON.stringify({ type: "provider_error", code: "PROVIDER_NOT_AVAILABLE" }) + "\n");
        }
      } else if (message.type === "action") result.action = message.action;
      else if (providerError) continue;
      else throw new Error((message.code || "SANDBOX_PROTOCOL_REJECTED") + ":" + JSON.stringify({ stage: message.stage || result.stage,
        exception: message.exception, missingModule: message.missingModule, diagnostic: result.diagnostic }));
    }
    await exited;
    if (providerError) throw providerError;
    if (failed || exitCode !== 0 || !result.isolation) throw new Error("SANDBOX_EXECUTION_FAILED");
    if (networkConnections || !result.isolation.networkDenied || !result.isolation.childProcessDenied || result.isolation.credentialVariablesPresent ||
        result.isolation.filesystemDenied.some(x => !x)) throw new Error("SANDBOX_ISOLATION_FAILED:" + JSON.stringify(result.isolation));
    return result;
  } finally {
    clearTimeout(timer); child.stdin.end(); child.kill();
    await new Promise(resolve => canary.close(resolve));
    // Check the resolved target before removing this invocation's disposable home.
    const actual = fs.realpathSync(home), root = fs.realpathSync(runtime.runs);
    if (path.dirname(actual) !== root || !path.basename(actual).startsWith("run-")) throw new Error("UNSAFE_SANDBOX_CLEANUP");
    fs.rmSync(actual, { recursive: true, force: true, maxRetries: 5 });
  }
}
module.exports = { runSandbox };
