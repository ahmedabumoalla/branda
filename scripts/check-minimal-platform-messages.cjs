// Checks the user's plan of 2026-11-22 for what Branda's own numbers send: a reward notice instead of the card
// link, employee addition from notifications, administrator handoff by text and three tutorials after verified self-registration.
// No live request is made and nothing is sent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const transpile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const read = file => fs.readFileSync(file, 'utf8');

(async () => {
  let checks = 0;

  await require('./check-scheduled-card-links.cjs')();
  checks++;

  // Employee additions use the verified notifications sender, including in access-only mode.
  {
    const notify = { idInstance: 'notification-test' };
    let sender = notify, status = 'queued';
    const messages = [];
    const api = {};
    new Function('require', 'exports', transpile('lib/whatsapp/employee-addition.ts'))(name => ({
      'server-only': {},
      '@/lib/whatsapp/notification-sender': { selectNotificationSender: async () => sender },
      '@/lib/whatsapp/green-api': { sendGreenApiCustomerMessage: async (selected, input) => {
        assert.equal(selected, notify); messages.push(input); return { status };
      } },
    })[name], api);
    const employee = { phone: '+966500000001', name: 'Employee', brandName: 'Brand' };
    for (const [access, route] of Object.entries({ cashier: '/cashier/login', sales: '/cashier/login?type=sales', finance: '/cashier/login?type=sales', dashboard: '/login', member: null })) {
      assert.equal(await api.notifyEmployeeAddition({ ...employee, access }), 'queued');
      const last = messages.at(-1);
      assert.equal(last.phone, employee.phone.slice(1));
      assert(last.message.includes(employee.name) && last.message.includes(employee.brandName));
      assert.deepEqual(last.message.split('\n').filter(line => line.startsWith('https://')), route ? ['https://barndaksa.com' + route] : []);
      checks++;
    }
    sender = null;
    assert.equal(await api.notifyEmployeeAddition({ ...employee, access: 'cashier' }), 'unavailable');
    assert.equal(messages.length, 5);
    sender = notify; status = 'unknown';
    assert.equal(await api.notifyEmployeeAddition({ ...employee, access: 'cashier' }), 'unconfirmed');
    assert.equal(messages.length, 6);
    checks++;
  }
  // Public brand registration is a manual WhatsApp handoff.
  {
    const source = read('lib/auth/owner-onboarding.ts');
    assert.doesNotMatch(source, /sendGreenApiOwnerSignupWelcome|sendGreenApiOwnerCompanionGuide|queueOwnerCompanionGuides/);
    assert.doesNotMatch(source, /signInWithPassword|redirectTo: .*dashboard/);
    assert.doesNotMatch(source, /deliverSignupTeamNotice|sendGreenApiOtp|createUser/);
    assert.match(source, /manualOwnerRegistration/);
    checks++;
  }
  // The tutorials page: three videos that exist on disk, shown on the guide page, with a way out for accounts without loyalty
  {
    const component = read('components/dashboard/tutorial-videos.tsx');
    const sources = [...component.matchAll(/src: "(\/guides\/[^"]+\.mp4)"/g)].map(match => match[1]);
    assert.equal(sources.length, 3);
    for (const source of sources) assert.ok(fs.existsSync(`public${source}`), source);
    for (const title of ['كيف تضبط حسابك', 'كيف يسجل الموظف الختم', 'كيف يحمل العميل البطاقة']) assert.ok(component.includes(`title: "${title}"`), title);
    assert.match(component, /preload="metadata"/);
    const page = read('app/dashboard/loyalty/guide/page.tsx');
    assert.match(page, /<TutorialVideos welcome=\{welcome\} \/>/);
    assert.match(page, /if \(welcome\) redirect\("\/dashboard"\);/);
    checks++;
  }
  // The administrator's login text invites a reply and does not enqueue media
  {
    const green = read('lib/whatsapp/green-api.ts');
    assert.ok(green.includes('قدرت تدخل حسابك؟ رد علينا بكلمة تم'));
    assert.doesNotMatch(green, /queueOwnerCompanionGuides|sendGreenApiOwnerSignupWelcome/);
    checks++;
  }

  const config = read('next.config.ts');
  const notices = /BRANDA_REWARD_NOTICES: "(on|off)"/.exec(config)?.[1] ?? 'not declared';
  console.log(`Minimal platform messages: ${checks} checks passed; reward notices in next.config.ts: ${notices}; nothing sent`);
})().catch(error => { console.error(error); process.exit(1); });
