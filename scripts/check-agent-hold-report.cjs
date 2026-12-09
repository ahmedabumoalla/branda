// User's word of 2026-12-05: a chat handed to the team stays silent until the team answers, then the agent resumes
// an hour later; the team gets a report at noon and at midnight, Riyadh time. Mocked only, nothing is sent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const transpile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

// A tiny query builder over in-memory tables, enough for the calls these modules make
function fakeDb(tables) {
  const writes = [];
  const from = name => {
    let rows = [...(tables[name] ?? [])], op = 'select', payload = null, conflict = null;
    const q = {
      select() { return q; }, order() { return q; }, limit(n) { rows = rows.slice(0, n); return q; },
      eq(k, v) { rows = rows.filter(r => r[k] === v); return q; }, gt(k, v) { rows = rows.filter(r => r[k] > v); return q; },
      gte(k, v) { rows = rows.filter(r => r[k] >= v); return q; }, lt(k, v) { rows = rows.filter(r => r[k] < v); return q; },
      is(k, v) { rows = rows.filter(r => (r[k] ?? null) === v); return q; }, not(k, _op, v) { rows = rows.filter(r => (r[k] ?? null) !== v); return q; },
      update(p) { op = 'update'; payload = p; return q; }, delete() { op = 'delete'; return q; },
      upsert(p, o) { op = 'upsert'; payload = p; conflict = o; return q; },
      then(resolve) {
        if (op === 'update') { rows.forEach(r => Object.assign(r, payload)); writes.push({ name, op, payload }); return resolve({ data: rows, error: null }); }
        if (op === 'delete') { tables[name] = (tables[name] ?? []).filter(r => !rows.includes(r)); writes.push({ name, op }); return resolve({ data: null, error: null }); }
        if (op === 'upsert') {
          const key = conflict?.onConflict, list = tables[name] ??= [];
          const found = list.find(r => r[key] === payload[key]);
          writes.push({ name, op, payload });
          if (found) { if (!conflict.ignoreDuplicates) Object.assign(found, payload); return resolve({ data: conflict.ignoreDuplicates ? [] : [found], error: null }); }
          const row = { id: `row-${list.length + 1}`, ...payload }; list.push(row); return resolve({ data: [row], error: null });
        }
        return resolve({ data: rows, error: null });
      },
    };
    return q;
  };
  return { from, writes };
}

function load(file, db, extra = {}) {
  const exports = {};
  new Function('require', 'exports', transpile(file))(name => {
    if (name === 'server-only') return {};
    if (name === '@/lib/supabase/admin') return { createAdminClient: () => db };
    if (name === '@/lib/whatsapp/agent/explain-only-text') return load('lib/whatsapp/agent/explain-only-text.ts', db);
    if (extra[name]) return extra[name];
    throw new Error(`Unmocked dependency ${name}`);
  }, exports);
  return exports;
}

const signup = { cafeId: 'cafe-1', name: 'كوفي التجربة', phone: '966500000009', activity: 'مقهى', ownerName: 'أبو محمد', hasLogo: true, hasLocation: false, hold: false, gaveUpAt: null };
function waitingMocks({ drafts = 0, signups = [], announced = [] } = {}) {
  return {
    '@/lib/whatsapp/agent/drafts': { pendingDraftCount: async () => drafts, announcePendingDrafts: async () => { announced.push(drafts); return drafts; } },
    '@/lib/whatsapp/agent/signups': { pendingSignups: async () => signups },
  };
}

(async () => {
  let checks = 0;
  const chat = 'c-1';
  // Held while no team message follows the hand-off; released by any team message after it
  {
    const db = fakeDb({ whatsapp_agent_messages: [{ id: 1, chat_id: chat, role: 'team', created_at: '2026-12-05T08:00:00Z' }, { id: 2, chat_id: chat, role: 'customer', created_at: '2026-12-05T10:00:00Z' }] });
    const hold = load('lib/whatsapp/agent/hold.ts', db);
    assert.equal(await hold.heldForTeam(chat, null), false, 'never handed off'); checks++;
    assert.equal(await hold.heldForTeam(chat, '2026-12-05T09:00:00Z'), true, 'the customer writing again does not release it'); checks++;
    assert.equal(await hold.heldForTeam(chat, '2026-12-05T07:00:00Z'), false, 'a team answer after the hand-off releases it'); checks++;
    const broken = { from: () => ({ select() { return this; }, eq() { return this; }, gt() { return this; }, limit() { return Promise.resolve({ data: null, error: { message: 'down' } }); } }) };
    assert.equal(await load('lib/whatsapp/agent/hold.ts', broken).heldForTeam(chat, '2026-12-05T09:00:00Z'), true, 'unreadable stays silent'); checks++;
  }
  // Resuming closes the hand-off and waits exactly one hour
  {
    const db = fakeDb({ whatsapp_agent_chats: [{ chat_id: chat, escalated_at: '2026-12-05T09:00:00Z', paused_until: '2100-01-01T00:00:00Z' }] });
    const before = Date.now(); await load('lib/whatsapp/agent/hold.ts', db).resumeAfterTeam(chat);
    const row = db.writes[0].payload;
    assert.equal(row.escalated_at, null);
    const wait = Date.parse(row.paused_until) - before; assert.ok(wait >= 3_600_000 - 50 && wait <= 3_600_000 + 1000, `one hour, got ${wait}`); checks++;
  }
  // The report slot: noon and midnight Riyadh, first half hour only, covering the previous 12 hours
  {
    const report = load('lib/whatsapp/agent/report.ts', fakeDb({}), { '@/lib/whatsapp/green-api': { BRANDA_TEAM_CHAT_ID: 'team@c.us' }, '@/lib/whatsapp/agent/primary': { sendFromPrimary: async () => 'id' }, ...waitingMocks() });
    const at = iso => report.agentReportSlot(Date.parse(iso));
    assert.equal(at('2026-12-05T08:59:00Z'), null, '11:59 Riyadh');
    const noon = at('2026-12-05T09:00:00Z');
    assert.equal(noon.key, 'agent-report:2026-12-05T12'); assert.equal(noon.noon, true);
    assert.equal(new Date(noon.until).toISOString(), '2026-12-05T09:00:00.000Z'); assert.equal(new Date(noon.since).toISOString(), '2026-12-04T21:00:00.000Z'); checks++;
    assert.equal(at('2026-12-05T09:29:59Z').key, 'agent-report:2026-12-05T12'); assert.equal(at('2026-12-05T09:30:00Z'), null); checks++;
    const midnight = at('2026-12-05T21:10:00Z');
    assert.equal(midnight.key, 'agent-report:2026-12-06T00'); assert.equal(midnight.noon, false); assert.equal(new Date(midnight.since).toISOString(), '2026-12-05T09:00:00.000Z'); checks++;
    assert.equal(at('2026-12-05T15:00:00Z'), null, '18:00 Riyadh'); checks++;
    const text = report.agentReportText({ wrote: 7, open: [{ chatId: '966500000001@c.us', name: 'محل التجربة', since: '2026-12-05T06:00:00Z' }, { chatId: '123456789@lid', name: null, since: '2026-12-05T07:00:00Z' }], brands: ['براند أ', 'براند ب'] }, true, noon.until);
    for (const part of ['عملاء راسلوا: 7', 'استفسارات مفتوحة تنتظر ردك: 2', 'براندات جديدة سجلت: 2', 'براند أ، براند ب', '1. محل التجربة · +966500000001', '2. بدون اسم · رقمه مخفي في واتساب', 'والوكيل يكمل معه بعد ساعة من ردك'])
      assert.ok(text.includes(part), part);
    assert.ok(!/[.,]$/m.test(text), 'no trailing periods or commas'); checks++;
  }
  // Sent once a slot: a second run in the same slot sends nothing; a failed send releases the claim
  {
    const tables = { whatsapp_agent_messages: [], whatsapp_agent_chats: [], cafes: [] };
    const db = fakeDb(tables); const sent = []; let fail = false;
    const report = load('lib/whatsapp/agent/report.ts', db, { '@/lib/whatsapp/green-api': { BRANDA_TEAM_CHAT_ID: 'team@c.us' }, '@/lib/whatsapp/agent/primary': { sendFromPrimary: async (to, text) => { if (fail) return null; sent.push([to, text]); return 'id'; } }, ...waitingMocks() });
    const now = Date.parse('2026-12-05T09:05:00Z');
    fail = true; assert.equal(await report.sendAgentReportIfDue(now), 'not_sent'); assert.equal(tables.whatsapp_agent_messages.length, 0, 'claim released'); fail = false;
    assert.equal(await report.sendAgentReportIfDue(now), 'sent'); assert.equal(sent.length, 1); assert.equal(sent[0][0], 'team@c.us');
    assert.equal(await report.sendAgentReportIfDue(now + 60_000), 'sent_before'); assert.equal(sent.length, 1); checks++;
    assert.equal(await report.sendAgentReportIfDue(Date.parse('2026-12-05T12:00:00Z')), 'not_due'); checks++;
  }
  // 10 in the morning: open questions, then every waiting request as its own message; nothing on an empty morning; once a day
  {
    const tables = { whatsapp_agent_messages: [], whatsapp_agent_chats: [{ chat_id: '966500000001@c.us', customer_name: 'محل', escalated_at: '2026-12-05T05:00:00Z' }], cafes: [] };
    const db = fakeDb(tables); const sent = []; const announced = [];
    const held = { ...signup, cafeId: 'cafe-2', hold: true };
    const report = load('lib/whatsapp/agent/report.ts', db, { '@/lib/whatsapp/green-api': { BRANDA_TEAM_CHAT_ID: 'team@c.us' }, '@/lib/whatsapp/agent/primary': { sendFromPrimary: async (to, text) => { sent.push([to, text]); return 'id'; } }, ...waitingMocks({ drafts: 2, signups: [signup, held], announced }) });
    assert.equal(report.agentMorningSlot(Date.parse('2026-12-05T06:59:00Z')), null, '09:59 Riyadh');
    assert.equal(report.agentMorningSlot(Date.parse('2026-12-05T07:00:00Z')).key, 'agent-morning:2026-12-05');
    assert.equal(report.agentMorningSlot(Date.parse('2026-12-05T07:30:00Z')), null); checks++;
    const at = Date.parse('2026-12-05T07:02:00Z');
    assert.equal(await report.sendAgentMorningIfDue(at), 'sent');
    assert.match(sent[0][1], /استفسارات مفتوحة: 1/); assert.match(sent[0][1], /براندات تنتظر موافقتك: 3/, 'two requests and one signup, the held one left out');
    assert.match(sent[0][1], /جيب لوقو العميل صح/); assert.deepEqual(announced, [2], 'every waiting request re-sent');
    assert.equal(sent.length, 2, 'the header and one signup notice'); assert.match(sent[1][1], /^حساب ينتظر التفعيل: «كوفي التجربة»\nالجوال: \+966500000009/); checks++;
    assert.equal(await report.sendAgentMorningIfDue(at + 60_000), 'sent_before'); assert.equal(sent.length, 2); checks++;
    const empty = load('lib/whatsapp/agent/report.ts', fakeDb({ whatsapp_agent_messages: [], whatsapp_agent_chats: [], cafes: [] }), { '@/lib/whatsapp/green-api': { BRANDA_TEAM_CHAT_ID: 'team@c.us' }, '@/lib/whatsapp/agent/primary': { sendFromPrimary: async () => { throw new Error('nothing to send'); } }, ...waitingMocks() });
    assert.equal(await empty.sendAgentMorningIfDue(at), 'nothing_waiting'); checks++;
    // The signup notice is the one the activation handler reads: its head and its «الجوال:» line
    const signupsSource = fs.readFileSync('lib/whatsapp/agent/signups.ts', 'utf8');
    assert.match(signupsSource, /const NOTICE_HEAD = \/\^\(تسجيل ذاتي جديد ينتظر تفعيل الحساب\|حساب ينتظر التفعيل\)\//);
    assert.match(signupsSource, /notice\.match\(\/الجوال:\\s\*/); checks++;
    // Requests wait for the team: nothing expires them on a schedule or when the team writes
    assert.doesNotMatch(fs.readFileSync('app/api/whatsapp/agent/jobs/route.ts', 'utf8'), /expireDrafts/);
    assert.doesNotMatch(fs.readFileSync('lib/whatsapp/agent/drafts.ts', 'utf8'), /await expireDrafts\(\)/); checks++;
    assert.match(fs.readFileSync('app/api/whatsapp/agent/jobs/route.ts', 'utf8'), /const morning = await step\(\(\) => sendAgentMorningIfDue\(\)\);/); checks++;
  }
  // Wiring: replies, the backstop, follow-ups and signup openers all respect the hold; manual and quoted answers resume after an hour
  {
    const run = fs.readFileSync('lib/whatsapp/agent/run.ts', 'utf8');
    assert.match(run, /return "paused";\s+\/\/[^\n]*\n\s+if \(await heldForTeam\(chatId, \(chat as \{ escalated_at\?: string \| null \}\)\.escalated_at\)\) return "held";/); checks++;
    assert.match(run, /if \(!await heldForTeam\(chat\.chat_id, chat\.escalated_at\)\) waiting\.push\(chat\);/); checks++;
    assert.match(run, /resume: target => resumeAfterTeam\(target\)/); checks++;
    assert.match(run, /if \(decision\.action === "escalate"\) await pauseChat\(chatId, settings\.pause_hours, true\);/, 'escalation still records the hand-off'); checks++;
    assert.match(fs.readFileSync('lib/whatsapp/agent/outreach.ts', 'utf8'), /if \(await heldForTeam\(chatId, chat\?\.escalated_at\)\) continue;/); checks++;
    assert.match(fs.readFileSync('lib/whatsapp/agent/signups.ts', 'utf8'), /if \(await heldForTeam\(chat\.chat_id, chat\.escalated_at\)\) return "talking";/); checks++;
    assert.match(fs.readFileSync('app/api/whatsapp/agent/jobs/route.ts', 'utf8'), /const report = await step\(\(\) => sendAgentReportIfDue\(\)\);/); checks++;
  }
  console.log(`Agent hold and report: ${checks} checks passed; nothing sent`);
})().catch(error => { console.error(error); process.exit(1); });
