#!/usr/bin/env node
/**
 * The WhatsApp agent knows the loyalty card's features from one list, lib/loyalty/rewards-management-catalog.json.
 * This check ties that list to the «إدارة المكافآت» page itself, so a setting added to the page or removed from it
 * cannot pass without the list saying so (user's word of 2026-11-30). No build, no network, no packages.
 *
 *   node scripts/check-agent-rewards-knowledge.cjs              the check
 *   node scripts/check-agent-rewards-knowledge.cjs --self-test  proves the check catches each kind of drift
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const CATALOG = "lib/loyalty/rewards-management-catalog.json";
/** The files that put settings blocks on the page: every component they render is a block of settings or is listed as not one. */
const PAGE_SHELLS = ["components/loyalty/owner-loyalty-page.tsx", "components/rast-loyalty/rast-dashboard.tsx"];
const AGENT_KINDS = ["sets", "owner", "team"];

const controlsIn = source => (source.match(/<(input|select|textarea)\b/g) || []).length;
const optionsIn = source => [...source.matchAll(/<option\s+value="([^"]*)"/g)].map(match => match[1]);

/** Components a file imports and renders, with the source file each comes from. Icons and types are not blocks. */
function renderedBlocks(file, source) {
  const blocks = [];
  for (const match of source.matchAll(/import\s+(type\s+)?\{([^}]+)\}\s+from\s+"([^"]+)"/g)) {
    if (match[1] || match[3] === "lucide-react") continue;
    for (const raw of match[2].split(",")) {
      const name = raw.trim();
      if (!/^[A-Z]\w*$/.test(name) || name.startsWith("type ")) continue;
      if (!new RegExp(`<${name}[\\s/>]`).test(source)) continue;
      const from = match[3].startsWith("@/") ? match[3].slice(2) : path.posix.join(path.posix.dirname(file), match[3]);
      blocks.push({ name, file: `${from}.tsx` });
    }
  }
  for (const match of source.matchAll(/import\s+([A-Z]\w*)\s+from\s+"([^"]+)"/g)) {
    if (new RegExp(`<${match[1]}[\\s/>]`).test(source)) blocks.push({ name: match[1], file: `${match[2]}.tsx` });
  }
  return blocks;
}

/** Every way the list and the page disagree. `read` returns a file's text, or null when it is gone. */
function problems(catalog, read) {
  const found = [];
  const features = Array.isArray(catalog.features) ? catalog.features : [];
  const keys = new Set();
  for (const feature of features) {
    const label = feature.key || feature.title || "?";
    if (!feature.key || keys.has(feature.key)) found.push(`feature key missing or repeated: ${label}`);
    keys.add(feature.key);
    for (const field of ["title", "where", "about"]) if (typeof feature[field] !== "string" || !feature[field].trim()) found.push(`${label}: «${field}» is empty`);
    if (!AGENT_KINDS.includes(feature.agent)) found.push(`${label}: «agent» must be one of ${AGENT_KINDS.join(", ")}`);
    if (!Array.isArray(feature.proof) || !feature.proof.length) found.push(`${label}: no «proof» ties it to the page`);
    for (const proof of feature.proof || []) {
      const source = read(proof.file);
      if (source === null) found.push(`${label}: its page file is gone (${proof.file}). Remove the feature from the list or point it at the new file`);
      else if (!source.includes(proof.text)) found.push(`${label}: the page no longer has «${proof.text}» in ${proof.file}. The setting was renamed, changed or removed: update the feature (title, about, limits) or remove it`);
    }
  }

  const files = catalog.files || {};
  for (const [file, expected] of Object.entries(files)) {
    const source = read(file);
    if (source === null) { found.push(`page file is gone: ${file}. Remove it from «files» with the features it carried`); continue; }
    const controls = controlsIn(source);
    if (controls !== expected.controls) {
      found.push(`${file}: the page now has ${controls} setting fields, the list says ${expected.controls}. A setting was ${controls > expected.controls ? "added: describe it as a feature (or in the feature it belongs to)" : "removed: remove it from the features"}, then set «controls» to ${controls}`);
    }
    const options = optionsIn(source), listed = Array.isArray(expected.options) ? expected.options : [];
    const added = options.filter(value => !listed.includes(value)), removed = listed.filter(value => !options.includes(value));
    if (added.length) found.push(`${file}: new choices on the page: ${added.map(value => `"${value}"`).join(", ")}. Describe them in their feature and add them to «options»`);
    if (removed.length) found.push(`${file}: choices no longer on the page: ${removed.map(value => `"${value}"`).join(", ")}. Take them out of their feature and out of «options»`);
    if (controls > 0 && !features.some(feature => (feature.proof || []).some(proof => proof.file === file))) found.push(`${file}: has setting fields but no feature describes it`);
  }

  const blocks = catalog.blocks || {}, notSettings = catalog.notSettings || [];
  const rendered = new Set();
  for (const shell of PAGE_SHELLS) {
    const source = read(shell);
    if (source === null) { found.push(`page file is gone: ${shell}`); continue; }
    for (const block of renderedBlocks(shell, source)) {
      rendered.add(block.name);
      if (notSettings.includes(block.name)) continue;
      if (!(block.name in blocks)) {
        found.push(`${shell}: the page now shows <${block.name}> (${block.file}), which the list does not know. If it carries settings, describe them as a feature, add the file to «files» and the block to «blocks»; if it carries none, add its name to «notSettings»`);
        continue;
      }
      if (!keys.has(blocks[block.name])) found.push(`«blocks».${block.name} points at a feature that is not in the list: ${blocks[block.name]}`);
      if (!(block.file in files)) found.push(`<${block.name}> is a settings block but its file ${block.file} is not in «files»`);
    }
  }
  for (const name of Object.keys(blocks)) {
    if (!rendered.has(name) && name !== "RastLoyaltyDashboard") found.push(`«blocks».${name}: the page no longer shows it. Remove the block and the features it carried`);
  }
  return found;
}

/** The agent reads the list, and what it is told it can set itself exists in its own tools. */
function wiringProblems(catalog, read) {
  const found = [];
  const knowledge = read("lib/whatsapp/agent/knowledge.ts") || "";
  const builder = read("lib/whatsapp/agent/rewards-knowledge.ts") || "";
  const brain = read("lib/whatsapp/agent/brain.ts") || "";
  if (!builder.includes("rewards-management-catalog.json")) found.push("lib/whatsapp/agent/rewards-knowledge.ts no longer reads the list");
  if (!knowledge.includes("${rewardsKnowledge()}")) found.push("lib/whatsapp/agent/knowledge.ts no longer puts the list in the agent's instructions");
  for (const feature of catalog.features || []) {
    if (feature.agent !== "sets") continue;
    const fields = (feature.how || "").match(/[a-z]+(?:_[a-z]+)+|\bbranches\b|\blocation\b/g) || [];
    if (!fields.length) found.push(`${feature.key}: «agent» is "sets" but «how» names no field of the agent's setup`);
    for (const field of fields) if (!new RegExp(`\\b${field}\\b`).test(brain)) found.push(`${feature.key}: «how» names ${field}, which the agent's setup in lib/whatsapp/agent/brain.ts does not have`);
  }
  return found;
}

const readFromDisk = file => { try { return fs.readFileSync(path.join(ROOT, file), "utf8"); } catch { return null; } };

function selfTest(catalog) {
  const base = problems(catalog, readFromDisk);
  if (base.length) return ["the self test needs a passing check first"];
  const failures = [];
  const expect = (name, patched, pattern) => {
    const got = problems(patched.catalog || catalog, patched.read || readFromDisk);
    if (!got.some(line => pattern.test(line))) failures.push(`self test «${name}»: the check did not catch it`);
  };
  const dashboard = "components/rast-loyalty/rast-dashboard.tsx";
  const withSource = (file, change) => ({ read: wanted => (wanted === file ? change(readFromDisk(file)) : readFromDisk(wanted)) });
  expect("a setting added to the page", withSource(dashboard, source => source.replace("<legend>إعدادات البرنامج</legend>", '<legend>إعدادات البرنامج</legend><label><span>ميزة جديدة</span><input type="number" /></label>')), /now has 16 setting fields/);
  expect("a setting removed from the page", withSource("components/loyalty/wallet-front-offer-editor.tsx", source => source.replace("<input value={draft}", "<div data-was={draft}").replace("نص العرض", "")), /no longer has «نص العرض»|now has 0 setting fields/);
  expect("a setting renamed on the page", withSource(dashboard, source => source.split("عدد الأختام للمكافأة").join("عدد الزيارات للمكافأة")), /no longer has «عدد الأختام للمكافأة»/);
  expect("a limit changed on the page", withSource(dashboard, source => source.replace("min={1} max={365}", "min={1} max={730}")), /no longer has «min=\{1\} max=\{365\}/);
  expect("a new choice on the page", withSource(dashboard, source => source.replace('<option value="star">', '<option value="heart">قلب</option><option value="star">')), /new choices on the page: "heart"/);
  expect("a new block on the page", withSource("components/loyalty/owner-loyalty-page.tsx", source => source.replace('import { StampInactivityEditor } from "./stamp-inactivity-editor";', 'import { StampInactivityEditor } from "./stamp-inactivity-editor";\nimport { BirthdayGiftEditor } from "./birthday-gift-editor";').replace("{experience.error &&", "<BirthdayGiftEditor />{experience.error &&")), /now shows <BirthdayGiftEditor>/);
  expect("a block removed from the page", withSource(dashboard, source => source.split("<StampMilestoneEditor").join("<div")), /«blocks»\.StampMilestoneEditor: the page no longer shows it/);
  expect("a feature opened to every brand", withSource("components/loyalty/owner-loyalty-page.tsx", source => source.replace(' && dashboard.cafeId === "ec9b4415-b68e-4554-acbd-c918bd5cc2f2"', "")), /inactivity_reset: the page no longer has/);
  return failures;
}

function main() {
  let catalog;
  try { catalog = JSON.parse(readFromDisk(CATALOG)); } catch { console.error(`✗ ${CATALOG} is missing or is not valid JSON`); process.exit(1); }
  const found = process.argv.includes("--self-test") ? selfTest(catalog) : [...problems(catalog, readFromDisk), ...wiringProblems(catalog, readFromDisk)];
  if (found.length) {
    console.error(`✗ The agent's list of loyalty features does not match the «إدارة المكافآت» page (${found.length}):`);
    for (const line of found) console.error(`  - ${line}`);
    console.error(`\nFix ${CATALOG} in the same commit as the page change. The agent reads it as is: plain Arabic, no trailing periods.`);
    process.exit(1);
  }
  console.log(process.argv.includes("--self-test")
    ? "✓ self test: the check catches added, removed, renamed and re-limited settings, new choices, and new or removed blocks"
    : `✓ the agent's ${catalog.features.length} loyalty features match the «إدارة المكافآت» page (${Object.keys(catalog.files).length} files, ${Object.values(catalog.files).reduce((sum, file) => sum + file.controls, 0)} setting fields)`);
}

main();
