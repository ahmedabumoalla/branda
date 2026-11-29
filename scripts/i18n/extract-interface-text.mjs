// Lists the Arabic interface text of the owner dashboard and the sign-in pages, so each phrase can carry an
// English reading in lib/i18n/interface-en.json. The English interface is a reading of the Arabic one: the
// source stays Arabic, and a phrase without an English reading simply shows in Arabic.
//
//   node scripts/i18n/extract-interface-text.mjs            report: phrases found, phrases still without English
//   node scripts/i18n/extract-interface-text.mjs --missing <file>   write the phrases without English to a file
//
// Text a brand or a customer wrote never appears here: only literals in the source are collected.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../..");
const dictionaryFile = path.join(root, "lib/i18n/interface-en.json");

// The areas a brand's owner and staff see. Accounting, ERP and single-brand builds keep Arabic for now.
const include = [
  "app/dashboard", "app/login", "app/register", "app/auth", "app/actions",
  "components/dashboard", "components/loyalty", "components/rast-loyalty", "components/offers", "components/settings",
  "components/marketing-campaigns", "components/brands", "components/ui", "components/shared", "components/auth",
  "components/analytics", "components/currency", "components/i18n", "components/menu-import", "components/subscription",
  "lib/data", "lib/loyalty", "lib/platform", "lib/offers", "lib/cafe", "lib/auth", "lib/analytics", "lib/menu", "lib/staff",
];
const exclude = /aldeem|finance|(^|\/)erp|hospital|rentals|salon|meram|fawasel|awlad|\/admin|mock|\.bak|localize-public-copy|customer-language|\/whatsapp\/|world-|arab-phone-rules|phone-plans|business-categories-seed/i;
const arabic = /[ء-ي]/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** How React renders JSX text: lines trimmed, empty lines dropped, the rest joined by one space. */
function jsxText(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.map((line, index) => {
    let value = line.replace(/\t/g, " ");
    if (index > 0) value = value.replace(/^ +/, "");
    if (index < lines.length - 1) value = value.replace(/ +$/, "");
    return value;
  }).filter(Boolean).join(" ");
}

export function collectPhrases() {
  const phrases = new Map(); // phrase -> first file
  const add = (value, file) => {
    const text = value.replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 400 || !arabic.test(text)) return;
    if (!phrases.has(text)) phrases.set(text, file);
  };
  for (const area of include) {
    for (const file of walk(path.join(root, area))) {
      const relative = path.relative(root, file).replace(/\\/g, "/");
      if (exclude.test(relative)) continue;
      const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = node => {
        if (ts.isJsxText(node)) add(jsxText(node.getText(source)), relative);
        else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          // Not text shown to a person: import paths, object keys used as identifiers
          if (!ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) add(node.text, relative);
        } else if (ts.isTemplateExpression(node)) {
          // `قبل ${n} دقيقة` is kept as one phrase with numbered places: «قبل {0} دقيقة»
          let text = node.head.text;
          node.templateSpans.forEach((span, index) => { text += `{${index}}` + span.literal.text; });
          add(text, relative);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return phrases;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  const phrases = collectPhrases();
  const dictionary = fs.existsSync(dictionaryFile) ? JSON.parse(fs.readFileSync(dictionaryFile, "utf8")) : {};
  const missing = [...phrases.keys()].filter(phrase => !dictionary[phrase]);
  const unused = Object.keys(dictionary).filter(phrase => !phrases.has(phrase));
  let characters = 0; for (const phrase of phrases.keys()) characters += phrase.length;
  console.log(`interface phrases: ${phrases.size} (${characters} characters) | with English: ${phrases.size - missing.length} | without English: ${missing.length} | no longer in the source: ${unused.length}`);
  const flag = process.argv.indexOf("--missing");
  if (flag > 0 && process.argv[flag + 1]) {
    fs.writeFileSync(process.argv[flag + 1], JSON.stringify(missing, null, 1));
    console.log(`written: ${process.argv[flag + 1]}`);
  }
}
