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

  // User's word of 2026-12-04 («رسالة الترحيب بالكاشير شيلها»): no welcome message when an employee is added,
  // from any Branda number. The employee signs in with a verification code
  {
    assert.ok(!fs.existsSync('lib/whatsapp/employee-addition.ts'));
    for (const file of ['lib/data/loyalty-cards.ts', 'lib/data/finance-access.ts', 'lib/staff/brand-staff-server.ts']) {
      const source = read(file);
      assert.doesNotMatch(source, /notifyEmployeeAddition|sendGreenApi(Sales|LinkedSales)?CashierWelcome|selectNotificationSender/, file);
    }
    checks++;
  }
  // Every account activation message carries the tutorials page link (user's word of 2026-12-04)
  {
    const link = /\$\{OWNER_GUIDES_LINK\}/;
    assert.match(read('lib/whatsapp/green-api.ts'), link);
    assert.match(read('lib/whatsapp/agent/signups.ts'), link);
    assert.match(read('lib/whatsapp/agent/drafts.ts'), link);
    assert.match(read('lib/whatsapp/owner-guide.ts'), /OWNER_GUIDES_LINK = "https:\/\/barndaksa\.com\/guides"/);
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
