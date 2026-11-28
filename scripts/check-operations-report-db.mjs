import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import ts from "typescript";

const engine = process.env.PGLITE_MODULE ?? path.join(tmpdir(), "branda-loyalty-sql-tests/node_modules/@electric-sql/pglite/dist/index.js");
const { PGlite } = await import(pathToFileURL(engine).href);
const db = new PGlite();
const query = (sql, args = []) => db.query(sql, args);
const value = async (sql, args = []) => Object.values((await query(sql, args)).rows[0])[0];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const rejects = async operation => { await assert.rejects(operation); checks++; };
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA brand_analytics_private; CREATE SCHEMA loyalty_audit_private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,status text);
    CREATE TABLE public.cafes(id uuid PRIMARY KEY,name text,slug text,status text DEFAULT 'active',deleted_at timestamptz);
    CREATE TABLE public.customer_profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cafe_id uuid REFERENCES public.cafes(id),
      user_id uuid,full_name text,phone text,email text,phone_normalized text,phone_auth_conflict boolean DEFAULT false,
      last_visit_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.customer_phone_auth_identities(phone_normalized text PRIMARY KEY,auth_user_id uuid,updated_at timestamptz);
    CREATE TABLE public.customer_phone_auth_conflicts(cafe_id uuid,phone_masked text,profile_count int,status text DEFAULT 'open',detected_at timestamptz);
    CREATE UNIQUE INDEX conflict_idx ON public.customer_phone_auth_conflicts(cafe_id,phone_masked) WHERE status='open';
    CREATE TABLE public.cafe_visit_events(cafe_id uuid,session_id text,created_at timestamptz);
    CREATE TABLE brand_analytics_private.events(cafe_id uuid,visitor_key text,kind text,occurred_at timestamptz);
    CREATE TABLE brand_analytics_private.settings(recording_started_at timestamptz DEFAULT now());
    INSERT INTO brand_analytics_private.settings DEFAULT VALUES;
    CREATE TABLE loyalty_audit_private.settings(wallet_recording_started_at timestamptz DEFAULT now());
    INSERT INTO loyalty_audit_private.settings DEFAULT VALUES;
    CREATE TABLE loyalty_audit_private.wallet_customer_events(cafe_id uuid,card_id uuid,provider text,kind text,occurred_at timestamptz);
    CREATE TABLE public.loyalty_cards(cafe_id uuid,customer_profile_id uuid,issued_at timestamptz);
    CREATE TABLE public.loyalty_activity_events(cafe_id uuid,kind text,outcome text,occurred_at timestamptz);
    CREATE TABLE public.platform_plans(id text PRIMARY KEY,name text,features jsonb);
    CREATE TABLE public.subscriptions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cafe_id uuid,plan_id text,status text,
      started_at timestamptz DEFAULT now(),expires_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE public.brand_feature_overrides(cafe_id uuid,feature_id text,enabled boolean);
    GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
  `);
  await db.exec(await readFile("supabase/migrations/076_customer_signup_name.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261009115142_admin_operations_report.sql", "utf8"));
  await query("INSERT INTO profiles VALUES($1,'platform_admin','active'),($2,'platform_admin','suspended'),($3,'cafe_owner','active'),($4,'customer','active')", [1,2,3,4].map(id));
  await query("INSERT INTO cafes(id,name,slug) VALUES($1,'Alpha','alpha'),($2,'Beta','beta'),($3,'Empty','empty'),($4,'Deleted','deleted')", [10,11,12,13].map(id));
  await query("UPDATE cafes SET deleted_at=now() WHERE id=$1", [id(13)]);
  const asUser = async n => { await db.exec("RESET ROLE"); await query("SELECT set_config('request.jwt.claim.sub',$1,false)",[n ? id(n) : ""]); await db.exec("SET ROLE authenticated"); };
  await db.exec(`CREATE TABLE public.cafe_operation_events(cafe_id uuid,event_type text,created_at timestamptz);
    CREATE TABLE public.cafe_cashier_activity_logs(cafe_id uuid,action_type text,created_at timestamptz);`);
  const accessMigration = await readFile("supabase/migrations/20261103101343_operations_access_metrics.sql", "utf8");
  await db.exec(accessMigration); await db.exec(accessMigration);
  const accessReport = (from = null, to = null) => value("SELECT public.get_admin_operations_access_report($1,$2)", [from,to]);
  for (const user of [0,2,3,4]) { await asUser(user); await rejects(() => accessReport()); }
  for (const role of ["anon", "service_role"]) { await db.exec(`RESET ROLE; SET ROLE ${role}`); await rejects(() => accessReport()); }
  await db.exec("RESET ROLE");
  for (const kind of ["brand_login","app_install_clicked","order_accepted","order_rejected","order_completed","order_not_completed"]) {
    await query(`INSERT INTO cafe_operation_events VALUES($1,$2,'2026-10-04T20:59:59Z'),($1,$2,'2026-10-04T21:00:00Z'),($1,$2,'2026-10-05T20:59:59.999999Z'),($1,$2,'2026-10-05T21:00:00Z'),($3,$2,'2026-10-05T12:00:00Z'),($4,$2,'2026-10-05T12:00:00Z')`, [id(10),kind,id(11),id(13)]);
  }
  await query(`INSERT INTO cafe_cashier_activity_logs VALUES($1,'login','2026-10-04T20:59:59Z'),($1,'login','2026-10-04T21:00:00Z'),($1,'login','2026-10-05T20:59:59.999999Z'),($1,'login','2026-10-05T21:00:00Z'),($1,'login_failed','2026-10-05T12:00:00Z'),($2,'login','2026-10-05T12:00:00Z')`, [id(10),id(11)]);
  await asUser(1);
  const access = await accessReport('2026-10-05','2026-10-05');
  check(access.brands.length === 3 && Object.values(access.brands.find(b=>b.id===id(10)).metrics).every(n=>n===2), "all seven access metrics respect Saudi bounds and exclude unsuccessful logins");
  check(Object.values(access.brands.find(b=>b.id===id(11)).metrics).every(n=>n===1), "access metrics are tenant isolated without multiplicative joins");
  check(Object.values(access.brands.find(b=>b.id===id(12)).metrics).every(n=>n===0), "empty brands have true zeros and deleted brands are excluded");
  await rejects(() => accessReport('2026-10-06','2026-10-05'));
  const report = (from = null, to = null) => value("SELECT public.get_admin_operations_report($1,$2)", [from,to]);
  for (const user of [0,2,3,4]) { await asUser(user); await rejects(() => report()); }
  for (const role of ["anon","authenticated","service_role"]) {
    await db.exec(`RESET ROLE; SET ROLE ${role}`);
    for (const statement of ["SELECT * FROM operations_report_private.registration_sources", "SELECT * FROM operations_report_private.settings", "DELETE FROM operations_report_private.registration_sources", "TRUNCATE operations_report_private.registration_sources"])
      await rejects(() => query(statement));
    if (role !== "authenticated") await rejects(() => report());
    if (role !== "service_role") {
      await rejects(() => query("SELECT public.record_customer_registration_source($1,'storefront')", [id(20)]));
      await rejects(() => query("SELECT * FROM public.link_customer_phone_otp_attributed($1,'966500000001','customer_signup',$2,'New','storefront')", [id(10),id(3)]));
    }
  }
  await asUser(1);
  const empty = await report();
  check(empty.brands.length === 3 && empty.brands.every(b => Object.values(b.metrics).every(n => n === 0)), "all nondeleted brands included with true zero counts");
  check(empty.brands.every(b => b.lastMenuVisit === null && !b.subscribed), "empty states have no fabricated visits or subscriptions");
  await rejects(() => report("2026-10-06", "2026-10-05"));
  await db.exec("RESET ROLE");
  await query(`INSERT INTO customer_profiles(id,cafe_id,full_name,phone_normalized,created_at) VALUES
    ($1,$5,'Store','966500000020','2026-10-05T12:00:00Z'),($2,$5,'Loyal','966500000021','2026-10-05T12:00:00Z'),
    ($3,$5,'Unknown','966500000022','2026-10-05T12:00:00Z'),($4,$6,'Beta','966500000023','2026-10-05T12:00:00Z')`,[id(20),id(21),id(22),id(23),id(10),id(11)]);
  await query("INSERT INTO operations_report_private.registration_sources(customer_id,cafe_id,source) VALUES($1,$3,'storefront'),($2,$3,'loyalty')",[id(20),id(21),id(10)]);
  await query(`INSERT INTO cafe_visit_events VALUES
    ($1,'a','2026-10-04T20:59:59Z'),($1,'a','2026-10-04T21:00:00Z'),($1,'a','2026-10-05T12:00:00Z'),
    ($1,'b','2026-10-05T20:59:59.999999Z'),($1,'c','2026-10-05T21:00:00Z'),($2,'a','2026-10-05T12:00:00Z')`,[id(10),id(11)]);
  await query(`INSERT INTO brand_analytics_private.events VALUES
    ($1,'a','menu_view','2026-10-04T21:00:00Z'),($1,'a','menu_view','2026-10-05T12:00:00Z'),
    ($1,'b','menu_view','2026-10-05T21:00:00Z'),($1,'c','loyalty_qr_visit','2026-10-05T12:00:00Z')`,[id(10)]);
  await query("INSERT INTO loyalty_cards VALUES($1,$2,'2026-10-05T12:00:00Z'),($1,$3,'2026-10-04T20:59:59Z')",[id(10),id(20),id(21)]);
  await query(`INSERT INTO loyalty_audit_private.wallet_customer_events VALUES
    ($1,$2,'apple','download','2026-10-05T12:00:00Z'),($1,$2,'apple','download','2026-10-05T12:01:00Z'),
    ($1,$2,'google','save_link','2026-10-05T12:00:00Z'),($1,$3,'apple','installed','2026-10-05T12:00:00Z'),
    ($1,$3,'google','save_link','2026-10-05T21:00:00Z')`,[id(10),id(30),id(31)]);
  await query(`INSERT INTO loyalty_activity_events VALUES
    ($1,'stamp','success','2026-10-04T21:00:00Z'),($1,'stamp','success','2026-10-05T20:59:59.999999Z'),
    ($1,'stamp','success','2026-10-05T21:00:00Z'),($1,'stamp','denied','2026-10-05T12:00:00Z'),
    ($1,'scan','success','2026-10-05T12:00:00Z'),($1,'void','success','2026-10-05T12:00:00Z'),
    ($1,'redeem','success','2026-10-05T12:00:00Z'),($2,'redeem','success','2026-10-05T12:00:00Z')`,[id(10),id(11)]);
  await db.exec(`INSERT INTO platform_plans VALUES('paid','Paid','["menu","loyalty"]');`);
  await query(`INSERT INTO subscriptions(cafe_id,plan_id,status,started_at,expires_at,created_at) VALUES
    ($1,'paid','active',now()-interval '5 days',now()+interval '5 days',now()-interval '5 days'),
    ($1,'paid','cancelled',now()-interval '1 day',NULL,now()),
    ($2,'paid','active',now()-interval '5 days',now()-interval '1 second',now()),
    ($3,'paid','trialing',now()+interval '1 day',NULL,now())`,[id(10),id(11),id(12)]);
  await query("INSERT INTO brand_feature_overrides VALUES($1,'menu',false),($1,'standalone_menu',true)",[id(10)]);
  await asUser(1);
  const period = await report("2026-10-05", "2026-10-05");
  const alpha = period.brands.find(b => b.id === id(10));
  check(alpha.metrics.storefrontVisits === 3 && alpha.metrics.storefrontVisitors === 2, "Saudi half-open day boundaries and distinct sessions");
  check(alpha.metrics.menuVisits === 2 && alpha.metrics.menuVisitors === 1, "menu kinds and repeated browser separated");
  check(alpha.metrics.accounts === 3 && alpha.metrics.storefrontAccounts === 1 && alpha.metrics.unattributedAccounts === 1, "known loyalty and unknown sources never counted as storefront");
  check(alpha.metrics.loyaltyCards === 1 && alpha.metrics.loyaltyCustomers === 1, "card period uses issued_at");
  check(alpha.metrics.appleCards === 1 && alpha.metrics.googleCards === 1, "unique wallet issuance excludes installation and outside-period links");
  check(alpha.metrics.stampOperations === 2 && alpha.metrics.rewardOperations === 1, "only confirmed successful operations counted");
  check(alpha.lastStorefrontVisit !== alpha.periodLastStorefrontVisit && alpha.lastMenuVisit !== alpha.periodLastMenuVisit, "all-time last visits preserved separately from period");
  check(alpha.subscribed && alpha.subscriptionStatus === "active" && alpha.featureOverrides.length === 2, "current valid subscription preferred to newer cancellation and overrides returned");
  check(period.brands.filter(b => b.id !== id(10)).every(b => !b.subscribed), "expired and future subscriptions are not current subscribers");
  const beta = period.brands.find(b => b.id === id(11));
  check(beta.metrics.storefrontVisits === 1 && beta.metrics.rewardOperations === 1 && beta.metrics.stampOperations === 0, "brand isolation without join multiplicity");
  const realRequire = createRequire(import.meta.url);
  const modules = new Map();
  let rpcCalls = 0;
  const auth = { user: { id: id(1) }, profile: { role: "platform_admin", status: "active" }, result: period };
  const client = {
    auth: { getUser: async () => ({ data: { user: auth.user }, error: null }) },
    from: table => ({ select: () => table === "cafes" ? { in: async (_column,ids) => ({data:ids.map(id=>({id,phone_country:"SA"})),error:null}) } : ({ eq: () => ({ maybeSingle: async () => ({ data: auth.profile, error: null }) }) }) }),
    rpc: async (name, args) => { rpcCalls++; return { data: name === "get_admin_operations_access_report" ? await accessReport(args.p_from,args.p_to) : name === "get_admin_marketing_campaign_report" ? { from: args.p_from, to: args.p_to, metrics: [], history: null } : auth.result, error: null }; },
  };
  for (const file of ["lib/auth/input-digits.ts", "lib/auth/arab-phone-rules.ts", "lib/auth/world-phone-plans.ts", "lib/loyalty/world-mobile-rules.ts", "lib/auth/brand-phone.ts", "lib/admin/brand-country-filter.ts", "lib/data/admin-brand-countries.ts", "lib/platform/feature-registry.ts", "lib/platform/feature-access.ts", "lib/analytics/marketing-report.ts", "lib/analytics/operations-report.ts", "lib/data/marketing-report.ts", "lib/data/operations-report.ts", "app/actions/operations-report.ts"]) {
    const exports = {};
    const requireMock = name => name === "server-only" ? {} : name === "@/lib/supabase/server" ? { createClient: async () => client }
      : name.startsWith("@/") ? modules.get(name.slice(2)) : realRequire(name);
    new Function("require", "exports", ts.transpileModule(await readFile(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(requireMock, exports);
    modules.set(file.replace(/\.ts$/, ""), exports);
  }
  const { getAdminOperationsReport } = modules.get("lib/data/operations-report");
  auth.result = { ...auth.result, promotionTrackingSince: new Date().toISOString(), brands: auth.result.brands.map(b => ({ ...b, metrics: { ...b.metrics, pagerUses: 0, promotionCustomers: 0, promotionSends: 0 } })) };
  const actual = await getAdminOperationsReport({ from: "2026-10-05", to: "2026-10-05" });
  check(actual.brands.length === 3 && rpcCalls === 3 && actual.brands.every(b => b.metrics.campaignSent === 0), "real TypeScript loader combines aggregate RPCs and preserves brands without campaigns");
  const actualAlpha = actual.brands.find(b => b.id === id(10));
  check(actualAlpha.metrics.cashierLogins === 2 && actualAlpha.metrics.dashboardLogins === 2, "real loader merges actual login counts");
  check(!actualAlpha.features.includes("menu") && actualAlpha.features.includes("loyalty") && actualAlpha.features.includes("standalone_menu"), "actual entitlement helper applies disabled override and independent menu publication");
  check(!actual.brands.find(b => b.id === id(11)).features.includes("loyalty"), "expired plan does not appear as currently subscribed feature");
  auth.user = null;
  await rejects(() => getAdminOperationsReport({ from: "", to: "" }));
  check(rpcCalls === 3, "anonymous loader cannot call aggregate RPC");
  auth.user = { id: id(1) }; auth.profile = { role: "cafe_owner", status: "active" };
  await rejects(() => getAdminOperationsReport({ from: "", to: "" }));
  auth.profile = { role: "platform_admin", status: "suspended" };
  await rejects(() => getAdminOperationsReport({ from: "", to: "" }));
  auth.profile = { role: "platform_admin", status: "active" };
  await rejects(() => getAdminOperationsReport({ from: "2026-02-30", to: "" }));
  await rejects(() => getAdminOperationsReport({ from: "2026-10-05", to: "2026-10-04" }));
  await rejects(() => getAdminOperationsReport({ from: "", to: "" }));
  auth.result = { ...period, promotionTrackingSince: new Date().toISOString(), brands: [{ ...alpha, metrics: { ...alpha.metrics, pagerUses: -1, promotionCustomers: 0, promotionSends: 0 } }] };
  await rejects(() => getAdminOperationsReport({ from: "2026-10-05", to: "2026-10-05" }));
  const failed = await modules.get("app/actions/operations-report").loadOperationsReportAction({ from: "", to: "" });
  check(!failed.ok && !JSON.stringify(failed).includes("metrics"), "server action returns safe error with no partial or fabricated report");
  await db.exec("RESET ROLE");
  await query("INSERT INTO cafe_visit_events SELECT $1,'bulk-'||n, '2026-10-05T12:00:00Z'::timestamptz FROM generate_series(1,1700) n",[id(11)]);
  await asUser(1);
  check((await report()).brands.find(b => b.id === id(11)).metrics.storefrontVisits === 1701, "aggregate is not truncated by an API row limit");
  await db.exec("RESET ROLE; SET ROLE service_role");
  await rejects(() => query("SELECT public.record_customer_registration_source($1,'forged')",[id(20)]));
  await query("SELECT public.record_customer_registration_source($1,'storefront')",[id(22)]);
  await db.exec("RESET ROLE");
  check(await value("SELECT count(*) FROM operations_report_private.registration_sources WHERE customer_id=$1",[id(22)]) === 0, "historical account cannot be retroactively attributed");
  await db.exec("SET ROLE service_role");
  const signup = (phone, source = "storefront", purpose = "customer_signup") => query("SELECT * FROM public.link_customer_phone_otp_attributed($1,$2,$3,$4,'New User',$5)",[id(10),phone,purpose,id(4),source]);
  const first = (await signup("966500000040", "loyalty")).rows[0];
  check(first.result === "authenticated", "attributed wrapper preserves real signup behavior");
  await signup("966500000040", "storefront");
  await signup("966500000022", "storefront");
  const login = (await signup("966500000041", "storefront", "customer_login")).rows[0];
  check(login.result === "not_found", "missing login remains unchanged and is not attributed");
  await db.exec("RESET ROLE");
  check(await value("SELECT source FROM operations_report_private.registration_sources WHERE customer_id=$1",[first.profile_id]) === "loyalty", "first source immutable on repeated signup");
  check(await value("SELECT count(*) FROM operations_report_private.registration_sources WHERE customer_id=$1",[id(22)]) === 0, "existing historical signup never mislabeled");
  await query("INSERT INTO customer_profiles(id,cafe_id,full_name,created_at) VALUES($1,$2,'Email',clock_timestamp())",[id(60),id(10)]);
  await db.exec("SET ROLE service_role");
  await query("SELECT public.record_customer_registration_source($1,'storefront')",[id(60)]);
  await query("SELECT public.record_customer_registration_source($1,'loyalty')",[id(60)]);
  await db.exec("RESET ROLE");
  check(await value("SELECT source FROM operations_report_private.registration_sources WHERE customer_id=$1",[id(60)]) === "storefront", "new email registration persisted once");
  await db.exec(await readFile("supabase/tests/operations_report_postflight.sql", "utf8"));
  checks++;
  await db.exec("ALTER TABLE operations_report_private.registration_sources RENAME TO unavailable_sources; SET ROLE service_role");
  check((await signup("966500000050")).rows[0].result === "authenticated", "attribution storage failure does not block authentication");
  await db.exec("RESET ROLE");
  await db.exec(`ALTER TABLE loyalty_cards ADD COLUMN id uuid PRIMARY KEY DEFAULT gen_random_uuid();
    CREATE TABLE wallet_notification_jobs(id uuid PRIMARY KEY,cafe_id uuid,kind text);
    CREATE TABLE pager_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cafe_id uuid,created_at timestamptz);
    ALTER TABLE pager_orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE wallet_notification_jobs ENABLE ROW LEVEL SECURITY;`);
  await db.exec(await readFile("supabase/migrations/20261017001500_operations_pager_promotions.sql", "utf8"));
  const reportV2 = (from=null,to=null) => value("SELECT get_admin_operations_report_v2($1,$2)",[from,to]);
  for(const user of [0,2,3,4]) { await asUser(user); await rejects(() => reportV2()); }
  await db.exec("RESET ROLE");
  await query("INSERT INTO wallet_notification_jobs VALUES($1,$3,'message'),($2,$3,'message'),($4,$5,'message'),($6,$3,'sync')",[id(100),id(101),id(10),id(102),id(11),id(103)]);
  const card = await value("SELECT id FROM loyalty_cards WHERE cafe_id=$1 LIMIT 1",[id(10)]);
  await db.exec("SET ROLE authenticated");
  const receipt = (job=id(100), cafe=id(10), provider='apple', cards=[card]) => query("SELECT record_wallet_promotion_recipients($1,$2,$3,$4)",[job,cafe,provider,cards]);
  await rejects(() => receipt());
  await db.exec("RESET ROLE; SET ROLE service_role");
  await rejects(() => query("SELECT * FROM operations_report_private.promotion_recipients"));
  await rejects(() => reportV2());
  await rejects(() => receipt(id(102),id(11)));
  await rejects(() => receipt(id(103)));
  await rejects(() => receipt(id(100),id(10),'forged'));
  await receipt(); await receipt(); await receipt(id(100),id(10),'google'); await receipt(id(101));
  await db.exec("RESET ROLE");
  check(await value("SELECT count(*) FROM operations_report_private.promotion_recipients") === 3,"retry is idempotent per provider and card");
  await query("UPDATE operations_report_private.promotion_recipients SET accepted_at='2026-10-04T21:00:00Z'");
  await query("INSERT INTO pager_orders(cafe_id,created_at) VALUES($1,'2026-10-04T20:59:59Z'),($1,'2026-10-04T21:00:00Z'),($1,'2026-10-05T20:59:59Z'),($1,'2026-10-05T21:00:00Z'),($2,'2026-10-05T12:00:00Z')",[id(10),id(11)]);
  await asUser(1);
  const fresh = await reportV2('2026-10-05','2026-10-05');
  const metrics = fresh.brands.find(b => b.id === id(10)).metrics;
  auth.result = fresh;
  const loadedV2 = await getAdminOperationsReport({ from: "2026-10-05", to: "2026-10-05" });
  check(loadedV2.brands.find(b => b.id === id(10)).metrics.promotionSends === 2, "actual v2 PostgreSQL response passes production loader and schema");
  check(metrics.pagerUses===2 && metrics.promotionCustomers===1 && metrics.promotionSends===2,"Saudi date bounds, distinct customer across providers, repeat announcements counted once per customer");
  check(fresh.brands.find(b => b.id===id(11)).metrics.pagerUses===1 && fresh.brands.find(b => b.id===id(11)).metrics.promotionCustomers===0,"new metrics are tenant isolated");
  check(!JSON.stringify(fresh).match(/storefront|accounts|lastStorefront/i),"retired branch metrics absent from v2 payload");
  check(fresh.promotionTrackingSince && (await reportV2('2026-10-06','2026-10-06')).brands.every(b=>b.metrics.promotionCustomers===0),"tracking coverage and period exclusion");
  await rejects(() => reportV2('2026-10-06','2026-10-05'));
  console.log(`PASS ${checks} operations-report PostgreSQL checks`);
} finally { await db.close(); }
