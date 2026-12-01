const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

function load(file, dependencies = {}) {
  const exports = {};
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function("require", "exports", output)(key => key === "server-only" ? {} : dependencies[key] ?? require(key), exports);
  return exports;
}

async function main() {
  const ranking = load("lib/team/follow-up-priority.ts");
  const now = Date.parse("2026-12-02T08:00:00Z");
  assert.equal(ranking.remainingTrialDays("2026-12-02T08:10:00Z", now), 1);
  assert.equal(ranking.remainingTrialDays("2026-12-01T08:10:00Z", now), 0);
  assert.equal(ranking.remainingTrialDays(null, now), null);
  assert.equal(ranking.daysSince("2026-11-30T08:00:00Z", now), 2);
  const signals = (id, cards, trialDaysRemaining, idleDays = 0, ageDays = 3) => ({ id, cards, trialDaysRemaining, idleDays, ageDays });
  const ordered = [
    signals("no-card", 0, 1, 21, 45), signals("paid", 3, null),
    signals("new", 1, 3, 8, 11), signals("old", 1, 3, 8, 16),
    signals("week", 4, 7), signals("quiet", 2, 3, 10, 12), signals("today", 1, 1),
  ].sort(ranking.compareTeamPriority).map(row => row.id);
  assert.deepEqual(ordered, ["today", "quiet", "old", "new", "week", "paid", "no-card"]);

  const cafeId = "bbbbaaaa-0000-4000-8000-000000000001";
  const base = { id: cafeId, name: "shop", slug: "shop", category: "other", customCategory: "Tailoring",
    country: "SA", status: "active", ownerPhone: "0500000000", createdAt: "2026-11-01T00:00:00Z",
    activatedAt: null, lastActivityAt: null, trialEndsAt: null, cards: 3, outreachAttempts: 0,
    contacts: [], appointments: [], reasons: [], delivery: null, stamps24: 0, redeems24: 0, newCards24: 0, orders24: 0 };
  const hidden = { ...base, id: "hidden", ownerPhone: "privatePhone", name: "privateShop", contacts: [{ note: "privateNote" }], appointments: [{ note: "privateAppt" }] };
  const demo = { ...hidden, id: "demo", slug: "demo" };
  let permissions = [], calls = 0, saved;
  const access = { memberName: "Member", hiddenCafeIds: [] };
  const mod = load("lib/data/team-follow-up.ts", {
    "@/lib/team/follow-up-priority": ranking,
    "@/lib/team/access-server": {
      getTeamAccess: async () => permissions.shift() ?? null,
      saveTeamContact: async (_token, input) => { saved = input; return { row: { member_name: "Member" }, cafeName: "shop" }; },
    },
    "@/lib/supabase/admin": { createAdminClient: () => ({ rpc: async name => { calls++; assert.equal(name, "team_follow_up_brand_rows"); return { data: [hidden, demo, base] }; } }) },
    "@/lib/admin/brand-health": load("lib/admin/brand-health.ts"),
    "@/lib/auth/brand-phone": { isBrandPhoneCountry: () => true, normalizeInternationalPhone: () => "966500000000" },
    "@/lib/team/follow-up-options": load("lib/team/follow-up-options.ts"),
    "@/lib/platform/business-categories": { BUSINESS_CATEGORIES: [] },
    "@/lib/data/agent-report": { contactView: row => row },
    "@/lib/whatsapp/agent/dialect": { regionName: () => "" },
  });
  assert.equal(await mod.loadTeamFollowUp("link"), null);
  assert.equal(calls, 0);
  permissions = [access, null];
  assert.equal(await mod.loadTeamFollowUp("link"), null);
  permissions = [access, { ...access, hiddenCafeIds: ["hidden"] }];
  const result = await mod.loadTeamFollowUp("link");
  assert.deepEqual(result.brands.map(b => b.id), [cafeId]);
  assert.equal(result.memberName, "Member");
  assert.equal(result.brands[0].category, "Tailoring");
  assert.equal(result.brands[0].activatedAt, null);
  assert.doesNotMatch(JSON.stringify(result), /privatePhone|privateShop|privateNote|privateAppt/);
  await mod.recordTeamContact("link", { cafeId, memberName: "Spoof", channel: "call", result: "no_answer", note: "" });
  assert.ok(saved && !("memberName" in saved));
  console.log("Team follow-up list passed: priority, trial/age dates, hidden records, revoked reads and member attribution.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
