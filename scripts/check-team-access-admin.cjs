const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function load(file, stubs) {
  const output = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports = {};
  new Function("require", "exports", output)(name => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (name.startsWith("@/") || name.startsWith("next/")) throw new Error("Unexpected dependency " + name);
    if (name.endsWith(".module.css") || name === "server-only") return {};
    return require(name);
  }, exports);
  return exports;
}

(async () => {
  const calls = [];
  let allowed = false, conflict = false;
  const clock = "2026-12-01T08:00:00.123456+00:00";
  const linkPath = "/team/follow-up/fake-local-test-only";
  const members = [{ name: "عضو الفريق", phone: "966500000000" }];
  const hidden = ["a0000000-0000-4000-8000-000000000001"];
  const settings = { members, hiddenCafeIds: hidden, linkPath, linkCreatedAt: clock };
  function record(name, ...args) {
    calls.push([name, ...args]);
    if (conflict) throw new Error("team_settings_changed");
  }
  const stubs = {
    "@/lib/data/cafes": { requirePlatformAdmin: async () => { if (!allowed) throw new Error("Forbidden"); } },
    "@/lib/team/access-server": {
      getTeamAccessSettings: async () => { record("settings"); return settings; },
      rotateTeamLink: async previous => { record("rotate", previous); return { linkPath, linkCreatedAt: clock }; },
      replaceTeamMembers: async (...args) => record("roster", ...args),
      replaceTeamHiddenBrands: async (...args) => record("hidden", ...args),
    },
    "@/lib/supabase/admin": { createAdminClient() {
      assert(allowed);
      const rows = { select() { return rows; }, gt() { return rows; }, order() { return rows; }, limit() { return { data: [] }; } };
      return { from: () => rows };
    } },
    "@/lib/whatsapp/agent/drafts": {},
    "next/cache": { revalidatePath: value => assert.equal(value, "/admin/brand-monitoring") },
  };
  const data = load("lib/data/agent-report.ts", stubs);
  const actions = load("app/actions/admin-agent-drafts.ts", { ...stubs, "@/lib/data/agent-report": data });

  await assert.rejects(() => data.readTeamActivity(new Map()), /Forbidden/);
  await assert.rejects(() => actions.createTeamLinkAction(null), /Forbidden/);
  await assert.rejects(() => actions.saveTeamMembersAction(members, []), /Forbidden/);
  await assert.rejects(() => actions.saveTeamHiddenBrandsAction(hidden, []), /Forbidden/);
  assert.deepEqual(calls, []);
  allowed = true;
  assert.equal((await actions.createTeamLinkAction("not-a-time")).ok, false);
  assert.equal((await actions.saveTeamMembersAction(["name only"], [])).ok, false);
  assert.equal((await actions.saveTeamHiddenBrandsAction(["bad"], [])).ok, false);
  assert.deepEqual(calls, []);
  const team = await data.readTeamActivity(new Map());
  assert.equal(new URL(team.settings.linkUrl).pathname, linkPath);
  assert.deepEqual(team.settings.members, members);
  assert.deepEqual(team.settings.hiddenCafeIds, hidden);
  assert.deepEqual(calls, [["settings"]], "reading the admin view never rotates a link");

  const ui = load("components/admin/pages/admin-agent-report.tsx", {
    "@/lib/team/follow-up-options": {}, "@/app/actions/admin-agent-drafts": actions,
  });
  const show = settings => renderToStaticMarkup(React.createElement(ui.AdminAgentReport, {
    report: null, team: { ...team, settings }, brands: [{ id: hidden[0], name: "Example brand", slug: "example-brand" }],
  }));
  const kept = show(team.settings);
  assert(kept.includes(linkPath) && kept.includes("نسخ الرابط") && kept.includes("Example brand"));
  assert(kept.includes("رقم الجوال") && kept.includes(members[0].phone) && kept.includes("البحث عن علامة"));
  const legacy = show({ ...team.settings, linkUrl: null });
  assert(legacy.includes("الرابط السابق") && !legacy.includes("نسخ الرابط"));
  const blank = show({ ...team.settings, linkUrl: null, linkCreatedAt: null });
  assert(blank.includes("إنشاء رابط الفريق") && !blank.includes("استبدال الرابط"));
  assert.deepEqual(calls, [["settings"]], "none of the initial render states writes");
  const rotated = await actions.createTeamLinkAction(clock);
  assert(rotated.ok && rotated.createdAt === clock && new URL(rotated.url).pathname === linkPath);
  assert((await actions.saveTeamMembersAction(members, [])).ok);
  assert((await actions.saveTeamHiddenBrandsAction([], hidden)).ok);
  assert.deepEqual(calls.slice(1), [["rotate", clock], ["roster", members, []], ["hidden", [], hidden]]);
  conflict = true;
  assert.equal((await actions.createTeamLinkAction(null)).ok, false);
  assert.equal((await actions.saveTeamHiddenBrandsAction([], [])).ok, false);
  assert.equal(actions.closeTeamLinkAction, undefined);
  console.log("PASS admin follow-up settings: permission boundaries, persisted and legacy links, roster, visibility, stale writes and server-rendered controls");
})().catch(error => { console.error(error); process.exitCode = 1; });
