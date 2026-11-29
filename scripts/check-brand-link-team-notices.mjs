import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PGLITE_MODULE ?? path.join(tmpdir(), "branda-loyalty-sql-tests/node_modules/@electric-sql/pglite/dist/index.js");
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const claim = () => value("SELECT public.claim_brand_whatsapp_link_notice()");
const finish = (job, result) => value("SELECT public.finish_brand_whatsapp_link_notice($1,$2,$3)", [job.id, job.attempt, result]);
const connect = () => db.exec("UPDATE public.brand_marketing_connections SET status='connected',verified_phone=requested_phone");
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.cafes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
    CREATE TABLE public.brand_marketing_connections(cafe_id uuid PRIMARY KEY, generation uuid DEFAULT gen_random_uuid(), requested_phone text,
      verified_phone text, status text, instance_id text, encrypted_credentials text);
    INSERT INTO cafes(name) VALUES ('Test Brand');
    INSERT INTO brand_marketing_connections(cafe_id,requested_phone,verified_phone,status,instance_id,encrypted_credentials)
      SELECT id,'966500000001','966500000001','connected','fixture','fixture' FROM cafes;`);
  await db.exec(await readFile("supabase/migrations/20261129090000_brand_whatsapp_link_team_notice.sql","utf8"));
  await connect();
  assert.equal(await claim(), null, "existing connected accounts and refreshes do not send");
  await db.exec("UPDATE brand_marketing_connections SET status='pairing',verified_phone=NULL");
  await connect();
  assert.equal(await claim(), null, "existing connections stay silent after a transient interruption");
  await db.exec("UPDATE brand_marketing_connections SET generation=gen_random_uuid(),status='pairing',verified_phone=NULL");
  await db.exec("UPDATE brand_marketing_connections SET status='mismatch',verified_phone='966500000002'");
  assert.equal(await claim(), null);
  await connect();
  const job = await claim();
  assert.equal(job.brandName,"Test Brand");
  assert.equal(job.phone,"966500000001");
  assert.equal(await claim(), null, "claim is exclusive");
  assert.equal(await finish({...job, attempt:job.id},"sent"),false);
  assert.equal(await finish(job,"pending"), true);
  assert.equal(await claim(), null, "offline primary backs off");
  await db.exec("UPDATE brand_whatsapp_private.link_notices SET due_at=now()");
  const retry = await claim();
  assert.notEqual(job.attempt,retry.attempt);
  assert.equal(await finish(retry,"sent"),true);
  assert.equal(await finish(retry,"sent"),true);
  await db.exec("UPDATE brand_marketing_connections SET status='pairing',verified_phone=NULL");
  await connect();
  assert.equal(await claim(),null,"same verified generation is never replayed");
  await db.exec("UPDATE brand_marketing_connections SET generation=gen_random_uuid()");
  const next = await claim();
  assert.notEqual(next.id,job.id,"a newly linked connection gets its own alert");
  await db.exec("UPDATE brand_whatsapp_private.link_notices SET due_at=now() WHERE state='sending'");
  assert.equal(await claim(),null,"ambiguous timeouts do not redeliver");
  for (const role of ["anon","authenticated"]) {
    assert.equal(await value("SELECT has_function_privilege($1,'public.claim_brand_whatsapp_link_notice()','EXECUTE')",[role]),false);
    assert.equal(await value("SELECT has_table_privilege($1,'brand_whatsapp_private.link_notices','SELECT')",[role]),false);
  }
  console.log("PASS verified link, scope, deduplication, new generation, retry, uncertain outcome and privileges");
} finally { await db.close(); }
