import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const dependency = createRequire(import.meta.url);
const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file);
  const exports = {};
  modules.set(file, exports);
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
  }).outputText;
  new Function("require", "exports", source)(name => name.startsWith("@/") ? load(name.slice(2) + ".ts") : dependency(name), exports);
  return exports;
}
const phone = load("lib/auth/brand-phone.ts");
const engine = process.env.PGLITE_MODULE ?? path.join(tmpdir(), "branda-loyalty-sql-tests/node_modules/@electric-sql/pglite/dist/index.js");
const { PGlite } = await import(pathToFileURL(engine).href);
const db = new PGlite();
const migration = name => fs.readFileSync("supabase/migrations/" + name + ".sql", "utf8");
const foundation = name => migration(name).split("-- FOUNDATION START")[1].split("-- FOUNDATION END")[0];
try {
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE TABLE public.cafes(id uuid PRIMARY KEY);");
  await db.exec(migration("20261123011000_brand_mobile_country"));
  await db.exec(foundation("20261124124949_arab_phone_countries"));
  await db.exec(migration("20261126233000_farouj_international_loyalty"));
  await db.exec(foundation("20261128020000_global_phone_countries"));

  const cases = [];
  for (const country of phone.BRAND_COUNTRIES) {
    const full = country.callingCode + country.example;
    const arabic = country.placeholder.replace(/[0-9]/g, digit => String.fromCharCode(0x660 + Number(digit)));
    for (const input of [country.example, country.placeholder, arabic, full, "+" + full, "00" + full,
      "+" + country.callingCode + " (" + country.placeholder + ")", "+966512345678", "+14155552671", "+1240", "+1234567890123456"]) {
      cases.push({country:country.code, input, brand:phone.normalizeBrandPhone(input,country.code),
        staff:phone.normalizeInternationalPhone(input,country.code)});
    }
  }
  const failures = await db.query(`SELECT country,input,brand,staff FROM jsonb_to_recordset($1::jsonb)
    AS x(country text,input text,brand text,staff text)
    WHERE brand IS DISTINCT FROM brand_phone_private.normalize_country(country,input,false)
       OR staff IS DISTINCT FROM brand_phone_private.normalize_country(country,input,true)`, [JSON.stringify(cases)]);
  assert.deepEqual(failures.rows, [], "account and staff normalization must match TypeScript");
  const canonical = phone.BRAND_COUNTRIES.map(country => ({
    country:country.code, digits:country.callingCode+country.example,
    inferred:phone.inferPhoneCountry(country.callingCode+country.example),
  }));
  const invalid = await db.query(`SELECT country,digits,inferred,brand_phone_private.country_for_phone(digits) AS actual
    FROM jsonb_to_recordset($1::jsonb) AS x(country text,digits text,inferred text)
    WHERE NOT brand_phone_private.valid_mobile(digits,country) OR NOT brand_phone_private.valid_mobile(digits)
       OR inferred IS DISTINCT FROM brand_phone_private.country_for_phone(digits)`, [JSON.stringify(canonical)]);
  assert.deepEqual(invalid.rows, [], "explicit and inferred shared calling codes");
  await db.exec(`CREATE TABLE public.test_phone(phone text CHECK (brand_phone_private.valid_mobile(phone)));
    GRANT INSERT ON public.test_phone TO authenticated; SET ROLE authenticated;
    INSERT INTO public.test_phone VALUES('33612345678')`);
  await assert.rejects(db.exec("INSERT INTO public.test_phone VALUES('33111')"), /check constraint/i);
  await assert.rejects(db.exec("SELECT * FROM brand_phone_private.mobile_plans"), /permission denied/i);
  await db.exec("RESET ROLE");
  console.log(`PASS global phone SQL: ${phone.BRAND_COUNTRIES.length} regions, ${cases.length} input cases, canonical inference, selected-country validity and role-level constraint checks`);
} finally {
  await db.close();
}
