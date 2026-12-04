"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const hermes = path.join(os.homedir(), "AppData/Local/hermes");
const runtimeRoot = path.join(os.homedir(), "AppData/Local/NBD-AI-Commerce/phase2");
function command(exe, args) {
  const result = spawnSync(exe, args, { windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 });
  if (result.status !== 0) throw new Error("RUNTIME_BUILD_COMMAND_FAILED:" + path.basename(exe));
  return result.stdout.trim();
}
function build() {
  if (process.platform !== "win32") throw new Error("WINDOWS_APP_CONTAINER_REQUIRED");
  const source = path.join(hermes, "hermes-agent");
  const revision = command("git", ["-C", source, "rev-parse", "HEAD"]);
  const python = path.join(hermes, "tools/python-3.14.9+20261021-win32-x64");
  const packages = path.join(hermes, "installs/d45c70bcb8548b1a/environments/5bd2fb4360454556a73a23ae4d952b22/venv/Lib/site-packages");
  for (const target of [source, python, packages]) if (!fs.statSync(target).isDirectory()) throw new Error("INSTALLED_RUNTIME_MISSING");
  const worker = fs.readFileSync(path.join(__dirname, "worker.py"));
  const fingerprint = crypto.createHash("sha256").update(revision).update(packages).digest("hex").slice(0, 20);
  const cache = path.join(runtimeRoot, "cache-" + fingerprint);
  fs.mkdirSync(path.join(runtimeRoot, "runs"), { recursive: true });
  if (!fs.existsSync(path.join(cache, "manifest.json"))) {
    fs.mkdirSync(cache, { recursive: true });
    fs.cpSync(python, path.join(cache, "python"), { recursive: true, filter: name => !/\.pdb$/.test(name) && !name.includes("__pycache__") });
    fs.cpSync(packages, path.join(cache, "packages"), { recursive: true, dereference: true, filter: name => !name.includes("__pycache__") });
    const archive = path.join(cache, "source.zip");
    command("git", ["-C", source, "archive", "--format=zip", "--output=" + archive, revision]);
    fs.mkdirSync(path.join(cache, "source"), { recursive: true });
    command("tar", ["-xf", archive, "-C", path.join(cache, "source")]);
    fs.unlinkSync(archive);
    // This cache contains only public tracked source and runtime libraries, never personal home/auth files.
    command("icacls", [cache, "/grant:r", "*S-1-15-2-1:(OI)(CI)RX", "/Q"]);
    fs.writeFileSync(path.join(cache, "manifest.json"), JSON.stringify({ revision, fingerprint, authCopied: false, networkCapabilities: [], processLimit: 1, memoryMiB: 1024 }, null, 2));
  }
  const workerHash = crypto.createHash("sha256").update(worker).digest("hex").slice(0, 20);
  fs.mkdirSync(path.join(cache, "workers"), { recursive: true });
  const workerPath = path.join(cache, "workers", "worker-" + workerHash + ".py");
  if (!fs.existsSync(workerPath)) fs.writeFileSync(workerPath, worker);
  return { cache, workerPath, runs: path.join(runtimeRoot, "runs"), revision, fingerprint };
}
if (require.main === module) { try { console.log(JSON.stringify(build())); } catch (e) { console.error(e.message); process.exitCode = 1; } }
module.exports = { build };
