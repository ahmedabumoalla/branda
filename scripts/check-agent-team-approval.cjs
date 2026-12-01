// Checks what a yes from the team does to a registered account that waits for activation (user's word of
// 2026-12-01: «اقول له موافق ويفعل الحساب»). The real handler runs against a made-up team chat and a made-up
// list of waiting accounts: no model, no provider and no database is called.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const TEAM = '966508424401@c.us';

function load(file, stubs) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const resolve = name => {
    if (name in stubs) return stubs[name];
    if (name === 'server-only') return {};
    if (name.startsWith('@/')) return load(name.slice(2) + '.ts', stubs);
    return require(name);
  };
  new Function('require', 'exports', 'process', code)(resolve, exports, { env: {} });
  return exports;
}

const notice = (name, phone) => ['تسجيل ذاتي جديد ينتظر تفعيل الحساب', 'العلامة: ' + name, 'المسؤول: فلان', 'الجوال: +' + phone, 'النشاط: مطاعم', 'الدولة: السعودية'].join('\n');
const ready = (name, phone) => [`حساب ينتظر التفعيل: «${name}» أكد بياناته وجاهز للتفعيل`, 'الجوال: +' + phone, 'رد باقتباس هذي الرسالة: فعّله الحين'].join('\n');
const draft = 'طلب حساب جديد من الوكيل 🎉\nاسم البراند: بيت الكيك\nالرقم: +966500000031\nرد «موافق» وأنشئ الحساب';
const account = (name, phone) => ({ cafeId: 'cafe-' + phone, name, phone, createdAt: '2026-12-01T06:00:00.000Z', category: 'restaurants', attempts: 0 });
const A = '966500000021', B = '966500000022';

/** One made-up moment: what our number sent in the team chat, oldest first, and the accounts that wait. */
function world({ sent = [], waiting = [], quotedText = null, known = false, model = null, ownerTalking = false }) {
  const state = { said: [], activated: [], model: 0, waiting: [...waiting] };
  const rows = table => table === 'whatsapp_agent_messages' && known ? [{ id: 1 }]
    : table === 'whatsapp_agent_chats' && ownerTalking ? [{ chat_id: A + '@c.us', last_in_at: '2026-12-01T07:00:00.000Z', paused_until: null, line: ownerTalking === 'notifications' ? 'notifications' : 'primary' }] : [];
  const query = table => {
    const q = {
      select: () => q, eq: () => q, in: () => q, is: () => q, gt: () => q, limit: () => q, order: () => q, update: () => q,
      upsert: async () => ({ error: null }), insert: async () => ({ error: null }), maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows(table), error: null }).then(resolve, reject),
    };
    return q;
  };
  const admin = {
    from: query,
    rpc: async (name, args) => {
      if (name === 'agent_pending_signups') return { data: state.waiting.filter(row => !args.p_phone || row.phone === args.p_phone), error: null };
      if (name === 'agent_activate_signup') {
        state.activated.push(args.p_phone);
        state.waiting = state.waiting.filter(row => row.phone !== args.p_phone);
        return { data: 'activated', error: null };
      }
      throw new Error('unexpected database call ' + name);
    },
  };
  const module = load('lib/whatsapp/agent/signups.ts', {
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/whatsapp/green-api': { BRANDA_TEAM_CHAT_ID: TEAM },
    '@/lib/whatsapp/agent/brain': { structuredCall: async () => { state.model++; if (!model) throw new Error('the model must not be asked here'); return model; } },
    '@/lib/whatsapp/agent/primary': {
      // The primary number is not linked: the agent may answer, and may not start a chat
      canStartChats: async () => false,
      lineOfChat: async () => ownerTalking === 'notifications' ? 'notifications' : 'primary',
      primaryChatFor: async phone => phone + '@c.us',
      primaryChatHistory: async () => sent.map((text, index) => ({ mine: !text.startsWith('المدير: '), text: text.replace(/^المدير: /, ''), quoted: null, at: index, id: 'm' + index })),
      primaryMessageText: async () => quotedText,
      sendFromPrimary: async (chatId, message, line) => { state.said.push({ chatId, message, line }); return 'sent-' + state.said.length; },
    },
  });
  return { state, handle: (text, quoted = null) => module.handleTeamSignupMessage(text, quoted), tell: module.tellActivatedOwner };
}

(async () => {
  let checks = 0;
  const toTeamOnly = state => state.said.every(item => item.chatId === TEAM);

  // A bare yes right after the notice activates that account, tells the team, and writes nothing to its owner
  for (const word of ['موافق', 'موافق ✅', 'اوافق', 'اعتمده', 'فعله', 'فعّله الحين']) {
    const x = world({ sent: [notice('كوفي الندى', A)], waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle(word), true, word);
    assert.deepEqual(x.state.activated, [A], word);
    assert.equal(x.state.model, 0);
    assert.equal(x.state.said.length, 1);
    assert.match(x.state.said[0].message, /تفعّل حساب «كوفي الندى»/);
    assert.match(x.state.said[0].message, /بدون ما نراسل صاحبه/);
    assert.ok(toTeamOnly(x.state), 'the owner is not messaged');
    checks++;
  }
  // The agent's own «جاهز للتفعيل» notice is answered the same way
  {
    const x = world({ sent: [ready('كوفي الندى', A)], waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle('موافق'), true);
    assert.deepEqual(x.state.activated, [A]); checks++;
  }
  // An owner who is already talking to us is answered in their own chat, never on a forced number
  {
    const x = world({ sent: [notice('كوفي الندى', A)], waiting: [account('كوفي الندى', A)], ownerTalking: true });
    assert.equal(await x.handle('موافق'), true);
    assert.deepEqual(x.state.activated, [A]);
    const toOwner = x.state.said.filter(item => item.chatId !== TEAM);
    assert.equal(toOwner.length, 1);
    assert.equal(toOwner[0].chatId, A + '@c.us');
    assert.equal(toOwner[0].line, undefined, 'the answer leaves on the number the owner wrote to');
    assert.match(toOwner[0].message, /تم تفعيل حسابك/); checks++;
  }
  // An owner who is talking to us on the notifications number gets no activation message from it (user's word
  // of 2026-12-01): the account is activated and only the team is told
  for (const [word, quoted, quotedText] of [['موافق', null, null], ['تمام', 'quoted-notice-id-0001', notice('كوفي الندى', A)]]) {
    const x = world({ sent: quoted ? [] : [notice('كوفي الندى', A)], quotedText, waiting: [account('كوفي الندى', A)], ownerTalking: 'notifications' });
    assert.equal(await x.handle(word, quoted), true);
    assert.deepEqual(x.state.activated, [A]);
    assert.ok(toTeamOnly(x.state), 'the notifications number sends the owner no activation message');
    assert.equal(x.state.said.length, 1);
    assert.match(x.state.said[0].message, /تفعّل حساب «كوفي الندى» بدون ما نراسل صاحبه/); checks++;
  }
  // The rule is held where the message is written too, whoever calls it
  {
    const x = world({ ownerTalking: 'notifications' });
    assert.equal(await x.tell(A, 'own_password', A + '@c.us'), false);
    assert.equal(x.state.said.length, 0);
    const y = world({ ownerTalking: true });
    assert.equal(await y.tell(A, 'own_password', A + '@c.us'), true);
    assert.equal(y.state.said.length, 1); checks++;
  }
  // A yes belongs to the last thing our number sent: after an account request or an answer of the agent it is not ours
  for (const last of [draft, '✅ تفعّل حساب «ركن الشاورما» بدون ما نراسل صاحبه', 'تبغاني أضيفه كتصنيف جديد؟']) {
    const x = world({ sent: [notice('كوفي الندى', A), last], waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle('موافق'), false, last.slice(0, 30));
    assert.deepEqual(x.state.activated, []);
    assert.equal(x.state.said.length, 0); checks++;
  }
  // What the manager wrote himself does not hide the notice
  {
    const x = world({ sent: [notice('كوفي الندى', A), 'المدير: لحظة أشوفه'], waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle('موافق'), true);
    assert.deepEqual(x.state.activated, [A]); checks++;
  }
  // A word that may only acknowledge, and anything longer, is left to the team's conversation
  for (const word of ['تمام', 'اوكي', 'ok', 'تم', 'موافق بس غير تصنيفه', 'مين هذا', 'لا']) {
    const x = world({ sent: [notice('كوفي الندى', A)], waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle(word), false, word);
    assert.deepEqual(x.state.activated, [], word);
    assert.equal(x.state.said.length, 0); checks++;
  }
  // Two notices in a row for accounts that both wait: nothing is activated on a guess
  {
    const x = world({ sent: [notice('كوفي الندى', A), notice('ركن الشاورما', B)], waiting: [account('كوفي الندى', A), account('ركن الشاورما', B)] });
    assert.equal(await x.handle('موافق'), true);
    assert.deepEqual(x.state.activated, []);
    assert.equal(x.state.said.length, 1);
    assert.match(x.state.said[0].message, /باقتباس/);
    assert.match(x.state.said[0].message, /كوفي الندى/); assert.match(x.state.said[0].message, /ركن الشاورما/); checks++;
  }
  // Two notices in a row, one account already activated: the yes is for the one that still waits
  {
    const x = world({ sent: [notice('كوفي الندى', A), notice('ركن الشاورما', B)], waiting: [account('ركن الشاورما', B)] });
    assert.equal(await x.handle('موافق'), true);
    assert.deepEqual(x.state.activated, [B]); checks++;
  }
  // The notice's account no longer waits, or no notice is there: not ours
  for (const sent of [[notice('كوفي الندى', A)], []]) {
    const x = world({ sent, waiting: [] });
    assert.equal(await x.handle('موافق'), false);
    assert.equal(x.state.said.length, 0); checks++;
  }

  // Quoting the notice: any short agreement activates, with no model call
  for (const word of ['موافق', 'تمام', 'اوكي', 'OK 👍', 'فعّله']) {
    const x = world({ quotedText: notice('كوفي الندى', A), waiting: [account('كوفي الندى', A)] });
    assert.equal(await x.handle(word, 'quoted-notice-id-0001'), true, word);
    assert.deepEqual(x.state.activated, [A], word);
    assert.equal(x.state.model, 0);
    assert.ok(toTeamOnly(x.state)); checks++;
  }
  // Quoting the notice with other words: the reading decides. Activation with an instruction keeps the instruction
  {
    const x = world({ quotedText: notice('كوفي الندى', A), waiting: [account('كوفي الندى', A)], model: { intent: 'activate_now', note: 'نشاطه مطاعم' } });
    assert.equal(await x.handle('موافق عليه ونشاطه مطاعم', 'quoted-notice-id-0001'), true);
    assert.equal(x.state.model, 1);
    assert.deepEqual(x.state.activated, [A]); checks++;
  }
  // Asked to contact the owner while the primary number is not linked: no chat is started from another number
  {
    const x = world({ quotedText: notice('كوفي الندى', A), waiting: [account('كوفي الندى', A)], model: { intent: 'proceed', note: '' } });
    assert.equal(await x.handle('تواصل معه واطلب اللوقو', 'quoted-notice-id-0001'), true);
    assert.deepEqual(x.state.activated, []);
    assert.equal(x.state.said.length, 1);
    assert.ok(toTeamOnly(x.state), 'no message leaves for the owner');
    assert.match(x.state.said[0].message, /ما راسلنا/); checks++;
  }
  {
    const x = world({ quotedText: notice('كوفي الندى', A), waiting: [account('كوفي الندى', A)], model: { intent: 'hold', note: '' } });
    assert.equal(await x.handle('لا تفعله هذا مكرر', 'quoted-notice-id-0001'), true);
    assert.deepEqual(x.state.activated, []);
    assert.ok(toTeamOnly(x.state)); checks++;
  }
  // A quoted customer notice, or a quoted message that is not a registration notice, is not ours
  {
    const x = world({ quotedText: notice('كوفي الندى', A), waiting: [account('كوفي الندى', A)], known: true });
    assert.equal(await x.handle('موافق', 'quoted-notice-id-0001'), false);
    const y = world({ quotedText: 'استفسار يحتاج ردك\nالعميل: +966500000041', waiting: [account('كوفي الندى', A)] });
    assert.equal(await y.handle('موافق', 'quoted-notice-id-0001'), false);
    assert.deepEqual([...x.state.activated, ...y.state.activated], []); checks++;
  }
  // The reading's own instructions: an agreement activates, and contacting the owner needs the word
  {
    const source = fs.readFileSync('lib/whatsapp/agent/signups.ts', 'utf8');
    assert.match(source, /- activate_now: المدير موافق على الحساب/);
    assert.match(source, /- proceed: المدير طلب صراحة/);
    assert.doesNotMatch(source, /رد بموافقة قصيرة مثل «موافق» أو «تمام» بدون تفاصيل/, 'an approval no longer means contacting the owner');
    checks++;
  }

  console.log(`Agent team approval: ${checks} checks passed; nothing sent`);
})().catch(error => { console.error(error); process.exit(1); });
