import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const engine = process.env.PGLITE_MODULE ?? path.join(tmpdir(), "branda-loyalty-sql-tests/node_modules/@electric-sql/pglite/dist/index.js");
const { PGlite } = await import(pathToFileURL(engine).href);
const db = new PGlite();
const source = name => readFile("supabase/migrations/" + name, "utf8");
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const [actor, owner, outsider, original, unrelated, request] = Array.from({ length: 6 }, () => randomUUID());
const args = [request, original, owner, "Second brand", "", "second", "restaurants", ["finance", "menu"]];
const create = (changes = {}) => value("select public.admin_create_existing_owner_brand($1,$2,$3,$4,$5,$6,$7,$8)", Object.assign([...args], changes));
const login = id => value("select set_config('request.jwt.claim.sub',$1,false)", [id]);

try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA owner_onboarding_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, encrypted_password text);
    CREATE TABLE profiles(id uuid PRIMARY KEY, role text, status text, full_name text, phone text, email text);
    CREATE TABLE cafes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE, owner_user_id uuid REFERENCES profiles,
      name text, name_en text, business_category text, status text DEFAULT 'active', is_public bool DEFAULT true, phone_country text DEFAULT 'SA',
      default_language text DEFAULT 'ar', deleted_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE TABLE cafe_members(cafe_id uuid REFERENCES cafes ON DELETE CASCADE, user_id uuid, role text, permissions jsonb, PRIMARY KEY(cafe_id,user_id));
    CREATE TABLE cafe_settings(cafe_id uuid PRIMARY KEY REFERENCES cafes ON DELETE CASCADE, owner_name text, owner_phone text, owner_email text, logo_storage_path text);
    CREATE TABLE platform_plans(id text PRIMARY KEY, name text, active bool, duration_unit text, duration_count int);
    CREATE TYPE subscription_status AS ENUM ('trialing','active');
    CREATE TABLE subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cafe_id uuid REFERENCES cafes ON DELETE CASCADE, plan_id text, status subscription_status,
      amount_sar numeric, base_amount_sar numeric, discount_amount_sar numeric, plan_name_snapshot text, duration_unit text, duration_count int,
      activation_source text, payment_provider text, payment_method_label text, started_at timestamptz, expires_at timestamptz,
      CHECK(plan_id <> 'finance' OR (duration_unit='month' AND duration_count IN (1,3))));
    CREATE TABLE audit_logs(actor_id uuid,cafe_id uuid,action text,entity_table text,entity_id uuid,new_data jsonb);
    CREATE TABLE owner_onboarding_private.approvals(owner_id uuid,activated_at timestamptz);
    CREATE FUNCTION public.brand_account_not_cancelled(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.current_account_active() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT FROM public.profiles WHERE id=auth.uid() AND status='active') $$;
    CREATE FUNCTION public.is_cafe_owner(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT FROM public.cafes WHERE id=$1 AND owner_user_id=auth.uid()) $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT ON cafes,profiles,cafe_settings TO authenticated;
    INSERT INTO platform_plans VALUES('finance','Finance',true,'month',1),('menu','Menu',true,'month',1),('closed','Inactive',false,'day',7);
  `);
  const preparation = await source("20261013231133_admin_brand_preparation.sql");
  await db.exec(preparation.slice(0, preparation.indexOf("CREATE FUNCTION public.admin_prepare_brand_account")));
  const categories = await source("20261207121500_pharmacies_store_functions.sql");
  const definition = categories.slice(categories.indexOf("CREATE OR REPLACE FUNCTION owner_onboarding_private.signup_category"));
  await db.exec(definition.slice(0, definition.indexOf("END $function$") + "END $function$".length) + ";");
  await db.exec(await source("20261118015516_brand_management_accounts.sql"));
  await db.exec(await source("20261209164740_admin_existing_owner_brand.sql"));
  await db.query("insert into profiles(id,role,status,full_name,phone) values($1,'platform_admin','active','Admin',null),($2,'cafe_owner','active','Owner','fixture'),($3,'cafe_owner','active','Other',null)", [actor, owner, outsider]);
  await db.query("insert into auth.users values($1,'unchanged')", [owner]);
  await db.query("insert into cafes(id,slug,owner_user_id,name) values($1,'first',$2,'First'),($3,'other',$4,'Other')", [original,owner,unrelated,outsider]);
  await db.query("insert into cafe_settings(cafe_id,logo_storage_path) values($1,'first/logo')", [original]);
  await db.query("insert into subscriptions(cafe_id,plan_id,status,amount_sar) values($1,'menu','active',312)", [original]);
  const signature = "public.admin_create_existing_owner_brand(uuid,uuid,uuid,text,text,text,text,text[])";
  for (const role of ["anon", "service_role"]) assert.equal(await value("select has_function_privilege($1,$2,'EXECUTE')", [role, signature]), false);
  assert.equal(await value("select has_function_privilege('authenticated',$1,'EXECUTE')", [signature]), true);
  await db.exec("SET ROLE authenticated");
  await login(owner);
  await assert.rejects(create(), /ADMIN_REQUIRED/);
  await login(actor);
  await assert.rejects(create({ 2: outsider }), /OWNER_SOURCE_UNAVAILABLE/);
  await assert.rejects(create({ 7: ["closed"] }), /INVALID_PLAN/);
  await assert.rejects(create({ 7: [] }), /INVALID_PLAN/);
  await assert.rejects(create({ 6: "other" }), /INVALID_BRAND/);
  await assert.rejects(create({ 5: "first" }), /SLUG_EXISTS/);
  const second = await create();
  assert.notEqual(second, original);
  assert.equal(await create({ 7: ["menu", "finance", "menu"] }), second);
  await assert.rejects(create({ 3: "Changed" }), /REQUEST_CHANGED/);
  await login(owner);
  const selector = () => value("select public.get_brand_management_dashboard()");
  assert.deepEqual((await selector()).brands.map(row => row.id), [original,second]);
  await login(outsider);
  assert.equal(await selector(), null);
  await db.exec("RESET ROLE");
  assert.equal(await value("select count(*)=1 and bool_and(encrypted_password='unchanged') from auth.users"), true);
  assert.equal(await value("select count(*)=1 and bool_and(amount_sar=312) from subscriptions where cafe_id=$1", [original]), true);
  assert.equal(await value("select count(*)=2 and bool_and(status='trialing' and amount_sar=0 and expires_at-started_at=interval '7 days') from subscriptions where cafe_id=$1", [second]), true);
  assert.equal(await value("select logo_storage_path is null and owner_phone='fixture' from cafe_settings where cafe_id=$1", [second]), true);
  assert.equal(await value("select logo_storage_path from cafe_settings where cafe_id=$1", [original]), "first/logo");
  assert.equal(await value("select role='owner' from cafe_members where cafe_id=$1 and user_id=$2", [second, owner]), true);
  await db.query("update brand_management_accounts set name='Original group' where user_id=$1", [owner]);
  await login(actor);
  const third = await create({ 0: randomUUID(), 1: second, 5: "third" });
  await login(owner);
  assert.deepEqual((await selector()).brands.map(row => row.id), [original,second,third]);
  assert.equal((await selector()).name, "Original group");
  await db.query("insert into owner_onboarding_private.approvals values($1,null)", [owner]);
  await login(actor);
  await assert.rejects(create({ 0: randomUUID(), 5: "pending" }), /OWNER_SOURCE_UNAVAILABLE/);
  await db.exec("delete from owner_onboarding_private.approvals");
  await db.exec("alter table audit_logs add constraint reject_new_brand check (action <> 'admin_existing_owner_brand_created') not valid");
  await assert.rejects(create({ 0: randomUUID(), 5: "rolled-back" }), /reject_new_brand/);
  assert.equal(await value("select count(*)::int from cafes where slug='rolled-back'"), 0);
  assert.equal(await value("select count(*)::int from brand_onboarding_private.existing_owner_requests"), 2);
  await db.query("delete from cafes where id=$1", [second]);
  await assert.rejects(create(), /BRAND_REMOVED/);
  console.log("PASS existing-owner brand creation, role boundaries, tenant separation, selected trials, retries, frozen and deleted requests, and full rollback");
} finally {
  await db.close();
}
