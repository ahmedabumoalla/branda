import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = process.env.PGLITE_MODULE ?? path.join(tmpdir(), "branda-loyalty-sql-tests/node_modules/@electric-sql/pglite/dist/index.js");
const { PGlite } = await import(pathToFileURL(modulePath).href);
const db = new PGlite();
const brand = "cb32bc9f-998c-449c-a6b6-69daba4741fe";
const [other, actor, card, secondCard, oldCard, secondBrandCard, customer, secondCustomer, cashier] =
  Array.from({ length: 9 }, () => randomUUID());
const source = (name) => readFile(new URL("../supabase/migrations/" + name, import.meta.url), "utf8");
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const codeFor = (id) => scalar("select reward_code from customer_reward_instances where loyalty_card_id=$1 and status='available' order by issued_at desc limit 1", [id]);
const section = (sql, from, to) => {
  const start = sql.indexOf(from), end = sql.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, from);
  return sql.slice(start, end);
};

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema loyalty_read_private; create schema loyalty_audit_private; create schema platform_access_private;
    create function auth.uid() returns uuid language sql as $$ select '${actor}'::uuid $$;
    create function public.is_cafe_owner(uuid) returns boolean language sql as $$select $1::text=current_setting('test.owned',true)$$;
    create function public.is_platform_admin() returns boolean language sql as $$select false$$;
    create function public.brand_account_not_cancelled(uuid) returns boolean language sql as $$select true$$;
    create function platform_access_private.service_enabled(uuid,text) returns boolean language sql as $$select true$$;
    create function loyalty_audit_private.loyalty_owner(uuid) returns boolean language sql as $$select public.is_cafe_owner($1)$$;
    create table cafes(id uuid primary key,slug text,deleted_at timestamptz);
    create table profiles(id uuid primary key,status text);
    insert into profiles values('${actor}','active');
    create table wallet_passes(cafe_id uuid,card_id uuid,updated_at timestamptz default now());
    create table wallet_notification_jobs(cafe_id uuid,card_id uuid,kind text,nearby_refresh boolean default false,unique(cafe_id,card_id,kind));
    create table cafe_loyalty_programs(cafe_id uuid primary key,enabled boolean default true,points_mode text default 'stamps',
      purchases_required integer default 8,reward_name text default 'Final reward',reward_product_id uuid,terms text,updated_at timestamptz);
    create table cafe_loyalty_experience(cafe_id uuid,reward_validity_days integer,reward_kind text,reward_discount_percent integer);
    create table menu_products(id uuid,cafe_id uuid,name text);
    create table customer_profiles(id uuid primary key,cafe_id uuid,status text default 'active',blocked_at timestamptz);
    create table loyalty_cards(id uuid primary key,cafe_id uuid,customer_profile_id uuid,card_code text,customer_name text,status text default 'active',
      completed_cycles integer default 0,stamps_in_cycle integer default 0,available_rewards integer default 0,total_purchases integer default 0,
      last_used_at timestamptz,updated_at timestamptz);
    create table loyalty_card_events(id uuid primary key default gen_random_uuid(),cafe_id uuid,card_id uuid,cashier_id uuid,performed_by uuid,
      event_type text,invoice_barcode text,stamps_added integer default 0,reward_delta integer,stamps_after integer,rewards_after integer,
      created_at timestamptz default now(),note text);
    create table customer_reward_instances(id uuid primary key default gen_random_uuid(),cafe_id uuid,customer_id uuid,loyalty_card_id uuid,source_type text,
      source_id uuid,reward_definition_id uuid,reward_title text,reward_description text,reward_code text unique,qr_payload text,status text default 'available',
      metadata jsonb default '{}',issued_at timestamptz default now(),expires_at timestamptz,redeemed_at timestamptz,updated_at timestamptz);
    create function public.make_customer_reward_code(text) returns text language sql as $$select $1||'-'||upper(gen_random_uuid()::text)$$;
    create table loyalty_scan_requests(cafe_id uuid,request_id uuid,operation text,target_code text,cashier_id uuid,actor_id uuid,result jsonb,primary key(cafe_id,request_id));
    create table cafe_cashier_sessions(cafe_id uuid,cashier_id uuid,token text,expires_at timestamptz,revoked_at timestamptz);
    create table cafe_cashiers(id uuid,cafe_id uuid,active boolean);
    create table cafe_cashier_activity_logs(cafe_id uuid,cashier_id uuid,action_type text,target_type text,target_id uuid,details jsonb);
    create table customer_reward_redemptions(cafe_id uuid,reward_instance_id uuid,customer_id uuid,redeemed_by_cashier_id uuid,scanned_code text);
    create table loyalty_activity_events(id uuid primary key default gen_random_uuid(),cafe_id uuid,card_id uuid,source_event_id uuid,kind text,
      outcome text,occurred_at timestamptz default now(),rewards_delta integer);
    create table loyalty_audit_private.stamp_voids(cafe_id uuid,activity_id uuid,source_event_id uuid,void_event_id uuid,card_id uuid,owner_id uuid,
      reset_id integer,reset_balance_delta integer,cancelled_reward_id uuid);
    create table loyalty_audit_private.stamp_inactivity_resets(id integer,cafe_id uuid,card_id uuid,reset_at timestamptz,stamps_before integer);
    set check_function_bodies=off;
    insert into cafes values('${brand}','brand-8700b85d85b9',null),('${other}','other',null);
    insert into cafe_loyalty_programs(cafe_id) values('${brand}'),('${other}');
    insert into cafe_loyalty_experience values('${brand}',30,'product',null);
    insert into customer_profiles(id,cafe_id) values('${customer}','${brand}'),('${secondCustomer}','${other}');
    insert into loyalty_cards(id,cafe_id,customer_profile_id,card_code,stamps_in_cycle,total_purchases) values
      ('${card}','${brand}','${customer}','CARD-A',4,4),('${secondCard}','${brand}','${customer}','CARD-B',5,5),
      ('${oldCard}','${brand}','${customer}','CARD-C',0,8),('${secondBrandCard}','${other}','${secondCustomer}','CARD-D',5,5);
    update loyalty_cards set completed_cycles=1 where id='${oldCard}';
    insert into wallet_passes(cafe_id,card_id) values('${brand}','${card}');
    insert into cafe_cashiers values('${cashier}','${brand}',true);
    insert into cafe_cashier_sessions values('${brand}','${cashier}','session',now()+interval '1 hour',null);
    set test.owned='${brand}';
  `);
  const scanner = await source("20261002234900_loyalty_experience_atomic_scanner.sql");
  await db.exec(section(scanner, "CREATE FUNCTION public.queue_rast_wallet_update()", "CREATE TABLE public.loyalty_scan_requests").replace("slug = 'rast'", "platform_access_private.service_enabled(v_cafe_id,'loyalty')"));
  await db.exec(section(scanner, "CREATE FUNCTION public.snapshot_rast_loyalty_reward()", "CREATE FUNCTION public.guard_rast_loyalty_ledger()").replace(" AND slug = 'rast'", ""));
  await db.exec(section(scanner, "CREATE FUNCTION public.apply_rast_loyalty_stamp(", "CREATE FUNCTION public.scan_loyalty_stamp(").replace(" AND c.slug = 'rast'", ""));
  await db.exec(section(scanner, "CREATE FUNCTION public.redeem_loyalty_reward(", "-- Prevent callers").replace(" AND b.slug = 'rast'", ""));
  const originalRewards = await source("064_customer_reward_instances.sql");
  await db.exec(section(originalRewards, "CREATE OR REPLACE FUNCTION public.issue_loyalty_reward_instance_from_event()", "\nINSERT INTO public.customer_reward_instances ("));
  const ownerVoid = await source("20261127001000_loyalty_owner_stamp_reversal.sql");
  await db.exec(section(ownerVoid, "CREATE FUNCTION public.void_owner_cashier_stamp(", "-- Preserve the tenant binding"));
  await db.exec(await source("20261111164314_loyalty_brand_read_snapshot.sql"));
  await db.exec(await source("20261129230000_stamp_milestone_discount.sql"));

  assert.equal(await scalar("select count(*)::int from customer_reward_instances"), 1);
  assert.equal(await scalar("select loyalty_card_id from customer_reward_instances"), secondCard);
  assert.equal(await scalar("select nearby_refresh from wallet_notification_jobs where card_id=$1",[card]),true);
  assert.equal(await scalar("select stamp_milestone_at from cafe_loyalty_programs where cafe_id=$1", [other]), null);
  const save = (tenant, stamp, percent) => scalar("select set_stamp_milestone($1,$2,$3)", [tenant, stamp, percent]);
  await assert.rejects(save(other, 5, 20), { code: "42501" });
  for (const [at, percent] of [[8, 20], [5, 0], [null, 20], [-1, 200]]) {
    await assert.rejects(save(brand, at, percent), { code: "22023" });
  }
  await assert.rejects(db.query("update cafe_loyalty_programs set purchases_required=5 where cafe_id=$1", [brand]), { code: "23514" });
  const stamp = async (request = randomUUID()) => {
    await db.query("update loyalty_card_events set created_at=now()-interval '1 hour' where card_id=$1 and event_type='stamp'", [card]);
    return scalar("select apply_rast_loyalty_stamp($1,'CARD-A',$2,$3,null)", [brand, request, cashier]);
  };
  const request = randomUUID();
  const fifth = await stamp(request);
  assert.equal(fifth.stampsInCycle, 5);
  assert.equal(fifth.availableRewards, 1);
  assert.equal(fifth.rewardIssued, false);
  assert.equal((await stamp(request)).replayed, true);
  const rewardCode = await codeFor(card);
  const metadata = await scalar("select metadata from customer_reward_instances where reward_code=$1", [rewardCode]);
  assert.equal(metadata.termsSnapshot.rewardKind, "discount");
  assert.equal(metadata.termsSnapshot.discountPercent, 20);
  assert.equal(metadata.cycleNumber, 1);
  assert.equal(metadata.stampNumber, 5);
  await save(brand, 3, 30);
  assert.equal(await scalar("select count(*)::int from customer_reward_instances where loyalty_card_id=$1", [card]), 1);
  const voidActivity = async () => scalar(`insert into loyalty_activity_events(cafe_id,card_id,source_event_id,kind,outcome,rewards_delta)
    select cafe_id,card_id,id,'stamp','success',reward_delta from loyalty_card_events
    where card_id=$1 and event_type='stamp' order by created_at desc,id limit 1 returning id`, [card]);
  const activity = await voidActivity();
  assert.equal(await scalar("select void_owner_cashier_stamp($1,$2)", [brand, activity]), "voided");
  assert.equal(await scalar("select status from customer_reward_instances where reward_code=$1", [rewardCode]), "cancelled");
  assert.equal(await scalar("select reward_delta from loyalty_card_events where event_type='void'"), -1);
  assert.equal(await scalar("select cancelled_reward_id is not null from loyalty_audit_private.stamp_voids"),true);
  assert.equal(await scalar("select available_rewards from loyalty_cards where id=$1", [card]), 0);
  await save(brand,5,20);
  const current = await stamp();
  assert.equal(current.stampsInCycle, 5);
  const code = await codeFor(card);
  assert.notEqual(code, rewardCode);
  const redeem = (code, id=randomUUID()) => scalar("select redeem_loyalty_reward('session',$1,$2)", [code,id]);
  const redemption = randomUUID();
  assert.equal((await redeem(code,redemption)).stampsInCycle, 5);
  assert.equal((await redeem(code,redemption)).replayed, true);
  await assert.rejects(redeem(code), /unavailable or expired/i);
  assert.equal(await scalar("select void_owner_cashier_stamp($1,$2)", [brand, await voidActivity()]), "redeemed_reward");
  assert.equal((await stamp()).availableRewards, 0);
  await stamp();
  const final = await stamp();
  assert.equal(final.rewardIssued, true);
  assert.equal(final.stampsInCycle, 0);
  assert.equal(final.rewardName, "Final reward");
  for (let i=1;i<=5;i++) await stamp();
  assert.equal(await scalar("select count(*)::int from customer_reward_instances where loyalty_card_id=$1 and metadata @> '{\"stampMilestone\":true,\"cycleNumber\":2}'", [card]), 1);
  assert.equal(await scalar("select count(*)::int from customer_reward_redemptions"), 1);
  // A real inactivity reset, unlike a stamp correction, starts a fresh entitlement even
  // though the original completed_cycles counter stays put.
  await db.query("insert into loyalty_audit_private.stamp_inactivity_resets(cafe_id,card_id,stamps_before) values($1,$2,5)",[brand,card]);
  assert.equal(await scalar("select stamp_milestone_cycle from loyalty_audit_private.stamp_inactivity_resets"),2);
  await db.query("update loyalty_cards set stamps_in_cycle=0 where id=$1",[card]);
  for (let i=1;i<=5;i++) await stamp();
  assert.equal(await scalar("select count(*)::int from customer_reward_instances where loyalty_card_id=$1 and metadata @> '{\"stampMilestone\":true,\"cycleNumber\":3}'",[card]),1);
  await db.query("delete from wallet_notification_jobs");
  await save(brand,null,null);
  assert.equal(await scalar("select nearby_refresh from wallet_notification_jobs where card_id=$1",[card]),true);
  await db.query("update cafe_loyalty_programs set points_mode='points' where cafe_id=$1", [brand]);
  await assert.rejects(save(brand,5,20), {code:"22023"});
  await db.exec(`set test.owned='${other}'`);
  await save(other, 3, 40);
  assert.equal(await scalar("select metadata->>'discountPercent' from customer_reward_instances where loyalty_card_id=$1",[secondBrandCard]),"40");
  assert.equal(await scalar("select has_function_privilege('anon','public.set_stamp_milestone(uuid,integer,integer)','execute')"),false);
  console.log("Stamp milestones passed: activation, tenant isolation, owner bounds, current-cycle eligibility, idempotent scans, ledger, immutable discount, correction, cashier redemption, final reward, second cycle, opt-out, points and independent brand opt-in");
} finally {
  await db.close();
}
