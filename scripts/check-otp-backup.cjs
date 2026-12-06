const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const base = {
  GREEN_API_ACCESS_SENDER: 'primary',
  GREEN_API_API_URL: 'https://1100.api.greenapi.com', GREEN_API_ID_INSTANCE: '111', GREEN_API_API_TOKEN_INSTANCE: 'primary-secret',
  GREEN_API_OTP_BACKUP_API_URL: 'https://7700.api.greenapi.com', GREEN_API_OTP_BACKUP_ID_INSTANCE: '222', GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE: 'backup-secret',
};
function load(file, env, fetcher) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'exports', 'process', 'fetch', 'setTimeout', code)(name => name === 'server-only' || name.includes('green-api-partner') ? {} : name.startsWith('@/') ? load(name.slice(2)+'.ts',env,fetcher) : require(name), exports, { env }, fetcher,fn=>{fn();return 0;});
  return exports;
}
async function scenario({ state = 'authorized', backupState = 'authorized', status = 200, incoming = false, ambiguous, env = base, method = 'sendGreenApiSupabaseOtp' } = {}) {
  const calls = [];
  const api = load('lib/whatsapp/green-api.ts', env, async (url, init) => {
    const backup = url.includes('waInstance222');
    calls.push({ url, ...init });
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    if (url.includes('getStateInstance')) {
      if (state === 'timeout' && !backup) throw Error('private URL');
      return Response.json({ stateInstance: backup ? backupState : state });
    }
    if (url.includes('/getChatHistory/')) return Response.json(incoming ? [{type:'incoming'}] : []);
    if (ambiguous === 'timeout') throw Error('primary-secret URL');
    if (ambiguous === 'json') return new Response('bad json');
    if (ambiguous === 'ack') return Response.json({});
    return status === 200 ? Response.json({ idMessage: 'ack' }) : new Response('', { status });
  });
  let error;
  try { await api[method]({ phoneNormalized: '966500000001', phone: '966500000001', code: '123456', brandName: 'Example', password: 'fixture-only', startsTrial: false }); } catch (e) { error = e; }
  return { calls, sends: calls.filter(c => c.url.includes('/sendMessage/')), error };
}
(async () => {
  let checks = 0;
  for (const method of ['sendGreenApiSupabaseOtp', 'sendGreenApiOwnerWelcome']) {
    const env = { ...base }; delete env.GREEN_API_ACCESS_SENDER;
    const x = await scenario({ method, env });
    assert.equal(x.error, undefined); assert.equal(x.sends.length, 1);
    assert.match(x.sends[0].url, /waInstance111/, 'default must prefer primary'); checks++;
    const forced = await scenario({ method, env: { ...env, GREEN_API_ACCESS_SENDER: 'backup' } });
    assert.equal(forced.error, undefined); assert.ok(forced.calls.every(c => c.url.includes('waInstance111'))); checks++;
    const down = await scenario({ method, env: { ...env, GREEN_API_ACCESS_SENDER: 'backup' }, backupState: 'notAuthorized' });
    assert.equal(down.error, undefined); assert.equal(down.sends.length, 1); assert.match(down.sends[0].url,/waInstance111/); checks++;
  }
  for (const method of ['sendGreenApiSupabaseOtp', 'sendGreenApiOwnerWelcome']) {
    const normal = await scenario({ method });
    assert.equal(normal.error, undefined); assert.equal(normal.sends.length, 1); assert.match(normal.sends[0].url, /waInstance111/); checks++;
    for (const state of ['notAuthorized', 'blocked', 'sleepMode', 'starting', 'yellowCard', 'suspended', 'timeout']) {
      const x = await scenario({ method, state });
      if (method === 'sendGreenApiSupabaseOtp') {
        // User's word of 2026-12-05: three tries on the primary, then the first standby takes the code
        assert.equal(x.error, undefined); assert.equal(x.sends.length, 1); assert.match(x.sends[0].url, /waInstance222/);
        assert.equal(x.calls.filter(call => call.url.includes('waInstance111')).length, 3, 'three tries on the primary first'); checks++;
      } else { assert.ok(x.error); assert.equal(x.sends.length, 0); assert.ok(x.calls.every(call => !call.url.includes('waInstance222'))); checks++; }
    }
  }
  for (const status of [401, 403, 429, 466]) {
    const x = await scenario({ method: 'sendGreenApiOwnerWelcome', status }); assert.ok(x.error); assert.equal(x.sends.length, 3); assert.ok(x.calls.every(call => call.url.includes('waInstance111')));
    assert.equal(new Set(x.sends.map(s=>s.body)).size,1,'same code and recipient'); checks++;
  }
  // A definite refusal is a failed try: three on the primary, three on the first standby, the same code each time
  for (const status of [400, 401, 403, 429, 466]) {
    const x = await scenario({ status }); assert.equal(x.error.message, 'OTP_SENDERS_UNAVAILABLE'); assert.equal(x.sends.length, 6);
    assert.deepEqual(x.sends.map(s => /waInstance(\d+)/.exec(s.url)[1]), ['111', '111', '111', '222', '222', '222']);
    assert.equal(new Set(x.sends.map(s=>s.body)).size,1,'same code and recipient'); checks++;
  }
  for (const status of [408, 500, 502, 504]) {
    const x = await scenario({ status }); assert.equal(x.error.message, 'OTP_SEND_OUTCOME_UNKNOWN'); assert.equal(x.sends.length, 1, 'an uncertain outcome is never sent again'); checks++;
  }
  for (const ambiguous of ['timeout', 'json', 'ack']) {
    const x = await scenario({ ambiguous }); assert.equal(x.error.message, 'OTP_SEND_OUTCOME_UNKNOWN'); assert.equal(x.sends.length, 1); checks++;
  }
  const down = await scenario({ state: 'notAuthorized', backupState: 'notAuthorized' });
  assert.ok(down.error); assert.equal(down.sends.length, 0); checks++;
  const ownerDown = await scenario({ method: 'sendGreenApiOwnerWelcome', state: 'notAuthorized', backupState: 'notAuthorized' });
  const existingChat = await scenario({ method: 'sendGreenApiOwnerWelcome', state: 'suspended', incoming: true });
  assert.ifError(existingChat.error); assert.equal(existingChat.sends.length,1); assert.match(existingChat.sends[0].url,/waInstance111/); checks++;
  assert.equal(ownerDown.error.message, 'OWNER_WELCOME_REJECTED'); assert.equal(ownerDown.sends.length, 0); checks++;
  for (const options of [{ ambiguous: 'timeout' }, { ambiguous: 'json' }, { ambiguous: 'ack' }, { status: 500 }, { status: 400 }, { status: 408 }]) {
    const x = await scenario({ method: 'sendGreenApiOwnerWelcome', ...options });
    assert.ok(x.error); assert.equal(x.sends.length, 1, 'owner credentials must never be sent twice after submission'); checks++;
  }
  // Staff codes follow the same chain since 2026-12-05: the primary here (no notifications number in this fixture), then the first standby
  const cashier = 'sendGreenApiCashierOtp';
  for (const [state, lane] of [['authorized', '111'], ['blocked', '222']]) {
    const result = await scenario({method: cashier, state});
    assert.ifError(result.error);
    assert.equal(result.sends.length, 1);
    assert.match(result.sends[0].url, new RegExp(`waInstance${lane}`));
    const body = JSON.parse(result.sends[0].body);
    assert.equal(body.chatId, '966500000001@c.us');
    assert.match(body.message, /123456/);
    checks++;
  }
  for (const backupState of ['notAuthorized', 'blocked', 'yellowCard']) {
    const result = await scenario({method: cashier, state: 'notAuthorized', backupState});
    assert.ok(result.error);
    assert.equal(result.sends.length, 0);
    checks++;
  }
  for (const options of [{status: 500}, {status: 408}, {ambiguous: 'json'}, {ambiguous: 'timeout'}, {ambiguous: 'ack'}]) {
    const result = await scenario({method: cashier, ...options});
    assert.ok(result.error);
    assert.equal(result.sends.length, 1);
    checks++;
  }
  for (const overrides of [{GREEN_API_OTP_BACKUP_ID_INSTANCE: ''}, {GREEN_API_OTP_BACKUP_ID_INSTANCE: '111'}, {GREEN_API_OTP_BACKUP_API_URL: 'https://evil.example'}]) {
    // An invalid standby is never used; the code still leaves from the primary
    const result = await scenario({method: cashier, env: {...base, ...overrides}});
    if (overrides.GREEN_API_OTP_BACKUP_ID_INSTANCE === '111') { assert.ok(result.error, 'a standby named like the primary refuses everything'); assert.equal(result.calls.length, 0); checks++; continue; }
    assert.ifError(result.error);
    assert.ok(result.calls.every(call => call.url.includes('waInstance111')));
    const broken = await scenario({method: cashier, state: 'notAuthorized', env: {...base, ...overrides}});
    assert.ok(broken.error); assert.equal(broken.sends.length, 0); assert.ok(broken.calls.every(call => !call.url.includes('evil')));
    checks++;
  }
  const standbyOnly = await scenario({
    method: cashier,
    env: { ...base, GREEN_API_ID_INSTANCE: '', GREEN_API_API_TOKEN_INSTANCE: '', GREEN_API_API_URL: '' },
  });
  assert.ifError(standbyOnly.error);
  assert.equal(standbyOnly.sends.length, 1);
  assert.ok(standbyOnly.calls.every(call => call.url.includes('waInstance222')));
  checks++;
  const legacy = await scenario({ env: Object.fromEntries(Object.entries(base).filter(([k]) => !k.includes('BACKUP'))) });
  assert.equal(legacy.error, undefined); assert.equal(legacy.calls.length, 2); checks++;
  for (const value of ['http://7700.api.greenapi.com', 'https://evil.example', 'https://api.greenapi.com/steal']) {
    const x = await scenario({ env: { ...base, GREEN_API_OTP_BACKUP_API_URL: value } });
    assert.equal(x.error, undefined); assert.equal(x.calls.length, 2); assert.match(x.sends[0].url, /waInstance111/); checks++;
  }
  const invalid = load('lib/whatsapp/green-api.ts', base, () => { throw Error('must not request'); });
  await assert.rejects(() => invalid.sendGreenApiSupabaseOtp({ phoneNormalized: 'bad', code: '123456' }), /OTP_INPUT_INVALID/); checks++;
  for (const input of [{ phoneNormalized: 'bad', code: '123456' }, { phoneNormalized: '966500000001', code: 'not-a-code' }]) {
    await assert.rejects(() => invalid.sendGreenApiCashierOtp(input), /OTP_INPUT_INVALID/);
    checks++;
  }
  const urls = [];
  const operational = load('lib/whatsapp/green-api.ts', base, async url => { urls.push(url); return Response.json(url.includes('getStateInstance') ? { stateInstance: 'authorized' } : { idMessage: 'ok' }); });
  await operational.sendGreenApiPagerMessage({ phone: '966500000001', message: 'test' });
  await operational.sendGreenApiFinanceShiftAlert({ phone: '966500000001', message: 'test' });
  assert.equal(urls.length, 4); assert.ok(urls.every(url => url.includes('waInstance111'))); checks++;
  const marketing = fs.readFileSync('lib/whatsapp/green-api-marketing.ts', 'utf8');
  assert.match(marketing, /value.idInstance === process.env.GREEN_API_OTP_BACKUP_ID_INSTANCE/);
  assert.ok(!fs.readFileSync('lib/whatsapp/green-api-platform-campaigns.ts', 'utf8').includes('OTP_BACKUP')); checks++;
  const incidentEnv = { ...base, GREEN_API_TEMPORARY_BACKUP_ONLY: 'true' };
  for (const method of ['sendGreenApiSupabaseOtp', 'sendGreenApiPagerMessage']) {
    const x = await scenario({ method, env: incidentEnv });
    assert.equal(x.error, undefined); assert.equal(x.sends.length, 1);
    assert.ok(x.calls.every(c => c.url.includes('waInstance111'))); checks++;
    const down = await scenario({ method, env: incidentEnv, state: 'notAuthorized', backupState: 'notAuthorized' });
    assert.ok(down.error); assert.equal(down.sends.length, 0); checks++;
  }
  const incidentCalls = [];
  const incident = load('lib/whatsapp/green-api.ts', incidentEnv, async (url, init) => {
    incidentCalls.push({url, ...init});
    return Response.json(url.includes('getStateInstance') ? {stateInstance:'authorized'} : {idMessage:'mock'});
  });
  assert.equal(await incident.isGreenApiLoyaltyWelcomeReady(), false); checks++;
  for (const method of ['sendGreenApiLoyaltyWelcome','sendGreenApiFinanceShiftAlert','sendGreenApiOwnerWelcome','sendGreenApiCashierWelcome']) {
    await assert.rejects(() => incident[method]({phone:method==='sendGreenApiCashierWelcome'?'+966500000001':'966500000001',message:'test',brandName:'Test'}), /MESSAGING_TEMPORARILY_PAUSED/); checks++;
  }
  const primary = {apiUrl:base.GREEN_API_API_URL,idInstance:base.GREEN_API_ID_INSTANCE,apiTokenInstance:base.GREEN_API_API_TOKEN_INSTANCE};
  await assert.rejects(() => incident.sendGreenApiCustomerMessage(primary,{phone:'966500000001',message:'welcome'}), /MESSAGING_TEMPORARILY_PAUSED/); checks++;
  assert.equal(incidentCalls.length,0); checks++;
  assert.equal((await incident.sendGreenApiCustomerMessage(primary,{phone:'966500000001',message:'otp'},10000,'otp')).status,'queued');
  assert.ok(incidentCalls.every(c=>c.url.includes('waInstance111'))); checks++;
  console.log(`PASS ${checks} sender and incident-mode scenarios; mocked only, no messages sent`);
})().catch(e => { console.error(e); process.exitCode = 1; });
