// Checks the incident switch BRANDA_ACCESS_MESSAGES_ONLY: while it is on, only verification codes and the login
// message an administrator sends to a brand owner leave Branda's own numbers. No live request is made.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const base = {
  GREEN_API_API_URL: 'https://1100.api.greenapi.com', GREEN_API_ID_INSTANCE: '111', GREEN_API_API_TOKEN_INSTANCE: 'primary-secret',
  GREEN_API_MEDIA_URL: 'https://1100.media.greenapi.com',
  GREEN_API_OTP_BACKUP_API_URL: 'https://7700.api.greenapi.com', GREEN_API_OTP_BACKUP_ID_INSTANCE: '222', GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE: 'backup-secret',
  GREEN_API_OTP_BACKUP_MEDIA_URL: 'https://7700.media.greenapi.com',
};
const standby = { apiUrl: base.GREEN_API_OTP_BACKUP_API_URL, idInstance: '222', apiTokenInstance: base.GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE };
const paused = { ...base, BRANDA_ACCESS_MESSAGES_ONLY: 'true' };
// The owner tutorials message is stopped since 2026-12-02. The cases that describe the message itself declare it on
const guidesOn = { ...paused, BRANDA_OWNER_GUIDES_MESSAGE: 'on' };

function load(file, env, fetcher, stubs = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const resolve = name => {
    if (name in stubs) return stubs[name];
    if (name === 'server-only') return {};
    if (name.startsWith('@/')) return load(name.slice(2) + '.ts', env, fetcher, stubs);
    return require(name);
  };
  new Function('require', 'exports', 'process', 'fetch', 'setTimeout', code)(resolve, exports, { env }, fetcher, fn => { fn(); return 0; });
  return exports;
}

// `notify` stands for the notifications number's instance (333 in the cases below) and `notifyState` for its link
function api(env, { primary = 'authorized', backup = 'authorized', whatsapp, notify, notifyState = 'authorized' } = {}) {
  const calls = [];
  const stubs = notify === undefined ? {} : { '@/lib/whatsapp/notification-sender': { selectNotificationSender: async () => notify } };
  const module = load('lib/whatsapp/green-api.ts', env, async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('getStateInstance')) return Response.json({ stateInstance: url.includes('waInstance222') ? backup : url.includes('waInstance111') ? primary : notifyState });
    // Which WhatsApp form holds a Palestinian mobile's account: answered only where a case sets it
    if (whatsapp && url.includes('/checkWhatsapp/')) return Response.json({ existsWhatsapp: whatsapp(String(JSON.parse(init.body).phoneNumber)) });
    return Response.json({ idMessage: 'ack' });
  }, stubs);
  return { module, calls, posts: () => calls.filter(call => call.method === 'POST') };
}

const phone = '966500000001';
const pdf = new TextEncoder().encode('%PDF-1.7 fixture');
const trial = { phone, brandName: 'Example', password: 'fixture-only', startsTrial: false };

(async () => {
  let checks = 0;
  {
    const service = api(paused);
    const finishes = [];
    const admin = { rpc: async (name, args) => {
      if (name === 'claim_brand_whatsapp_link_notice') return { data: { id: 'job', attempt: 'attempt', brandName: 'Fixture Brand', phone } };
      assert.equal(name,'finish_brand_whatsapp_link_notice');
      finishes.push(args);
      return { data: finishes.length > 1 };
    }};
    const worker = load('lib/whatsapp/brand-link-team-notice.ts', paused, undefined, {
      '@/lib/supabase/admin': { createAdminClient: () => admin }, '@/lib/whatsapp/green-api': service.module,
    });
    assert.equal(await worker.deliverBrandLinkTeamNotice(),true);
    assert.equal(service.posts().length,1);
    const {url,body} = service.posts()[0];
    assert(url.includes('waInstance111'));
    assert.equal(body.chatId,'966508424401@c.us');
    assert(body.message.includes('Fixture Brand') && body.message.includes('+'+phone));
    assert.deepEqual(finishes,[{ p_id:'job', p_attempt:'attempt', p_result:'sent' },finishes[0]]);
    checks++;
  }
  for (const state of ['authorized','notAuthorized']) {
    const service = api(paused, { primary: state });
    const result = await service.module.sendSignupNoticeFromPrimary('Internal signup fixture');
    const accepted = state === 'authorized';
    assert.equal(result, accepted ? 'sent' : 'pending');
    assert.equal(service.posts().length, accepted ? 1 : 0);
    assert(service.calls.every(call => call.url.includes('waInstance111')));
    if (accepted) assert.equal(service.posts()[0].body.chatId, '966508424401@c.us');
    checks++;
  }
  // User's word of 2026-12-01, with the primary number restricted: the team's notice leaves from the notifications
  // number while the primary number cannot send, to the team's phone only. The first standby never carries it.
  {
    const notify = { apiUrl: 'https://3300.api.greenapi.com', idInstance: '333', apiTokenInstance: 'notify-secret' };
    const down = api(paused, { primary: 'notAuthorized', notify });
    assert.equal(await down.module.sendSignupNoticeFromPrimary('Internal signup fixture'), 'sent');
    assert.equal(down.posts().length, 1);
    assert.ok(down.posts()[0].url.includes('waInstance333/sendMessage'));
    assert.equal(down.posts()[0].body.chatId, '966508424401@c.us');
    assert.ok(down.calls.every(call => !call.url.includes('waInstance222')), 'the first standby is not asked');
    checks++;
    const up = api(paused, { notify });
    assert.equal(await up.module.sendSignupNoticeFromPrimary('Internal signup fixture'), 'sent');
    assert.ok(up.calls.every(call => call.url.includes('waInstance111')), 'a linked primary number sends the notice itself');
    checks++;
    const both = api(paused, { primary: 'notAuthorized', notify, notifyState: 'notAuthorized' });
    assert.equal(await both.module.sendSignupNoticeFromPrimary('Internal signup fixture'), 'pending');
    assert.equal(both.posts().length, 0, 'nothing is queued on a number that is not linked');
    checks++;
    const stopped = api({ ...paused, GREEN_API_TEMPORARY_BACKUP_ONLY: 'true' }, { notify });
    assert.equal(await stopped.module.sendSignupNoticeFromPrimary('Internal signup fixture'), 'sent');
    assert.equal(stopped.posts().length, 1);
    assert.ok(stopped.calls.every(call => call.url.includes('waInstance333')), 'a primary number that is switched off is not asked');
    checks++;
    const missing = api(paused, { primary: 'notAuthorized', notify: null });
    assert.equal(await missing.module.sendSignupNoticeFromPrimary('Internal signup fixture'), 'pending');
    assert.equal(missing.posts().length, 0);
    checks++;
  }
  {
    const service = api(guidesOn);
    await service.module.sendGreenApiOwnerCompanionGuide(phone, 'setup', true);
    // User's word of 2026-12-01: one text message with one link to the tutorials page, never a video file
    assert.ok(service.posts()[0].url.includes('waInstance111/sendMessage'));
    assert.match(service.posts()[0].body.message, /تم تفعيل حسابك/);
    assert.match(service.posts()[0].body.message, /https:\/\/barndaksa\.com\/guides/);
    assert.equal(service.posts()[0].body.urlFile, undefined);
    assert.equal(service.posts()[0].body.chatId, phone+'@c.us');
    checks++;
    const plain = api(guidesOn);
    await plain.module.sendGreenApiOwnerCompanionGuide(phone, 'setup');
    assert.doesNotMatch(plain.posts()[0].body.message, /تم تفعيل حسابك/, 'an account an administrator handed over is not told it was activated');
    assert.match(plain.posts()[0].body.message, /https:\/\/barndaksa\.com\/guides/);
    const abroad = api(guidesOn);
    await abroad.module.sendGreenApiOwnerCompanionGuide('905301234567', 'setup', true);
    assert.match(abroad.posts()[0].body.message, /Your Branda account is now active/, 'a number outside the Arab countries reads English');
    checks++;
  }


  // Validate every supported country at the final provider boundary, with network fully mocked
  const countries = load('lib/auth/arab-phone-rules.ts', paused, () => { throw new Error('Unexpected network'); }).default;
  for (const country of countries) {
    const recipient = country.callingCode + country.example;
    const x = api(guidesOn);
    // A Palestinian mobile is first asked which WhatsApp form holds its account. That question is not a message
    const sends = () => x.posts().filter(post => !post.url.includes('/checkWhatsapp/'));
    await x.module.sendGreenApiCashierOtp({ phoneNormalized: recipient, code: '123456', brandName: 'Example' });
    assert.equal(sends().length, 1);
    assert.equal(x.posts().length, /^970/.test(recipient) ? 2 : 1, 'only a Palestinian mobile is asked for its WhatsApp form');
    assert.equal(sends()[0].body.chatId, recipient+'@c.us'); checks++;
    await x.module.sendGreenApiOwnerCompanionGuide(recipient, 'setup');
    assert.equal(sends()[1].body.chatId, recipient+'@c.us');
    assert.ok(sends()[1].url.includes('waInstance111/sendMessage'));
    assert.match(sends()[1].body.message, /شرح حسابك في ثلاثة مقاطع قصيرة/, 'every Arab country reads the Arabic message'); checks++;
  }

  // A Palestinian mobile holds its WhatsApp account under +970 or +972: the code goes to the form that has it,
  // and stays on the stored +970 form on any doubt. This case failed silently while the pattern had lost a backslash
  {
    const palestinian = '970591234567';
    const sentTo = async whatsapp => {
      const x = api(paused, { whatsapp });
      await x.module.sendGreenApiCashierOtp({ phoneNormalized: palestinian, code: '123456', brandName: 'Example' });
      return x.posts().at(-1).body.chatId;
    };
    assert.equal(await sentTo(digits => digits.startsWith('972')), '972591234567@c.us'); checks++;
    assert.equal(await sentTo(() => true), palestinian+'@c.us'); checks++;
    assert.equal(await sentTo(() => false), palestinian+'@c.us'); checks++;
    const saudi = api(paused, { whatsapp: () => { throw new Error('only a Palestinian mobile is asked'); } });
    await saudi.module.sendGreenApiCashierOtp({ phoneNormalized: phone, code: '123456', brandName: 'Example' });
    assert.equal(saudi.posts().length, 1); checks++;
  }

  const code = { phoneNormalized: phone, code: '123456', brandName: 'Example' };
  // User's word of 2026-12-05: staff codes follow every code's chain, the primary here (no notifications number in
  // this fixture), and the first standby only when the primary is not connected
  for (const [primary, lane] of [['authorized', '111'], ['blocked', '222']]) {
    const cashier = api(paused, { primary });
    await cashier.module.sendGreenApiCashierOtp(code);
    assert.equal(cashier.posts().length, 1);
    assert.ok(cashier.posts()[0].url.includes(`waInstance${lane}`));
    checks++;
  }
  {
    const x = api(paused);
    await x.module.sendGreenApiSupabaseOtp(code);
    assert.equal(x.posts().length, 1); assert.ok(x.posts()[0].url.includes('waInstance111')); checks++;
    const y = api(paused, { primary: 'blocked' });
    await y.module.sendGreenApiSupabaseOtp(code);
    assert.equal(y.posts().length, 1); assert.ok(y.posts()[0].url.includes('waInstance222'), 'the first standby is the last link of the code chain'); checks++;
  }
  {
    const x = api(paused);
    await x.module.sendGreenApiOwnerWelcome(trial);
    assert.equal(x.posts().length, 1); assert.ok(x.posts()[0].url.includes('/sendMessage/')); assert.equal(x.posts()[0].body.urlFile, undefined); checks++;
    const y = api(paused, { primary: 'blocked' });
    await assert.rejects(() => y.module.sendGreenApiOwnerWelcome(trial));
    assert.equal(y.posts().length, 0); assert.ok(y.calls.every(call => !call.url.includes('waInstance222'))); checks++;
  }
  // The owner tutorials only use the primary sender, and since 2026-12-01 they are one message: the link leaves with
  // the first of an owner's three jobs, and the cashier and customer jobs send nothing at all
  // User's word of 2026-12-02 («أوقف الثلاثة كلها»): the tutorials message is stopped. Unless next.config.ts
  // declares it on, the setup job sends nothing either, asks nothing of the provider and has its own marker
  {
    const x = api(paused);
    const result = await x.module.sendGreenApiOwnerCompanionGuide(phone, 'setup', true);
    assert.equal(result.providerMessageId, 'not-sent-tutorials-stopped');
    assert.equal(x.calls.length, 0, 'nothing is asked of the provider while the tutorials message is stopped');
    assert.doesNotMatch(fs.readFileSync('next.config.ts', 'utf8'), /BRANDA_OWNER_GUIDES_MESSAGE/, 'the tutorials message comes back only on the user\'s word');
    checks++;
  }
  {
    const x = api(guidesOn);
    await x.module.sendGreenApiOwnerCompanionGuide(phone, 'setup');
    assert.equal(x.posts().length, 1); assert.ok(x.posts()[0].url.includes('waInstance111/sendMessage'));
    const blocked = api(guidesOn, { primary: 'blocked' });
    await assert.rejects(() => blocked.module.sendGreenApiOwnerCompanionGuide(phone, 'setup'), /OWNER_GUIDE_PRIMARY_UNAVAILABLE/);
    assert.equal(blocked.posts().length, 0); checks++;
  }
  for (const guide of ['cashier', 'customer']) {
    const x = api(paused);
    const result = await x.module.sendGreenApiOwnerCompanionGuide(phone, guide);
    assert.equal(result.providerMessageId, 'included-in-guides-link');
    assert.equal(x.calls.length, 0, 'nothing is asked of the provider for a tutorial that is part of the link');
    const blocked = api(paused, { primary: 'blocked' });
    assert.equal((await blocked.module.sendGreenApiOwnerCompanionGuide(phone, guide)).providerMessageId, 'included-in-guides-link');
    assert.equal(blocked.calls.length, 0); checks++;
  }
  {
    const x = api(paused);
    await assert.rejects(() => x.module.sendGreenApiOwnerCompanionGuide(phone, 'unknown'), /OWNER_WELCOME_REJECTED/);
    assert.equal(x.calls.length, 0); checks++;
  }

  // Everything else is refused before any request, so neither number is touched
  const refused = [
    ['sendGreenApiLoyaltyWelcome', { phone, message: 'card link' }],
    ['sendGreenApiFinanceShiftAlert', { phone, message: 'shift' }],
    ['sendGreenApiFinanceReceipt', { phone, message: 'receipt', pdf, invoiceNumber: 7 }],
    ['sendGreenApiPagerMessage', { phone, message: 'order ready' }],
    ['sendGreenApiSalesCashierWelcome', { phone, fullName: 'Fixture', brandName: 'Example', slug: 'example', password: 'fixture-only' }],
    ['sendGreenApiLinkedSalesCashierWelcome', { phone, fullName: 'Fixture', brandName: 'Example' }],
    ['sendGreenApiCashierWelcome', { phone: `+${phone}`, fullName: 'Fixture', brandName: 'Example' }],
    ['sendGreenApiMenuFeedback', { recipient: phone, brandName: 'Example', rating: 5, notes: 'fixture' }],
    ['selectGreenApiPlatformSender'],
  ];
  for (const [method, ...args] of refused) {
    for (const state of [{}, { primary: 'blocked' }]) {
      const x = api(paused, state);
      await assert.rejects(() => x.module[method](...args), error => {
        assert.match(error.message, /MESSAGING_TEMPORARILY_PAUSED/, method);
        return true;
      });
      assert.equal(x.calls.length, 0, `${method} must not contact any sender`); checks++;
    }
  }
  {
    const x = api(paused, { primary: 'blocked' });
    assert.deepEqual(await x.module.sendGreenApiSubscriptionReminder({ phone, message: 'renewal' }, async () => true), { status: 'not_sent' });
    assert.equal(await x.module.isGreenApiLoyaltyWelcomeReady(), false);
    assert.equal(x.calls.length, 0); checks++;
  }

  // Customer messages through an explicit sender: Branda's two numbers refuse, a brand-owned sender still sends
  {
    const x = api(paused);
    const { primary } = x.module.getGreenApiCustomerPlatformSenders();
    const backup = standby;
    assert.equal(x.module.isGreenApiPlatformSender(primary), true); assert.equal(x.module.isGreenApiPlatformSender(backup), true);
    for (const sender of [primary, backup]) await assert.rejects(() => x.module.sendGreenApiCustomerMessage(sender, { phone, message: 'invoice' }));
    await assert.rejects(() => x.module.sendGreenApiCustomerMessage(backup, {phone, message: 'generic code'}, 10000, 'otp'));
    assert.equal(x.calls.length, 0); checks++;
    assert.equal((await x.module.sendGreenApiCustomerMessage(primary, { phone, message: 'code 123456' }, 10_000, 'otp')).status, 'queued');
    assert.equal(x.posts().length, 1); checks++;
    const brand = { apiUrl: 'https://3300.api.greenapi.com', idInstance: '333', apiTokenInstance: 'brand-secret' };
    assert.equal(x.module.isGreenApiPlatformSender(brand), false);
    assert.equal((await x.module.sendGreenApiCustomerMessage(brand, { phone, message: 'card link' })).status, 'queued');
    assert.ok(x.posts()[1].url.includes('waInstance333')); checks++;
  }

  // Tax invoices never leave Branda's numbers either
  {
    const x = api(paused);
    const green = x.module;
    const documents = load('lib/whatsapp/company-document.ts', paused, async () => { throw Error('Unexpected network'); }, {
      './green-api': green, './customer-routing': { selectBrandCustomerSender: async () => standby },
      './brand-connection-types': { supportsPrivateWhatsApp: id => id === 'private-brand' },
    });
    assert.equal(await documents.selectCompanyDocumentSender('ordinary-brand'), null);
    assert.equal(await documents.selectCompanyDocumentSender('private-brand'), null, 'a private brand must not fall back to the standby number');
    await assert.rejects(() => documents.sendCompanyDocument(green.getGreenApiCustomerPlatformSenders().primary, { phone, pdf, draftId: '00000000-0000-4000-8000-000000000000' }), /MESSAGING_TEMPORARILY_PAUSED/);
    assert.equal(x.calls.length, 0); checks++;
  }

  // With the switch off, ordinary messages are sent as before
  for (const env of [base, { ...base, BRANDA_ACCESS_MESSAGES_ONLY: 'false' }]) {
    const x = api(env);
    assert.equal(x.module.isPlatformAccessOnly(), false);
    assert.equal((await x.module.sendGreenApiLoyaltyWelcome({ phone, message: 'card link' })).status, 'queued');
    assert.equal(x.posts().length, 1); checks++;
  }

  await require('./check-scheduled-card-links.cjs')();
  checks++;
  const config = fs.readFileSync('next.config.ts', 'utf8');
  const state = /env: \{ BRANDA_ACCESS_MESSAGES_ONLY: "(true|false)"[,} ]/.exec(config)?.[1];
  assert.ok(state, 'The incident switch must stay declared in next.config.ts as "true" or "false"');
  console.log(`WhatsApp access-only switch: ${checks} checks passed; switch in next.config.ts is ${state === 'true' ? 'ON (codes, administrator owner login and signup team notices leave Branda numbers; the owner tutorials message is stopped)' : 'OFF (normal sending)'}`);
})().catch(error => { console.error(error); process.exit(1); });
