#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.DBA_SKIP_SIDECAR_BUILD === "1") {
  process.exit(0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
let release = false;
let explicitTarget = "";

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--release") {
    release = true;
  } else if (arg === "--target" && i + 1 < args.length) {
    explicitTarget = args[++i];
  } else if (arg.startsWith("--target=")) {
    explicitTarget = arg.slice("--target=".length);
  }
}

function detectHostTriple() {
  const out = execFileSync("rustc", ["-vV"], { encoding: "utf8" });
  const match = out.match(/^host:\s*(.+)$/m);
  if (!match) {
    throw new Error("Could not detect Rust host target triple from `rustc -vV`");
  }
  return match[1].trim();
}

const targetTriple = explicitTarget || detectHostTriple();
const isWindows = targetTriple.includes("windows");
const exeExt = isWindows ? ".exe" : "";
const profileDir = release ? "release" : "debug";

const cargoArgs = ["build", "-p", "dba-cli"];
if (release) {
  cargoArgs.push("--release");
}
if (explicitTarget) {
  cargoArgs.push("--target", explicitTarget);
}

console.log(`Building dba-cli (${profileDir}, target=${targetTriple})...`);
execFileSync("cargo", cargoArgs, { cwd: rootDir, stdio: "inherit" });

const builtBinary = explicitTarget
  ? path.join(rootDir, "target", explicitTarget, profileDir, `dba-cli${exeExt}`)
  : path.join(rootDir, "target", profileDir, `dba-cli${exeExt}`);

if (!fs.existsSync(builtBinary)) {
  throw new Error(`Expected built dba-cli binary at ${builtBinary}`);
}

const binariesDir = path.join(rootDir, "src-tauri", "binaries");
fs.mkdirSync(binariesDir, { recursive: true });
const sidecarPath = path.join(binariesDir, `dba-cli-${targetTriple}${exeExt}`);

const srcStat = fs.statSync(builtBinary);
let needsCopy = true;
if (fs.existsSync(sidecarPath)) {
  const dstStat = fs.statSync(sidecarPath);
  if (dstStat.size === srcStat.size && dstStat.mtimeMs >= srcStat.mtimeMs) {
    needsCopy = false;
  }
}

if (needsCopy) {
  fs.copyFileSync(builtBinary, sidecarPath);
}

if (!isWindows) {
  fs.chmodSync(sidecarPath, 0o755);
}

console.log(`Prepared sidecar: ${path.relative(rootDir, sidecarPath)}`);
