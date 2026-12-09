// Checks the user's instructions of 2026-12-02 for the WhatsApp agent: the closing order of a team answer («كمل»
// goes on with the customer, «اسكت» stays silent for the pause), a team that is always told what happened, map
// links that carry only a place id, and a request sent back to its customer for a clearer logo.
// The real modules run against made-up helpers: no model, no provider and no database is called.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(file, stubs = {}, fetcher = () => { throw new Error('unexpected network'); }) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const resolve = name => {
    if (name in stubs) return stubs[name];
    if (name === 'server-only') return {};
    if (name.startsWith('@/')) return load(name.slice(2) + '.ts', stubs, fetcher);
    return require(name);
  };
  new Function('require', 'exports', 'process', 'fetch', code)(resolve, exports, { env: {} }, fetcher);
  return exports;
}

(async () => {
  let checks = 0;
  const orders = load('lib/whatsapp/agent/team-order.ts');

  // The order is read from the end of the answer only, and never reaches the customer
  for (const [words, text, order] of [
    ['خلاص الفريق بيزبط موقع الفرع نكمل الحين اعداد الحساب كمل محادثتك', 'خلاص الفريق بيزبط موقع الفرع نكمل الحين اعداد الحساب', 'continue'],
    ['السعر 75 ريال في الشهر\nكمل', 'السعر 75 ريال في الشهر', 'continue'],
    ['تمام بنرسل لك الرابط. كمّل معه', 'تمام بنرسل لك الرابط', 'continue'],
    ['أنا بكلمه بنفسي اسكت', 'أنا بكلمه بنفسي', 'silent'],
    ['بتواصل معك بعد شوي لا تتكلم مع العميل', 'بتواصل معك بعد شوي', 'silent'],
    ['حياك الله لا ترد عليه', 'حياك الله', 'silent'],
    ['كمل', '', 'continue'], ['اسكت', '', 'silent'], ['لا تتكلم مع العميل', '', 'silent'], ['كمل محادثتك', '', 'continue'],
    // Words that only look like an order stay in the answer
    ['نكمل الحين اعداد الحساب', 'نكمل الحين اعداد الحساب', null],
    ['الطلب واصل', 'الطلب واصل', null],
    ['ارسل الموقع وبعدها نكمل', 'ارسل الموقع وبعدها نكمل', null],
    ['كمل طلبك من الموقع وبيوصلك', 'كمل طلبك من الموقع وبيوصلك', null],
    ['حياك الله', 'حياك الله', null],
  ]) {
    assert.deepEqual(orders.readTeamOrder(words), { text, order }, words);
    checks++;
  }

  // What happens after the answer: delivered, then on or silent, and the team is told every time
  const run = async (words, { sends = true, file = false } = {}) => {
    const seen = { sent: [], recorded: [], paused: [], resumed: [], said: [] };
    const result = await orders.deliverTeamAnswer({
      send: async (target, text) => { seen.sent.push(text); return sends ? 'provider-id' : null; },
      record: async (target, id, text) => { seen.recorded.push(text); },
      pause: async (target, hours) => { seen.paused.push(hours); },
      resume: async target => { seen.resumed.push(target); },
      say: async line => { seen.said.push(line); },
    }, '971500000001@c.us', words, 1, file);
    return { ...seen, result };
  };
  {
    const x = await run('خلاص الفريق بيزبط موقع الفرع كمل محادثتك');
    assert.deepEqual(x.sent, ['خلاص الفريق بيزبط موقع الفرع'], 'the customer never reads the order');
    assert.equal(x.paused.length, 0); assert.equal(x.resumed.length, 1, 'the agent goes on with the customer');
    assert.match(x.said[0], /وصل ردك للعميل \+971500000001\nوالوكيل يكمل معه بعد ساعة$/); checks++;
  }
  {
    const x = await run('بكلمه أنا اسكت');
    assert.deepEqual(x.sent, ['بكلمه أنا']);
    assert.deepEqual(x.paused, [1], 'silent for the pause, one hour'); assert.equal(x.resumed.length, 0);
    assert.match(x.said[0], /والوكيل ساكت عنه ساعة$/); checks++;
  }
  {
    // Without either word the agent goes on, and the team is reminded of the word that silences it
    const x = await run('السعر 75 ريال');
    assert.deepEqual(x.sent, ['السعر 75 ريال']); assert.equal(x.paused.length, 0); assert.equal(x.resumed.length, 1);
    assert.match(x.said[0], /والوكيل يكمل معه بعد ساعة\. لو تبغاه يسكت عنه اكتب «اسكت» في آخر ردك$/); checks++;
  }
  {
    // The order alone sends the customer nothing
    const on = await run('كمل');
    assert.equal(on.sent.length, 0); assert.equal(on.recorded.length, 0); assert.equal(on.resumed.length, 1);
    assert.equal(on.result, 'order_only'); assert.match(on.said[0], /^تمام، الوكيل يكمل مع العميل/);
    const off = await run('اسكت');
    assert.equal(off.sent.length, 0); assert.deepEqual(off.paused, [1]); assert.match(off.said[0], /^تمام، الوكيل ساكت عن العميل .* ساعة$/); checks++;
  }
  {
    // An answer that did not leave is said, and the agent's state is not touched
    const x = await run('السعر 75 ريال كمل', { sends: false });
    assert.equal(x.result, 'not_sent'); assert.equal(x.recorded.length, 0); assert.equal(x.paused.length + x.resumed.length, 0);
    assert.match(x.said[0], /^ما قدرت أوصل ردك للعميل/); checks++;
  }
  {
    // A photo is an answer by itself, also when its caption is only the order
    const x = await run('اسكت', { file: true });
    assert.equal(x.sent.length, 1); assert.equal(x.sent[0].trim(), ''); assert.deepEqual(x.paused, [1]); assert.equal(x.result, 'delivered'); checks++;
  }

  // A link from the Google Maps app that names the place and carries only its id still gives the place's position
  {
    const hops = {
      'https://maps.app.goo.gl/iWRMbQbuJu9mRcQ68?g_st=ic': 'https://maps.google.com?q=Sham+Cafe+-+Al+Etihad+Street+-+Al+Rashidiya+1+-+Ajman&ftid=0x3e5f59e3226631db:0xce4bcae653bdc520&entry=gps',
    };
    let asked = 0;
    const maps = load('lib/whatsapp/agent/maps.ts', {}, async url => {
      asked++;
      const next = hops[String(url)];
      return { status: next ? 302 : 200, headers: { get: name => (name === 'location' ? next ?? null : null) }, body: { cancel: async () => undefined } };
    });
    assert.equal(maps.findMapLink('اللوكيشن https://maps.app.goo.gl/iWRMbQbuJu9mRcQ68?g_st=ic'), 'https://maps.app.goo.gl/iWRMbQbuJu9mRcQ68?g_st=ic');
    const place = await maps.resolveMapLink('https://maps.app.goo.gl/iWRMbQbuJu9mRcQ68?g_st=ic');
    assert.ok(Math.abs(place.lat - 25.3967) < 0.002 && Math.abs(place.lng - 55.4152) < 0.002, 'the cafe in Ajman, from its place id alone');
    assert.match(place.finalUrl, /Sham Cafe - Al Etihad Street/);
    assert.equal(asked, 1, 'the walk stops at the first address that says where the place is'); checks++;
    // Known places, and coordinates written in the address still win over the id
    const ny = maps.placeIdCoordinates('https://www.google.com/maps?ftid=0x89c259a9b3117469:0xd134e199a405a163');
    assert.ok(Math.abs(ny.lat - 40.7484) < 0.002 && Math.abs(ny.lng + 73.9857) < 0.002);
    const written = await maps.resolveMapLink('https://www.google.com/maps/place/X/@24.7,46.6,17z/data=!3m1!4b1!4m6!3m5!1s0x3e5f59e3226631db:0xce4bcae653bdc520!8m2!3d24.7136!4d46.6753');
    assert.deepEqual([written.lat, written.lng], [24.7136, 46.6753]);
    assert.equal(maps.placeIdCoordinates('https://www.google.com/maps?q=Riyadh'), null);
    assert.equal(maps.placeIdCoordinates('https://www.google.com/maps?ftid=0x0:0x1'), null); checks++;
  }

  // The wiring: the agent's main file delivers team answers through the order, tells the team about files, and the
  // notice says which words to use
  {
    const run_ = fs.readFileSync('lib/whatsapp/agent/run.ts', 'utf8');
    assert.match(run_, /async function relayTeamAnswer\(target: string, words: string, pauseHours: number\) \{\s+await deliverTeamAnswer\(teamAnswerDeps\(\), target, words, pauseHours\);/);
    assert.match(run_, /واكتب في آخر ردك «كمل» فيكمل الوكيل مع العميل، أو «اسكت» فيسكت عنه ساعة/);
    assert.match(run_, /if \(!quoted && bare\.order && !bare\.text\)/, 'a bare order without a quote is about the customer the team deals with');
    assert.match(run_, /await relayTeamFile\(target, message, settings\.pause_hours\)/);
    assert.match(run_, /وصلتني رسالتك لكن ما أقدر أقراها بهالشكل/, 'a team message the agent cannot read is answered, never dropped');
    // A message typed by hand inside the customer's own chat still pauses the agent: nothing can be added to it
    // A hand-written message pauses the agent, except the idle-owner reminder and its clip (user's word of 2026-12-04)
    // User's word of 2026-12-09: a chat handed to him stays with him, even when he writes by hand, until he says «كمل»
    assert.match(run_, /event\.typeWebhook === "outgoingMessageReceived"[\s\S]{0,1400}if \(!reengage && !await heldUntilWord\(chatId\)\.catch\(\(\) => true\)\) await resumeAfterTeam\(chatId\);/, "the team wrote by hand: a chat not held resumes an hour later"); checks++;
    assert.match(run_, /const REENGAGE = \/باقي لك ثلاث خطوات\|حسابك في برندة جاهز\//); checks++;
    assert.match(run_, /reengaged \? REENGAGE_CONTEXT : ""/); checks++;
    assert.match(run_, /isNew && !reengaged \? "هذه محادثة جديدة: ابدأ بالترحيب"/); checks++;
    const drafts = fs.readFileSync('lib/whatsapp/agent/drafts.ts', 'utf8');
    assert.match(drafts, /action: z\.enum\(\["approve", "reject", "edit", "ask_customer", "original_logo", "unclear"\]\)/);
    assert.match(drafts, /if \(decision\.action === "ask_customer"\) \{[\s\S]{0,900}sendFromPrimary\(draft\.chat_id, note\)/, 'the request goes back to its own customer');
    assert.match(drafts, /أول ما يرسل اللوقو الجديد أحدث الطلب وأرسله لك من جديد/, 'the team is told what was done');
    assert.match(drafts, /refreshDraftLogo\(open as DraftRow\)/, 'an open request takes the customer\'s newer logo');
    // Written without quoting the request, a logo instruction is still about the only open request
    const command = drafts.match(/\|\| \(\/\^\((ارجع[^)]*)\)\(\\s\|\$\)\/\.test\(command\) && \/\(([^)]*شعار)\)\/\.test\(command\)\)/);
    assert.ok(command, 'the logo command is recognised');
    const starts = new RegExp('^(' + command[1] + ')(\\s|$)'), logo = new RegExp('(' + command[2] + ')');
    for (const words of ['ارجع للعميل اطلب اللوجو يكون واضح', 'عدل اللوقو مو مفرغ صح', 'اطلب منه شعار أوضح']) assert.ok(starts.test(words) && logo.test(words), words);
    for (const words of ['اللوقو حلو', 'ارجع للعميل وقل له السعر']) assert.ok(!(starts.test(words) && logo.test(words)), words);
    const knowledge = fs.readFileSync('lib/whatsapp/agent/knowledge.ts', 'utf8');
    assert.match(knowledge, /تجهيز بطاقة الولاء مع صاحب الحساب باحتراف:/);
    assert.match(knowledge, /من قسم «مزايا بطاقة الولاء» فقط/, 'the features themselves stay in the one list');
    assert.ok(knowledge.includes('${rewardsKnowledge()}')); checks++;
  }

  // User's word of 2026-12-09: with hold and release, an answer without «كمل» keeps the chat with the team and «كمل»
  // lets the agent go on at once, explaining only. The order is read the same way
  {
    const runHeld = async words => {
      const seen = { sent: [], held: [], released: [], paused: [], resumed: [], said: [] };
      const result = await orders.deliverTeamAnswer({
        send: async (target, text) => { seen.sent.push(text); return 'provider-id'; },
        record: async () => undefined,
        pause: async (target, hours) => { seen.paused.push(hours); },
        resume: async target => { seen.resumed.push(target); },
        hold: async target => { seen.held.push(target); },
        release: async target => { seen.released.push(target); },
        say: async line => { seen.said.push(line); },
      }, '966500000001@c.us', words, 1);
      return { ...seen, result };
    };
    const plain = await runHeld('السعر 75 ريال');
    assert.deepEqual(plain.sent, ['السعر 75 ريال']); assert.equal(plain.held.length, 1); assert.equal(plain.released.length + plain.resumed.length + plain.paused.length, 0);
    assert.match(plain.said[0], /والوكيل موقف عنه لين تقول له\nولما تبغاه يكمل معه شرح النظام اكتب «كمل مع الرقم \+966500000001» أو «كمل» في آخر ردك$/); checks++;
    const on = await runHeld('السعر 75 ريال كمل');
    assert.deepEqual(on.sent, ['السعر 75 ريال']); assert.equal(on.released.length, 1); assert.equal(on.held.length, 0);
    assert.match(on.said[0], /والوكيل يكمل معه شرح النظام فقط$/); checks++;
    const quiet = await runHeld('اسكت');
    assert.equal(quiet.sent.length, 0); assert.equal(quiet.held.length, 1); assert.equal(quiet.result, 'order_only'); checks++;
  }

  // «كمل مع الرقم …» and «كمل مع العميل فلان» in the team chat, and the words that are not this order
  {
    const text = load('lib/whatsapp/agent/explain-only-text.ts');
    const explain = load('lib/whatsapp/agent/explain-only.ts', {
      '@/lib/supabase/admin': { createAdminClient: () => { throw new Error('no database in checks'); } },
      '@/lib/whatsapp/agent/explain-only-text': text,
      '@/lib/whatsapp/agent/dialect': { accountPhone: raw => { let d = String(raw).replace(/\D/g, '').replace(/^00/, ''); if (/^05\d{8}$/.test(d)) d = '966' + d.slice(1); return /^[1-9]\d{8,14}$/.test(d) ? d : null; } },
    });
    const read = explain.readContinueCommand;
    assert.deepEqual(read('كمل مع الرقم 0501234567'), { phones: ['0501234567', '966501234567'], name: null });
    assert.ok(read('كمل رد على +966 50 123 4567').phones.includes('966501234567'));
    assert.ok(read('كمل مع ٠٥٠١٢٣٤٥٦٧').phones.includes('966501234567'), 'Arabic digits');
    assert.ok(read('كمل مع الرقم 970599123456').phones.includes('972599123456'), 'a Palestinian mobile in both forms');
    assert.deepEqual(read('كمل مع العميل أبو فهد'), { phones: [], name: 'أبو فهد' });
    assert.deepEqual(read('كمل رد على «مقهى الورد»'), { phones: [], name: 'مقهى الورد' });
    for (const words of ['كمل', 'كمل معه', 'كمل مع العميل', 'كمل محادثتك', 'السعر 75 ريال كمل', 'كمل مع العميل وقل له السعر 75 ريال في الشهر والشهر الأول مجاني', 'نكمل الحين مع الحساب', 'ارجع للعميل وقل له السعر'])
      assert.equal(read(words), null, words);
    checks++;
    // The first answer says it is automatic, once, in the customer's language
    assert.match(text.withDisclosure('هلا والله', false), /^🤖 هذا رد آلي من برندة[\s\S]*اكتب «أبغى أتواصل مع الفريق»[\s\S]*\n\nهلا والله$/);
    assert.equal(text.withDisclosure('هلا والله', true), 'هلا والله');
    assert.match(text.withDisclosure('Hello', false), /^🤖 This is an automated reply from Branda/);
    assert.equal(text.withDisclosure('وصل طلبك', false, true), '🤖 هذا رد آلي من برندة يشرح لك طريقة عمل النظام\n\nوصل طلبك', 'handed over: no line on how to reach the team');
    assert.equal(text.disclosedIn([{ role: 'agent', body: '🤖 هذا رد آلي من برندة يشرح' }]), true);
    assert.equal(text.disclosedIn([{ role: 'team', body: 'رد آلي من برندة' }]), false);
    assert.equal(text.handedOverReply('أبشر بنفتح لك الحساب'), 'وصل طلبك لفريق برندة وبيتواصلون معك قريب'); checks++;
    // The rule reaches the model and the code holds it whatever the model chose
    const run_ = fs.readFileSync('lib/whatsapp/agent/run.ts', 'utf8');
    assert.ok(fs.readFileSync('lib/whatsapp/agent/knowledge.ts', 'utf8').includes('${EXPLAIN_ONLY ? EXPLAIN_ONLY_RULES : ""}`;'));
    assert.match(run_, /if \(EXPLAIN_ONLY && \(decision\.action === "setup" \|\| decision\.action === "lead" \|\| decision\.renewal !== "none"\)\) \{[\s\S]{0,900}decision\.action = "escalate";\s+decision\.renewal = "none";/);
    assert.match(run_, /if \(EXPLAIN_ONLY && await handleContinueOrder\(providerId, message\.body, line\)\) return null;\s+\/\/ An answer to a registration notice/, 'the order is read before any other team handler');
    assert.match(run_, /neq\("role", "notice"\)\.neq\("kind", RELEASE_KIND\)/, 'the release row never reaches the model');
    assert.match(run_, /export async function revisitOpenHandoffs\(\) \{\s+\/\/[^\n]*\n\s+if \(EXPLAIN_ONLY\) return "explain_only";/);
    assert.match(fs.readFileSync('app/api/whatsapp/agent/jobs/route.ts', 'utf8'), /const outreach = EXPLAIN_ONLY \? "explain_only" as const : await step/);
    assert.match(fs.readFileSync('lib/whatsapp/agent/hold.ts', 'utf8'), /if \(EXPLAIN_ONLY && Date\.parse\(escalatedAt\) >= Date\.parse\(HOLD_UNTIL_WORD_FROM\)\) return true;/); checks++;
  }

  // User's word of 2026-12-02: a customer whose activity is not in our list never hears that we do not serve it.
  // The agent takes the activity and the brand's name, logo and location, and the team decides
  {
    const knowledge = fs.readFileSync('lib/whatsapp/agent/knowledge.ts', 'utf8');
    assert.match(knowledge, /# نشاط خارج القائمة\r?\n/);
    assert.match(knowledge, /لا تقل للعميل إن نشاطه مو من الأنشطة اللي نخدمها/);
    assert.match(knowledge, /اختر lead واكتب نشاطه بكلماته في category_hint/);
    assert.doesNotMatch(knowledge, /وادعه يبدأ الشهر المجاني ويجربها بنفسه، والفريق يحدد معه السعر/, 'the old wording that named the activity as outside our list is gone');
    assert.match(knowledge, /غير موجود في قائمة الأنشطة أعلاه: لا تعطي سعر/, 'no price for an activity outside the list: the user\'s own rule stays');
    const drafts = fs.readFileSync('lib/whatsapp/agent/drafts.ts', 'utf8');
    assert.match(drafts, /نشاط جديد مو مسجل عندنا/);
    assert.match(drafts, /تبغى أنشئ له حساب؟ رد «موافق» وأنشئه بتصنيف جديد باسم نشاطه/, 'the team is asked whether to open the account');
    assert.match(drafts, /draft = await nameNewActivity\(draft\);\s+const result = await approveDraft/, 'a yes needs no category first');
    assert.match(fs.readFileSync('lib/whatsapp/agent/team-chat.ts', 'utf8'), /const ready = await nameNewActivity\(draft\);/); checks++;
  }

  console.log(`Agent team orders, map place ids and request logos: ${checks} checks passed; nothing sent`);
})().catch(error => { console.error(error); process.exit(1); });
