import { bundlePlugin } from "@emdash-cms/plugin-cli";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";

const REGISTRY_FILE_LIMIT_BYTES = 128 * 1024;
const directory = resolve(".tmp/registry-bundle");
await rm(directory, { recursive: true, force: true });
const extracted = resolve(directory, "extracted");
await mkdir(extracted, { recursive: true });
const artifact = await bundlePlugin({ dir: resolve("."), outDir: resolve(directory, "build") });
execFileSync("tar", ["-xf", artifact.tarballPath, "-C", extracted]);
const backend = await readFile(resolve(extracted, "backend.js"));
const manifest = JSON.parse(await readFile(resolve(extracted, "manifest.json"), "utf8"));
if (manifest.id !== "dinkus-signifyd") throw new Error(`Unexpected plugin ID: ${manifest.id}`);
const hosts = [...(manifest.allowedHosts ?? [])].sort();
if (hosts.join() !== "api.signifyd.com") throw new Error(`Unexpected allowed hosts: ${hosts.join(", ") || "none"}`);
const requiredRoutes = new Map([
  ["admin", "settings:manage"],
  ["courier/inbox", "plugins:manage"],
  ["webhook/ingest", "plugins:manage"],
  ["decision/read", "plugins:manage"],
]);
for (const [name, permission] of requiredRoutes) {
  const route = manifest.routes.find(item => item.name === name);
  if (!route || route.public || route.permission !== permission) {
    throw new Error(`${name} must be a private route with the ${permission} permission.`);
  }
}
const backendBytes = backend.byteLength;
if (backendBytes >= REGISTRY_FILE_LIMIT_BYTES) {
  throw new Error(`Registry backend is ${backendBytes} bytes; the limit is ${REGISTRY_FILE_LIMIT_BYTES}.`);
}
console.log([
  "registry_bundle=pass",
  `backend_bytes=${backendBytes}`,
  `headroom_bytes=${REGISTRY_FILE_LIMIT_BYTES - backendBytes}`,
  `backend_sha256=${createHash("sha256").update(backend).digest("hex")}`,
].join(" "));
