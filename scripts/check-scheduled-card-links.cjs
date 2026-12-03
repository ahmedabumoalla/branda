const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function load(file, mocks, clock) {
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const result = {};
  new Function("require", "exports", "process", "Date", code)(name => {
    if (name === "server-only") return {};
    if (!Object.hasOwn(mocks, name)) throw Error("Missing mock " + name);
    return mocks[name];
  }, result, { env: { BRANDA_PLATFORM_CARD_LINKS: "on", BRANDA_REWARD_NOTICES: "on" } }, clock);
  return result;
}

async function verify() {
  let instant, ready = true, reservation = "ready", crossBoundary, wallet, cancelled = false, job, failPost = false;
  const sent = [], finished = [], lanes = [];
  let lastRewardSource, policyError = false;
  const linkedBrands = new Set(["linked"]);
  let linked = null, refused = false, platformSelections = 0;
  class Clock extends Date { constructor() { super(instant); } }
  const routing = load("lib/whatsapp/scheduled-card-link.ts", {
    "@/lib/whatsapp/brand-connection-types": { ATHEER_SPA_CAFE_ID: "atheer", FAWASEL_CAFE_ID: "fawasel", LOCO_CAFE_ID: "loco" },
    "@/lib/whatsapp/customer-routing": { selectVerifiedBrandWhatsAppSender: async (id, purpose) => {
      assert.ok(id === "loco" || linkedBrands.has(id)); assert.equal(purpose, "card_link"); return linked;
    } },
    "@/lib/whatsapp/notification-sender": { NOTIFICATION_SENDER_PHONE: "notifications-phone", selectNotificationSender: async () => { platformSelections++; return ready ? "notifications" : null; } },
    "@/lib/whatsapp/green-api": { fawaselRewardNotice: "مبروك، جمعت مكافأة ولاء من فواصل", isGreenApiBackupOnly: () => false, isGreenApiPlatformSender: sender => ["primary", "standby"].includes(sender.idInstance), getGreenApiCustomerPlatformSenders: () => { platformSelections++; return { primary: "primary", backup: "invalid" }; },
      isGreenApiCustomerSenderReady: async () => ready,
      postScheduledCardLink: async (sender, input) => { sent.push({sender, input}); if (failPost) throw Error("timeout"); if (refused) return {status:"rejected"}; return {status: "queued", providerMessageId: "fixture"}; } },
  }, Clock);
  const admin = { rpc: async (name, args) => {
    if (name === "claim_stamp_card_link_v5") { const data = Array.isArray(job) ? job.shift() ?? null : job; if (!Array.isArray(job)) job = null; return { data }; }
    if (name === "finish_stamp_card_link_v2") { finished.push(args); return { data: true }; }
    if (name === "card_links_require_private_sender") return policyError ? {error: true} : {data: linkedBrands.has(args.p_cafe)};
    assert.equal(name, "reserve_scheduled_card_link");
    if (args.p_source.startsWith("fawasel_reward")) assert.equal(args.p_source, lastRewardSource);
    lanes.push(args.p_lane);
    assert.equal(args.p_token, "lease");
    if (crossBoundary) instant = crossBoundary;
    return { data: typeof reservation === "function" ? reservation(args) : reservation };
  }};
  const dispatch = () => routing.dispatchScheduledCardLink(admin, "hospital", "job", "lease", { phone: "fixture", message: "fixture" }, "brand");
  for (const [utc, lane] of [["20:59:59", "notifications"], ["21:00:00", "primary"], ["08:59:59", "primary"], ["09:00:00", "notifications"]]) {
    instant = "2026-11-29T" + utc + "Z";
    assert.equal(routing.cardLinkSenderAt(new Date(instant)), lane);
    assert.equal((await dispatch()).status, "queued");
    assert.equal(sent.at(-1).sender, lane);
  }
  ready = false;
  for (const hour of ["05", "18"]) { instant = "2026-11-29T" + hour + ":00:00Z"; assert.equal((await dispatch()).status, "deferred"); }
  ready = true;
  instant = "2026-11-29T08:59:59Z"; crossBoundary = "2026-11-29T09:00:00Z";
  assert.equal((await dispatch()).status, "deferred"); crossBoundary = null;
  for (const [permit, status] of [["skip", "skipped"], ["wait", "deferred"]]) { reservation = permit; assert.equal((await dispatch()).status, status); }
  assert.equal(sent.length, 4);
  // A brand at its daily limit on Branda's numbers: the permit closed the job, nothing is posted
  reservation = "limit";
  { const outcome = await dispatch(); assert.equal(outcome.status, "skipped"); assert.equal(outcome.limited, true); }
  assert.equal(sent.length, 4);
  reservation = "ready";
  const worker = load("lib/loyalty/read-card-links.ts", {
    "@/lib/whatsapp/scheduled-card-link": routing, "@/lib/supabase/admin": { createAdminClient: () => admin },
    "@/lib/whatsapp/brand-connection-types": { FAWASEL_CAFE_ID: "fawasel" },
    "@/lib/loyalty/customer-phone": {}, "@/lib/auth/brand-phone": { canonicalBrandMobile: /^9665[0-9]{8}$/ },
    "@/lib/auth/loyalty-session-token": { createLoyaltySessionToken: () => "signed", loyaltyIdentityHash: () => "hash" },
    "@/lib/data/account-cancellation": { brandAllowsNewWork: async () => !cancelled },
    "@/lib/wallet/google": { getGoogleWalletSaveState: async () => { if (wallet === "error") throw Error("timeout"); return wallet; } },
  }, Clock);
  const base = { id: "job", claimToken: "lease", cafeId: "brand", profileId: "profile", cardId: "card", brandSlug: "test", brandName: "Test", phone: "966500000001", googleIssued: true };
  for (const rewardEarned of [false, true]) {
    job = { ...base, rewardEarned }; await worker.dispatchStampCardLinks();
    assert.equal(finished.at(-1).p_status, "queued");
    const message = sent.at(-1).input.message;
    assert.ok(message.includes(routing.serviceRatingQuestion) && message.includes("token=signed&card=card"));
    assert.equal(message.includes("مبروك"), rewardEarned);
  }
  for (const [saved, blocked, outcome] of [[true, false, "skipped"], ["error", false, "deferred"], [false, true, "skipped"]]) {
    wallet = saved; cancelled = blocked; job = base; await worker.dispatchStampCardLinks();
    assert.equal(finished.at(-1).p_status, outcome);
  }
  assert.equal(sent.length, 6);
  failPost = true; cancelled = false; job = base;
  await worker.dispatchStampCardLinks(); assert.equal(finished.at(-1).p_status, "unknown"); assert.equal(sent.length, 7);
  const initialPlatformSelections = platformSelections;
  const locoJob = { ...base, cafeId: "loco" };
  failPost = false;
  const own = { idInstance: "private", expectedPhone: "test-phone", generation: "v2" };
  for (const invalid of [null, {...own,idInstance:"primary"}, {...own,idInstance:"standby"}, {...own,expectedPhone:"notifications-phone"}]) {
    linked=invalid; job=locoJob; await worker.dispatchStampCardLinks();
    assert.equal(finished.at(-1).p_status,"deferred");
  }
  assert.equal(sent.length,7);
  linked=own;
  for (const hour of ["05","18"]) {
    instant="2026-11-29T"+hour+":00:00Z"; job={...locoJob,rewardEarned:hour==="18"};
    await worker.dispatchStampCardLinks();
    assert.equal(sent.at(-1).sender,own); assert.equal(lanes.at(-1),"brand:v2:test-phone");
  }
  reservation="wait"; job=locoJob; await worker.dispatchStampCardLinks();
  assert.equal(sent.length,9); assert.equal(finished.at(-1).p_status,"deferred");
  reservation="ready"; refused=true; job=locoJob; await worker.dispatchStampCardLinks();
  assert.equal(finished.at(-1).p_status,"rejected"); assert.equal(sent.length,10);
  refused=false; failPost=true; job=locoJob; await worker.dispatchStampCardLinks();
  assert.equal(finished.at(-1).p_status,"unknown"); assert.equal(sent.length,11);
  assert.equal(platformSelections,initialPlatformSelections);

  failPost = false;
  const beforeLinked = sent.length;
  for (const source of ["stamp","pos","hospital"]) {
    linked = null;
    const deliver = () => routing.dispatchScheduledCardLink(admin, source, "job", "lease", {phone:"fixture",message:"fixture"}, "linked");
    assert.equal((await deliver()).status,"deferred");
    linked = {...own,expectedPhone:"966508333556"};
    assert.equal((await deliver()).status,"deferred");
    linked = own;
    assert.equal((await deliver()).status,"queued");
    assert.equal(sent.at(-1).sender,own);
  }
  assert.equal(platformSelections,initialPlatformSelections);
  policyError = true;
  assert.equal((await dispatch()).status,"deferred");
  assert.equal(sent.length,beforeLinked+3);
  policyError = false;
  const fawasel = { ...base, cafeId: "fawasel", rewardEarned: true };
  const before = sent.length;
  for (const [flag, saved, status] of [[false, false, "skipped"], [true,true,"skipped"], [true,"error","deferred"]]) {
    wallet = saved; job = { ...fawasel, fawaselReward: flag };
    await worker.dispatchStampCardLinks();
    assert.equal(finished.at(-1).p_status, status);
  }
  assert.equal(sent.length, before);
  for (const googleIssued of [false,true]) {
    lastRewardSource = googleIssued ? "fawasel_reward_google_checked" : "fawasel_reward";
    wallet = false; job = { ...fawasel, googleIssued, fawaselReward: true };
    await worker.dispatchStampCardLinks();
    assert.equal(finished.at(-1).p_status, "queued");
    assert.equal(sent.at(-1).input.message, routing.fawaselRewardNotice);
    assert.doesNotMatch(sent.at(-1).input.message, /https?:/);
  }

  // User's word of 2026-12-01: a daily limit for each brand on Branda's numbers. The worker records nothing for a
  // limited job, because the permit already closed it, and goes on to the next brand's job in the same run
  {
    const before = { sent: sent.length, finished: finished.length };
    wallet = false; cancelled = false; lastRewardSource = undefined;
    job = [{ ...base, id: "over-limit" }, { ...base, id: "next" }];
    reservation = args => args.p_id === "over-limit" ? "limit" : "ready";
    const outcome = await worker.dispatchStampCardLinks(3);
    assert.equal(outcome.limited, 1); assert.equal(outcome.queued, 1); assert.equal(outcome.processed, 2);
    assert.equal(finished.length, before.finished + 1); assert.equal(finished.at(-1).p_id, "next");
    assert.equal(sent.length, before.sent + 1);
    reservation = "ready"; job = null;
  }
  // The permit itself: the limit is read from the schedule row, counted for the brand's own queue on Branda's
  // numbers only, and a limited job is closed without spending the shared send slot
  {
    const sql = fs.readFileSync("supabase/migrations/20261201020000_card_link_brand_daily_limit.sql", "utf8").replace(/\r\n/g, "\n");
    assert.match(sql, /ADD COLUMN brand_daily_limit integer NOT NULL DEFAULT \d+ CHECK/);
    assert.match(sql, /THEN RETURN 'wait';\n\s+ELSIF p_source IN \('stamp','fawasel_reward','fawasel_reward_google_checked'\)\n\s+AND loyalty_read_private\.card_links_sent_today\(owner_id\)>=gate\.brand_daily_limit THEN/);
    assert.match(sql, /SET status='limited'[^;]+WHERE id=p_id AND claim_token=p_token AND status='dispatching';/);
    assert.match(sql, /RETURN 'limit';/);
    const limitBranch = sql.slice(sql.indexOf("gate.brand_daily_limit THEN"), sql.indexOf("RETURN 'limit';"));
    assert.doesNotMatch(limitBranch, /next_send_at/, "a limited job spends no send slot");
  }
  // The same permit holds a total for each of Branda's two numbers: its half of the day and any one hour. A limit
  // for each brand alone does not bound what one number sends
  {
    const sql = fs.readFileSync("supabase/migrations/20261201030000_card_link_number_limits.sql", "utf8").replace(/\r\n/g, "\n");
    assert.match(sql, /ADD COLUMN number_daily_limit integer NOT NULL DEFAULT \d+ CHECK/);
    assert.match(sql, /ADD COLUMN number_hourly_limit integer NOT NULL DEFAULT \d+ CHECK/);
    assert.match(sql, /AND NOT public\.card_links_require_private_sender\(j\.cafe_id\)/, "only messages from Branda's own numbers are counted");
    assert.match(sql, /card_links_sent_today\(owner_id\)>=gate\.brand_daily_limit\n\s+OR loyalty_read_private\.platform_card_links_sent\(/, "the brand limit stays and the number totals join it");
    assert.match(sql, /CASE WHEN p_lane='notifications' THEN interval '12 hours' ELSE interval '0' END\)>=gate\.number_daily_limit/);
    assert.match(sql, /platform_card_links_sent\(dispatch_time-interval '1 hour'\)>=gate\.number_hourly_limit\) THEN/);
    const page = fs.readFileSync("components/dashboard/pages/read-operations-page.tsx", "utf8");
    assert.match(page, /limited: "اكتمل حد رسائل البطاقة"/);
  }
  // User's word of 2026-12-02 («أوقف الثلاثة كلها»): a number's total may be zero, and at zero Branda's numbers send
  // no card message at all. The value itself lives in the database and changes only on the user's word
  {
    const sql = fs.readFileSync("supabase/migrations/20261202010000_card_link_numbers_stopped.sql", "utf8").replace(/\r\n/g, "\n");
    assert.match(sql, /ADD CONSTRAINT card_link_schedule_number_daily_limit_check CHECK \(number_daily_limit BETWEEN 0 AND 1000\)/);
    assert.match(sql, /UPDATE loyalty_read_private\.card_link_schedule SET number_daily_limit=0 WHERE singleton;/);
    assert.doesNotMatch(sql, /reserve_scheduled_card_link|brand_daily_limit/, "the permit and the limit for each brand are not touched");
  }

  const atheer = (source = "stamp") => routing.dispatchScheduledCardLink(admin, source, "job", "lease", {phone:"fixture",message:"fixture"}, "atheer");
  for (const hour of ["04", "18"]) {
    instant = "2026-12-03T" + hour + ":00:00Z";
    assert.equal((await atheer()).status, "queued");
    assert.equal(lanes.at(-1), "notifications");
    assert.equal(sent.at(-1).sender, "notifications");
  }
  instant = "2026-12-03T04:00:00Z";
  assert.equal((await atheer("pos")).status, "queued");
  assert.equal(lanes.at(-1), "primary");
  const beforeAtheer = sent.length;
  ready = false;
  assert.equal((await atheer()).status, "deferred");
  ready = true;
  linkedBrands.add("atheer");
  assert.equal((await atheer()).status, "deferred");
  assert.equal(sent.length, beforeAtheer);

}
module.exports = verify;
if (require.main === module) verify().then(() => console.log("PASS card-link schedule, sender boundaries, wallet eligibility, feedback and ambiguous dispatch (mock provider)")).catch(e => { console.error(e); process.exitCode = 1; });
