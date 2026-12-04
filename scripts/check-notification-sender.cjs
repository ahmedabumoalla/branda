// Checks Branda's notifications number (second standby): it is found by its phone on the partner account, used only
// when authorised, and carries the loyalty card link while the primary and first standby stay on access messages.
// No live request is made and nothing is sent.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const PHONE = '966558891694';
function transpile(file) {
  return ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
}

function loadAuthHelper(name) {
  const exports = {};
  new Function('require', 'exports', transpile(name.slice(2) + '.ts'))(loadAuthHelper, exports);
  return exports;
}

function selector({ rows, accounts, env = { GREEN_API_ID_INSTANCE: '111', GREEN_API_OTP_BACKUP_ID_INSTANCE: '222' }, inventoryFails = false }) {
  const asked = [];
  const exports = {};
  new Function('require', 'exports', 'process', transpile('lib/whatsapp/notification-sender.ts'))(name => {
    if (name === 'server-only') return {};
    if (name === '@/lib/whatsapp/green-api-partner') return { async getGreenApiPartnerInstanceRecords() { if (inventoryFails) throw new Error('GREEN_API_PARTNER_REQUEST_FAILED'); return rows; } };
    if (name === '@/lib/whatsapp/green-api-marketing') return { async getGreenApiMarketingAccount(credentials) {
      asked.push(credentials.idInstance);
      const account = accounts[credentials.idInstance];
      if (!account || account.state !== 'authorized') throw new Error('GREEN_API_MARKETING_ACCOUNT_NOT_AUTHORIZED');
      return { phone: account.phone };
    } };
    throw new Error(`Unmocked dependency ${name}`);
  }, exports, { env });
  return { ...exports, asked };
}
const row = (id, extra = {}) => ({ idInstance: id, name: `Instance ${id}`, tariff: 'PARTNER', isPartner: true, deleted: false, isExpired: false, apiTokenInstance: `token-${id}-fixture`, apiUrl: 'https://7700.api.greenapi.com', ...extra });

(async () => {
  let checks = 0;

  // Found by the phone WhatsApp reports, whatever the instance is called
  {
    const x = selector({ rows: [row(900), row(770022809698), row(901)], accounts: { 900: { state: 'authorized', phone: '966500000009' }, 770022809698: { state: 'authorized', phone: PHONE }, 901: { state: 'authorized', phone: '966500000008' } } });
    assert.equal(x.NOTIFICATION_SENDER_PHONE, PHONE);
    const sender = await x.selectNotificationSender(1_000);
    assert.deepEqual(sender, { apiUrl: 'https://7700.api.greenapi.com', idInstance: '770022809698', apiTokenInstance: 'token-770022809698-fixture' });
    assert.deepEqual(x.asked, ['900', '770022809698'], 'the search stops at the match'); checks++;
    // Cached for three minutes, then read again
    await x.selectNotificationSender(1_000 + 179_000); assert.equal(x.asked.length, 2);
    await x.selectNotificationSender(1_000 + 181_000); assert.equal(x.asked.length, 4); checks++;
  }

  // Not used when it is not authorised, expired, deleted, not a partner instance, or holds another phone
  for (const [label, rows, accounts] of [
    ['not authorised', [row(770022809698)], { 770022809698: { state: 'notAuthorized', phone: PHONE } }],
    ['blocked', [row(770022809698)], { 770022809698: { state: 'blocked', phone: PHONE } }],
    ['expired', [row(770022809698, { isExpired: true })], { 770022809698: { state: 'authorized', phone: PHONE } }],
    ['deleted', [row(770022809698, { deleted: true })], { 770022809698: { state: 'authorized', phone: PHONE } }],
    ['not partner', [row(770022809698, { isPartner: false })], { 770022809698: { state: 'authorized', phone: PHONE } }],
    ['other phone', [row(770022809698)], { 770022809698: { state: 'authorized', phone: '966500000007' } }],
    ['no key', [row(770022809698, { apiTokenInstance: undefined })], { 770022809698: { state: 'authorized', phone: PHONE } }],
  ]) {
    const x = selector({ rows, accounts });
    assert.equal(await x.selectNotificationSender(1_000), null, label);
    // A miss is rechecked after one minute, not three
    const before = x.asked.length;
    await x.selectNotificationSender(1_000 + 61_000);
    assert.ok(label === 'expired' || label === 'deleted' || label === 'not partner' || label === 'no key' ? x.asked.length === before : x.asked.length > before, label); checks++;
  }

  // Branda's primary and first standby are never chosen, even if someone linked this phone to them
  {
    const x = selector({ rows: [row(111), row(222)], accounts: { 111: { state: 'authorized', phone: PHONE }, 222: { state: 'authorized', phone: PHONE } } });
    assert.equal(await x.selectNotificationSender(1_000), null); assert.deepEqual(x.asked, []); checks++;
  }
  // A partner outage never breaks the worker
  {
    const x = selector({ rows: [], accounts: {}, inventoryFails: true });
    assert.equal(await x.selectNotificationSender(1_000), null); checks++;
  }

  await require('./check-scheduled-card-links.cjs')();
  checks++;
  // Generic verification codes use notifications, then the primary on a definite refusal.
  const env = {
    GREEN_API_API_URL: 'https://1100.api.greenapi.com', GREEN_API_ID_INSTANCE: '111', GREEN_API_API_TOKEN_INSTANCE: 'primary-secret',
    GREEN_API_OTP_BACKUP_API_URL: 'https://7700.api.greenapi.com', GREEN_API_OTP_BACKUP_ID_INSTANCE: '222', GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE: 'backup-secret',
  };
  const codeSender = { apiUrl: 'https://7700.api.greenapi.com', idInstance: '333', apiTokenInstance: 'notify-secret' };
  // The clock is pinned: codes follow the hour (primary midnight to noon, notifications noon to midnight, Riyadh)
  const AFTERNOON = Date.parse('2026-12-05T10:00:00Z'), MORNING = Date.parse('2026-12-05T06:00:00Z');
  const clockAt = at => class extends Date { constructor(...a) { if (a.length) super(...a); else super(at); } static now() { return at; } };
  function green({ notifySender = codeSender, notifyState = 'authorized', notifyPost = 'ok', primary = 'authorized', primaryPost = 'ok', settings = env, at = AFTERNOON } = {}) {
    const calls = [];
    const load = file => {
      const exports = {};
      new Function('require', 'exports', 'process', 'fetch', 'setTimeout', 'Date', transpile(file))(name => {
        if (name === 'server-only') return {};
        if (name === '@/lib/whatsapp/notification-sender') return { selectNotificationSender: async () => notifySender };
        if (name.includes('owner-guide-delivery')) return { queueOwnerCompanionGuides: async () => {} };
        if (name.startsWith('@/')) return load(`${name.slice(2)}.ts`);
        return require(name);
      }, exports, { env: settings }, async (url, init = {}) => {
        const instance = /waInstance(\d+)/.exec(url)[1];
        const post = (init.method ?? 'GET') === 'POST';
        calls.push(`${post ? 'POST' : 'GET'} ${instance}`);
        if (!post) return Response.json({ stateInstance: instance === '333' ? notifyState : instance === '111' ? primary : 'authorized' });
        if (instance === '333') {
          if (notifyPost === 'timeout') throw new Error('timeout with secret URL');
          if (notifyPost === 'malformed') return Response.json({});
          if (typeof notifyPost === 'number') return new Response('', { status: notifyPost });
        }
        if (instance === '111' && typeof primaryPost === 'number') return new Response('', { status: primaryPost });
        return Response.json({ idMessage: `ack-${instance}` });
      }, fn => { fn(); return 0; }, clockAt(at));
      return exports;
    };
    return { module: load('lib/whatsapp/green-api.ts'), calls, posts: () => calls.filter(call => call.startsWith('POST')) };
  }
  const code = { phoneNormalized: '966500000001', code: '123456', brandName: 'Example' };
  const palestinian = green({ settings: env });
  assert.deepEqual(await palestinian.module.sendGreenApiSupabaseOtp({ ...code, phoneNormalized: '970591234567' }), { providerMessageId: 'ack-333' });
  // The state read, the question which WhatsApp form holds a Palestinian mobile's account, then one send
  assert.deepEqual(palestinian.calls, ['GET 333', 'POST 333', 'POST 333']); checks++;
  {
    const method = 'sendGreenApiSupabaseOtp';
    for (const settings of [env, { ...env, BRANDA_ACCESS_MESSAGES_ONLY: 'true' }]) {
      const x = green({ settings });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-333' });
      assert.deepEqual(x.calls, ['GET 333', 'POST 333'], 'state read then one send; the primary is not even probed'); checks++;
    }
    // Not connected: nothing is posted to it, because the provider would queue the code for later
    for (const notifyState of ['notAuthorized', 'yellowCard', 'blocked']) {
      const x = green({ notifyState });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-111' });
      assert.deepEqual(x.posts(), ['POST 111']); checks++;
    }
    // Only the primary can take over when the notifications number is unavailable
    {
      const x = green({ notifySender: null });
      await x.module[method](code); assert.deepEqual(x.posts(), ['POST 111']);
      const y = green({ notifySender: null, primary: 'blocked' });
      await assert.rejects(() => y.module[method](code)); assert.deepEqual(y.posts(), []); assert.ok(y.calls.every(call => !call.endsWith(' 222'))); checks++;
    }
    // A sender whose settings fail validation is refused before any request, so the code still goes out
    {
      const x = green({ notifySender: { apiUrl: 'https://7700.api.greenapi.com', idInstance: '333', apiTokenInstance: 'bad token with spaces' } });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-111' });
      assert.deepEqual(x.posts(), ['POST 111']); checks++;
    }
    // An explicit refusal moves on to Branda's numbers; an uncertain outcome never sends the code a second time
    for (const status of [401, 403, 429, 466]) {
      const x = green({ notifyPost: status });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-111' });
      assert.deepEqual(x.posts(), ['POST 333', 'POST 111']); checks++;
    }
    for (const notifyPost of [500, 502, 408, 'timeout', 'malformed']) {
      const x = green({ notifyPost });
      await assert.rejects(() => x.module[method](code), /OTP_SEND_OUTCOME_UNKNOWN/);
      assert.deepEqual(x.posts(), ['POST 333'], `no second send after ${notifyPost}`); checks++;
    }
  }
  // User's word of 2026-12-05: midnight to noon the primary sends the code, noon to midnight the notifications number
  {
    const method = 'sendGreenApiSupabaseOtp';
    {
      const x = green({ at: MORNING });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-111' });
      assert.deepEqual(x.calls, ['GET 111', 'POST 111'], 'morning: the primary state then one send; the notifications number is not probed'); checks++;
    }
    for (const [iso, lead] of [['2026-12-04T21:00:00Z', '111'], ['2026-12-05T08:59:59Z', '111'], ['2026-12-05T09:00:00Z', '333'], ['2026-12-05T20:59:59Z', '333']]) {
      const x = green({ at: Date.parse(iso) });
      assert.deepEqual(await x.module[method](code), { providerMessageId: `ack-${lead}` }, `${iso} is led by ${lead}`);
      assert.deepEqual(x.posts(), [`POST ${lead}`]); checks++;
      assert.equal(x.module.primaryLeadsCodes(Date.parse(iso)), lead === '111'); checks++;
    }
    // Morning with the primary not connected: the notifications number takes the code, nothing is posted to the primary
    for (const primary of ['notAuthorized', 'yellowCard', 'blocked']) {
      const x = green({ at: MORNING, primary });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-333' });
      assert.deepEqual(x.posts(), ['POST 333']); checks++;
    }
    // Morning refusal by the primary moves on once; an uncertain outcome is never sent a second time
    for (const status of [401, 403, 429, 466]) {
      const x = green({ at: MORNING, primaryPost: status });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-333' });
      assert.deepEqual(x.posts(), ['POST 111', 'POST 333']); checks++;
    }
    for (const primaryPost of [500, 502, 408]) {
      const x = green({ at: MORNING, primaryPost });
      await assert.rejects(() => x.module[method](code), /OTP_SEND_OUTCOME_UNKNOWN/);
      assert.deepEqual(x.posts(), ['POST 111'], `no second send after ${primaryPost}`); checks++;
    }
    // Both refuse in the morning: the code fails without a third send
    {
      const x = green({ at: MORNING, primaryPost: 466, notifyPost: 466 });
      await assert.rejects(() => x.module[method](code), /OTP_SENDERS_UNAVAILABLE/);
      assert.deepEqual(x.posts(), ['POST 111', 'POST 333']); checks++;
    }
    // Morning without a notifications number: the primary path as before, and the first standby is never used
    {
      const x = green({ at: MORNING, notifySender: null });
      assert.deepEqual(await x.module[method](code), { providerMessageId: 'ack-111' });
      assert.ok(x.calls.every(call => !call.endsWith(' 222'))); checks++;
    }
    // No count limit: twenty codes in a row in each half all go out from the number of that half
    for (const [at, lead] of [[MORNING, '111'], [AFTERNOON, '333']]) {
      const x = green({ at });
      for (let i = 0; i < 20; i++) assert.deepEqual(await x.module[method](code), { providerMessageId: `ack-${lead}` });
      assert.equal(x.posts().length, 20); checks++;
    }
  }
  // The administrator's owner login and every other message never use the notifications number here
  {
    const x = green();
    await x.module.sendGreenApiOwnerWelcome({ phone: '966500000001', brandName: 'Example', password: 'fixture-only', startsTrial: false });
    await x.module.sendGreenApiPagerMessage({ phone: '966500000001', message: 'order ready' });
    assert.ok(x.calls.every(call => !call.endsWith(' 333')), 'only codes and card links may use it'); assert.equal(x.posts().length, 2); checks++;
  }
  // Customer codes of a brand with a private connection: its own number, then the notifications number, then the platform
  {
    const route = ({ linked = null, notifySender = codeSender, notifyReady = true }) => {
      const exports = {};
      new Function('require', 'exports', transpile('lib/whatsapp/customer-routing.ts'))(name => ({
        'server-only': {},
        '@/lib/commerce/meram-profile': { MERAM_CAFE_ID: '98fd33d5-522d-46e7-adeb-34b04a665f4f' },
        '@/lib/auth/brand-phone': loadAuthHelper('@/lib/auth/brand-phone'),
        '@/lib/data/brand-whatsapp': { getLocoCustomerWhatsAppCredentials: async () => null, getBrandCustomerWhatsAppCredentials: async () => linked },
        '@/lib/whatsapp/brand-connection-types': { LOCO_CAFE_ID: 'loco', WAHED_MASOUB_CAFE_ID: 'brand', supportsPrivateWhatsApp: () => true },
        '@/lib/whatsapp/green-api': { isGreenApiBackupOnly: () => false, getGreenApiCustomerPlatformSenders: () => ({ primary: { idInstance: '111' }, backup: { idInstance: '222' } }),
          isGreenApiCustomerSenderReady: async sender => sender.idInstance === '333' ? notifyReady : true },
        '@/lib/whatsapp/green-api-marketing': { getGreenApiMarketingAccount: async () => ({ phone: '966500000005' }) },
        '@/lib/whatsapp/notification-sender': { selectNotificationSender: async () => notifySender },
      })[name] ?? (() => { throw new Error(`Unmocked dependency ${name}`); })(), exports);
      return exports;
    };
    const own = { idInstance: '444', expectedPhone: '966500000005' };
    assert.equal((await route({ linked: own }).selectBrandOtpSender('brand')).idInstance, '444');
    assert.equal((await route({}).selectBrandOtpSender('brand')).idInstance, '333');
    assert.equal((await route({ notifyReady: false }).selectBrandOtpSender('brand')).idInstance, '111');
    assert.equal((await route({ notifySender: null }).selectBrandOtpSender('brand')).idInstance, '111');
    assert.equal(await route({}).selectBrandOtpSender('new-brand'), null, 'the caller keeps its existing platform OTP fallbacks');
    // Documents keep their own selection and never reach the notifications number
    assert.equal((await route({}).selectBrandCustomerSender('brand')).idInstance, '111'); checks++;
  }
  {
    const greenSource = fs.readFileSync('lib/whatsapp/green-api.ts', 'utf8');
    assert.match(greenSource, /\[process\.env\.GREEN_API_ID_INSTANCE\?\.trim\(\), process\.env\.GREEN_API_OTP_BACKUP_ID_INSTANCE\?\.trim\(\)\]\.includes\(sender\.idInstance\)/);
    assert.match(greenSource, /if \(notify && await probeSenderReady\(notify\)\) \{/, 'the state is read right before a code is sent');
    assert.match(fs.readFileSync('lib/auth/otp-delivery.ts', 'utf8'), /await selectBrandOtpSender\(job\.cafe_id!\)/);
    assert.match(fs.readFileSync('lib/whatsapp/company-document.ts', 'utf8'), /selectBrandCustomerSender\(cafeId\)/);
    assert.match(fs.readFileSync('lib/whatsapp/scheduled-card-link.ts', 'utf8'), /selectNotificationSender\(\)/);
    // Meram order notices always use its own verified number.
    assert.doesNotMatch(fs.readFileSync('lib/commerce/meram-notifications.ts', 'utf8'), /selectNotificationSender/);
    const users = [];
    const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).forEach(entry => {
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(entry.name) && /whatsapp\/notification-sender"/.test(fs.readFileSync(file, 'utf8'))) users.push(file);
    });
    ['app', 'lib', 'components'].forEach(walk);
    // The agent answers on the notifications number since the user’s word of 2026-12-01 (replies only: it starts no chat from it).
    assert.deepEqual(users.sort(), ['lib/salon/worker.ts', 'lib/whatsapp/agent/primary.ts', 'lib/whatsapp/customer-routing.ts', 'lib/whatsapp/green-api.ts', 'lib/whatsapp/scheduled-card-link.ts']);
    checks++;
  }

  console.log(`Notifications number: ${checks} checks passed; nothing sent`);
})().catch(error => { console.error(error); process.exit(1); });
