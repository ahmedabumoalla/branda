import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const chromiumSegment = "/node_modules/@sparticuz/chromium/";
const binaries = ["al2023.tar.br", "chromium.br", "fonts.tar.br", "swiftshader.tar.br"];
const slash = value => value.replaceAll("\\", "/");
// sharp loads the native addon of the running system first and the WebAssembly build only when none loads.
// Vercel functions run on glibc Linux, so sharp loads @img/sharp-linux-x64 there. npm also installs the musl (Alpine)
// packages and the wasm fallback, and the tracer packed them into every image route: 2.6 GB of musl libvips over
// 300 functions on 2026-12-07. They leave a function only when the glibc addon is packed in the same function
const glibcSharpAddon = /\/node_modules\/@img\/sharp-linux-x64\/(?:lib\/)?sharp[^/]*\.node$/;
const unusedBesideGlibc = /\/node_modules\/@img\/(?:sharp-linuxmusl-[^/]+|sharp-libvips-linuxmusl-[^/]+|sharp-wasm32)\//;

function traceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return traceFiles(file);
    return entry.isFile() && entry.name.endsWith(".nft.json") ? [file] : [];
  });
}

/** Change packaging only. Keep all JS, fonts, images and application assets intact. */
export function optimizeDeploymentTraces(root = process.cwd()) {
  const directory = path.join(root, ".next/server/app");
  if (!existsSync(directory)) throw new Error("Production App Router traces are missing");
  const files = traceFiles(directory);
  if (!files.length) throw new Error("No production route traces found");
  const sourceCache = new Map();
  const plans = [];
  let removedBytes = 0;
  let removedEntries = 0;
  let pdfRoutes = 0;
  let sharpUnusedRoutes = 0;
  const reducedRoutes = [];

  for (const file of files) {
    const trace = JSON.parse(readFileSync(file, "utf8"));
    if (trace.version !== 1 || !Array.isArray(trace.files) || trace.files.some(value => typeof value !== "string")) {
      throw new Error(`Unsupported file trace: ${file}`);
    }
    const resolved = trace.files.map(value => path.resolve(path.dirname(file), value));
    const packageFiles = resolved.filter(value => slash(value).includes(chromiumSegment));
    const runtime = packageFiles.find(value => /\/build\/index\.(?:c?js|mjs)$/.test(slash(value)));
    const candidateBinaries = new Set(packageFiles.filter(value =>
      binaries.some(name => slash(value).endsWith(`${chromiumSegment}bin/${name}`))));

    // An external Chromium import without a traced package is an unsafe build,
    // not evidence that its binaries are unused. Never publish such a trace.
    let referencesChromium = false;
    const entrypoint = file.slice(0, -".nft.json".length);
    const codeFiles = resolved.filter(value => /\.(?:c?js|mjs)$/.test(value));
    if (existsSync(entrypoint)) codeFiles.push(entrypoint);
    for (const dependency of codeFiles) {
      if (!sourceCache.has(dependency)) sourceCache.set(dependency, readFileSync(dependency, "utf8").includes("@sparticuz/chromium"));
      if (sourceCache.get(dependency)) { referencesChromium = true; break; }
    }
    if (referencesChromium && !runtime) throw new Error(`Chromium dependency missing from ${file}`);

    let next = [...trace.files];
    if (runtime) {
      pdfRoutes++;
      // Preserve existing PDF traces byte-for-byte. Shared Next.js chunks can
      // mention PDF modules on unrelated pages; never expand their payload here.
      for (const binary of candidateBinaries) {
        if (!existsSync(binary) || statSync(binary).size === 0) throw new Error(`Required Chromium asset missing: ${path.basename(binary)}`);
      }
    } else if (packageFiles.every(value => candidateBinaries.has(value))) {
      // Only remove the four explicitly known binary assets when the route has
      // neither a Chromium package dependency nor a compiled Chromium reference.
      next = trace.files.filter((value, index) => {
        if (!candidateBinaries.has(resolved[index])) return true;
        removedBytes += statSync(resolved[index]).size;
        removedEntries++;
        return false;
      });
      if (next.length !== trace.files.length) reducedRoutes.push(slash(path.relative(directory, file)));
    }
    if (resolved.some(value => glibcSharpAddon.test(slash(value)))) {
      const kept = next.filter(value => {
        const entry = path.resolve(path.dirname(file), value);
        if (!unusedBesideGlibc.test(slash(entry))) return true;
        removedBytes += existsSync(entry) ? statSync(entry).size : 0;
        removedEntries++;
        return false;
      });
      if (kept.length !== next.length) { sharpUnusedRoutes++; next = kept; }
    }
    if (JSON.stringify(next) !== JSON.stringify(trace.files)) plans.push({ file, trace: { ...trace, files: next } });
  }

  // Validate every trace before writing any changes. The original binary files
  // stay on disk; only per-route packaging manifests change.
  for (const plan of plans) writeFileSync(plan.file, JSON.stringify(plan.trace));
  const result = { routes: files.length, pdfRoutes, sharpUnusedRoutes, changedRoutes: plans.length, removedEntries, removedBytes, reducedRoutes };
  console.log(`[deployment-traces] ${JSON.stringify(result)}`);
  // Where the packed bytes go after this step: the eight heaviest packages summed over all functions, in MB
  const heavy = new Map(), seen = new Map();
  for (const file of files) for (const value of JSON.parse(readFileSync(file, "utf8")).files) {
    const entry = path.resolve(path.dirname(file), value);
    if (!seen.has(entry)) seen.set(entry, existsSync(entry) ? statSync(entry).size : 0);
    const key = slash(entry).match(/.*\/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1] ?? slash(path.relative(root, entry)).split("/").slice(0, 3).join("/");
    heavy.set(key, (heavy.get(key) ?? 0) + seen.get(entry));
  }
  console.log(`[deployment-traces] heaviest ${JSON.stringify([...heavy].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([key, bytes]) => [key, Math.round(bytes / 1048576)]))}`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) optimizeDeploymentTraces();
