// Checks the user's plan of 2026-11-22 for what Branda's own numbers send: a reward notice instead of the card
// link, no cashier welcome, administrator handoff by text and three tutorials after verified self-registration.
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

  // Cashier added: no welcome message while the switch is on, the owner is told to share the link
  {
    const source = read('lib/data/loyalty-cards.ts');
    assert.match(source, /if \(process\.env\.BRANDA_ACCESS_MESSAGES_ONLY\?\.trim\(\) === "true"\) whatsappStatus = "code_only";\s*else if \(isGreenApiConfigured\(\)\) \{/);
    const page = read('components/dashboard/pages/operational-cashier-page.tsx');
    assert.match(page, /result\.whatsappStatus === "code_only"\s*\? "تم إنشاء حساب الموظف شارك رابط الكاشير معه ويدخل برقم جواله ورمز التحقق الذي يصله على واتساب"/);
    checks++;
  }
  // Self-signup now ends with a receipt. The activation transaction schedules owner tutorials.
  {
    const source = read('lib/auth/owner-onboarding.ts');
    assert.doesNotMatch(source, /sendGreenApiOwnerSignupWelcome|sendGreenApiOwnerCompanionGuide|queueOwnerCompanionGuides/);
    assert.doesNotMatch(source, /signInWithPassword|redirectTo: .*dashboard/);
    assert.match(source, /deliverSignupTeamNotice\(proof\.id\)/);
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
