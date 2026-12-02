// Card payment for Branda subscriptions through Moyasar: the rules that protect money, checked without a network
// and without a database. A fake gateway and a fake database stand in; the code under test is the real code.
//
//   node scripts/check-moyasar-card-payments.cjs
const assert = require("node:assert/strict"), fs = require("node:fs"), ts = require("typescript");
let checks = 0;
const check = (value, message) => { assert.ok(value, message); checks++; };
const read = file => fs.readFileSync(file, "utf8");

function load(file, env, imports, fetcher) {
  const exports = {};
  const code = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const need = name => name === "server-only" ? {} : imports[name] ?? (name.startsWith("@/") ? load(name.slice(2) + ".ts", env, imports, fetcher) : require(name));
  new Function("require", "exports", "process", "fetch", "console", code)(need, exports, { env }, fetcher, { error() {}, warn() {}, log() {} });
  return exports;
}

const REQUEST = "11111111-2222-4333-8444-555555555555", CAFE = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const PAYMENT = "99999999-8888-4777-8666-555555555555";
const testKeys = { MOYASAR_PAYMENTS: "on", MOYASAR_SECRET_KEY: "sk_test_fixture", NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY: "pk_test_fixture" };
const liveKeys = { MOYASAR_PAYMENTS: "on", MOYASAR_SECRET_KEY: "sk_live_fixture", NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY: "pk_live_fixture" };

function paid(over = {}) {
  return { id: PAYMENT, status: "paid", amount: 7500, currency: "SAR", refunded: 0, description: `Branda subscription request ${REQUEST}`,
    metadata: { request_id: REQUEST }, source: { type: "creditcard", company: "mada", number: "4201-32XX-XXXX-1010", token: null, message: "APPROVED" }, ...over };
}

/** A world: what the gateway holds and how the database answers, with a record of every call made */
function world({ payments = {}, tokens = {}, approve, env = { ...testKeys, MOYASAR_PAYMENTS_CAFE_IDS: CAFE }, refundFails = false, claim = [] } = {}) {
  const calls = { gateway: [], rpc: [] };
  const fetcher = async (url, init = {}) => {
    const path = url.replace("https://api.moyasar.com/v1", ""), method = init.method ?? "GET";
    calls.gateway.push({ method, path, body: init.body ? JSON.parse(init.body) : null, authorization: init.headers?.Authorization });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
    let match;
    if (method === "GET" && (match = /^\/payments\/([0-9a-f-]{36})$/.exec(path))) return payments[match[1]] ? json(payments[match[1]]) : json({ type: "record_not_found", message: "none" }, 404);
    if (method === "GET" && path.startsWith("/payments?metadata")) return json({ payments: Object.values(payments) });
    if (method === "GET" && (match = /^\/tokens\/(token_\w+)$/.exec(path))) return tokens[match[1]] ? json(tokens[match[1]]) : json({ type: "record_not_found" }, 404);
    if (method === "DELETE" && path.startsWith("/tokens/")) return new Response(null, { status: 204 });
    if (method === "POST" && (match = /^\/payments\/([0-9a-f-]{36})\/refund$/.exec(path))) {
      if (refundFails) return json({ type: "invalid_request", message: "cannot refund" }, 400);
      payments[match[1]] = { ...payments[match[1]], status: "refunded", refunded: payments[match[1]].amount };
      return json(payments[match[1]]);
    }
    if (method === "POST" && path === "/payments") {
      const body = JSON.parse(init.body);
      if (payments[body.given_id]) return json(payments[body.given_id], 201);
      if (body.source.token === "token_declined00") { payments[body.given_id] = paid({ id: body.given_id, status: "failed", description: body.description, metadata: body.metadata, source: { type: "creditcard", company: "visa", number: "XXXX-1111", message: "INSUFFICIENT FUNDS" } }); return json(payments[body.given_id], 201); }
      if (body.source.token === "token_invalid000") return json({ type: "invalid_request_error", message: "The token is invalid." }, 400);
      if (body.source.token === "token_timeout000") throw new Error("fixture timeout");
      payments[body.given_id] = paid({ id: body.given_id, amount: body.amount, description: body.description, metadata: body.metadata });
      return json(payments[body.given_id], 201);
    }
    if (method === "POST" && path === "/payment_intents") return json({ id: "intent", client_secret: "pi_secret_fixture", ...JSON.parse(init.body), status: "created" }, 201);
    throw new Error("unexpected gateway call " + method + " " + path);
  };
  const admin = { rpc: async (name, args) => {
    calls.rpc.push({ name, args });
    if (name === "approve_card_paid_subscription_request") return approve ? approve(args) : { data: { approved: true, subscriptionId: "sub" }, error: null };
    if (name === "claim_card_subscription_renewals") return { data: claim, error: null };
    return { data: null, error: null };
  } };
  const imports = { "@/lib/supabase/admin": { createAdminClient: () => admin } };
  return { calls, payments, env,
    moyasar: load("lib/payments/moyasar.ts", env, imports, fetcher),
    settlement: load("lib/payments/card-settlement.ts", env, imports, fetcher),
    renewals: load("lib/payments/card-renewals.ts", env, imports, fetcher) };
}
const rpc = (w, name) => w.calls.rpc.filter(call => call.name === name);
const gateway = (w, method, pattern) => w.calls.gateway.filter(call => call.method === method && pattern.test(call.path));

(async () => {
  // ── The switch ────────────────────────────────────────────────────────────────────────────────────────────
  let w = world({ env: {} });
  check(!w.moyasar.cardPaymentsEnabled() && !w.moyasar.cardPaymentsOpenFor(CAFE), "nothing set: card payment is off");
  w = world({ env: { ...testKeys, MOYASAR_PAYMENTS: "" } });
  check(!w.moyasar.cardPaymentsEnabled(), "keys alone do not switch it on");
  w = world({ env: { ...testKeys } });
  check(w.moyasar.cardPaymentsEnabled() && !w.moyasar.cardPaymentsOpenFor(CAFE), "test keys: no account is offered card payment unless it is named");
  w = world({ env: { ...testKeys, MOYASAR_PAYMENTS_CAFE_IDS: `${CAFE}, not-an-id` } });
  check(w.moyasar.cardPaymentsOpenFor(CAFE) && !w.moyasar.cardPaymentsOpenFor(REQUEST), "test keys: only the named account");
  w = world({ env: { ...liveKeys } });
  check(w.moyasar.cardPaymentsOpenFor(CAFE), "live keys with no list: every account");
  w = world({ env: { ...liveKeys, MOYASAR_PAYMENTS_CAFE_IDS: REQUEST } });
  check(!w.moyasar.cardPaymentsOpenFor(CAFE) && w.moyasar.cardPaymentsOpenFor(REQUEST), "live keys with a list: the listed accounts first");
  w = world({ env: { ...liveKeys, NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY: "pk_test_fixture" } });
  check(!w.moyasar.cardPaymentsEnabled(), "a live key beside a test key: off");

  // ── A payment is tied to its request by a line only the server writes ────────────────────────────────────
  check(w.moyasar.requestIdFromDescription(w.moyasar.requestDescription(REQUEST)) === REQUEST, "the description names the request");
  check(w.moyasar.requestIdFromDescription(`x Branda subscription request ${REQUEST}`) === null && w.moyasar.requestIdFromDescription("Coffee") === null, "nothing else is read as a request");
  check(w.moyasar.toHalalas(64.4) === 6440 && w.moyasar.toHalalas(184) === 18400 && w.moyasar.toHalalas(0.07) === 7, "riyals to halalas without a float slip");
  check(w.moyasar.lastFourOf(paid()) === "1010", "the card's last four digits");

  // ── Settlement ───────────────────────────────────────────────────────────────────────────────────────────
  w = world({ payments: { [PAYMENT]: paid() } });
  let result = await w.settlement.settleCardPayment(PAYMENT);
  let sent = rpc(w, "approve_card_paid_subscription_request")[0]?.args;
  check(result.state === "paid" && result.requestId === REQUEST, "a paid payment activates its request");
  check(sent.p_request_id === REQUEST && sent.p_payment.paymentId === PAYMENT && sent.p_payment.amountHalalas === "7500" && sent.p_payment.currency === "SAR" && sent.p_payment.kind === "checkout", "the database is given what the gateway said, not what a browser said");
  check(gateway(w, "GET", /^\/payments\//).length === 1 && gateway(w, "GET", /^\/payments\//)[0].authorization.startsWith("Basic "), "the payment was read from the gateway with the secret key");
  check(!("token" in sent.p_payment), "no card is kept when the payer did not ask for renewal");

  w = world({ payments: { [PAYMENT]: paid({ status: "initiated" }) } });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "pending" && rpc(w, "approve_card_paid_subscription_request").length === 0, "the bank's check is not finished: nothing is activated");

  w = world({ payments: { [PAYMENT]: paid({ status: "failed", source: { message: "DECLINED" } }) } });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "failed" && rpc(w, "approve_card_paid_subscription_request").length === 0, "a declined payment activates nothing");

  w = world({ payments: { [PAYMENT]: paid({ refunded: 7500 }) } });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "refunded" && rpc(w, "approve_card_paid_subscription_request").length === 0, "a payment already sent back activates nothing");

  w = world({ payments: { [PAYMENT]: paid({ description: "Coffee order" }) } });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "unknown" && w.calls.rpc.length === 0 && gateway(w, "POST", /refund/).length === 0, "a payment that names no request is left alone");

  w = world({});
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "unknown" && (await w.settlement.settleCardPayment("../../etc")).state === "unknown" && gateway(w, "GET", /etc/).length === 0, "an unknown or malformed id reaches nothing");

  for (const reason of ["amount_mismatch", "request_closed", "plan_unavailable", "brand_unavailable", "nothing_due", "request_missing"]) {
    w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: { approved: false, reason }, error: null }) });
    result = await w.settlement.settleCardPayment(PAYMENT);
    const record = rpc(w, "record_card_payment_refund")[0]?.args.p_payment;
    check(result.state === "refunded" && gateway(w, "POST", /refund$/).length === 1 && record.status === "refunded" && record.note === reason, `refused by the database (${reason}): the money goes back and is recorded`);
  }

  w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: null, error: { message: "Upgrade source changed" } }) });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "refunded" && gateway(w, "POST", /refund$/).length === 1, "the request's price no longer holds: the money goes back");

  w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: null, error: { message: "could not serialize access" } }) });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "pending" && gateway(w, "POST", /refund$/).length === 0, "a passing database error: nothing is sent back, the next caller settles it");

  w = world({ payments: { [PAYMENT]: paid() }, refundFails: true, approve: () => ({ data: { approved: false, reason: "request_closed" }, error: null }) });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "refund_needed" && rpc(w, "record_card_payment_refund")[0].args.p_payment.status === "refund_needed", "a refund the gateway refuses is recorded for a person to finish");

  w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: { approved: true, already: true, subscriptionId: "sub" }, error: null }) });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "paid" && gateway(w, "POST", /refund$/).length === 0, "the same payment arriving twice is answered from the record");

  w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: { approved: false, already: true, reason: "payment_refunded" }, error: null }) });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "refunded" && gateway(w, "POST", /refund$/).length === 0, "a payment sent back earlier is not sent back again");

  // A caller cannot hand in its own version of a payment under another id
  w = world({ payments: { [PAYMENT]: paid({ status: "failed" }) } });
  result = await w.settlement.settleCardPayment(PAYMENT, paid({ id: "00000000-0000-4000-8000-000000000000" }));
  check(result.state === "failed", "a payment object for another id is ignored and the gateway is asked");

  // ── The saved card ───────────────────────────────────────────────────────────────────────────────────────
  const withToken = paid({ source: { type: "creditcard", company: "visa", number: "4111-11XX-XXXX-1111", token: "token_active0000" } });
  w = world({ payments: { [PAYMENT]: withToken }, tokens: { token_active0000: { id: "token_active0000", status: "active", brand: "visa", month: "12", year: "2030", last_four: "1111" } },
    approve: () => ({ data: { approved: true, subscriptionId: "sub", replacedToken: "token_oldcard000" }, error: null }) });
  await w.settlement.settleCardPayment(PAYMENT);
  sent = rpc(w, "approve_card_paid_subscription_request")[0].args.p_payment;
  check(sent.token === "token_active0000" && sent.expMonth === "12" && sent.expYear === "2030" && sent.lastFour === "1111", "the payer asked for renewal: the card is kept with its expiry");
  check(gateway(w, "DELETE", /token_oldcard000$/).length === 1, "the card it replaces is deleted at the gateway");

  w = world({ payments: { [PAYMENT]: withToken }, tokens: { token_active0000: { id: "token_active0000", status: "initiated" } } });
  await w.settlement.settleCardPayment(PAYMENT);
  check(!("token" in rpc(w, "approve_card_paid_subscription_request")[0].args.p_payment), "a card the gateway cannot charge later is not kept");

  // A browser that types kind=renewal on its own payment gets no renewal: the database finds no open try with that id
  w = world({ payments: { [PAYMENT]: paid({ metadata: { kind: "renewal" } }) }, approve: () => ({ data: null, error: { message: "Renewal attempt is not open" } }) });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(rpc(w, "approve_card_paid_subscription_request")[0].args.p_payment.attemptId === PAYMENT && result.state === "refunded", "a forged renewal is refused and sent back");

  // ── Automatic renewal ────────────────────────────────────────────────────────────────────────────────────
  const job = (over = {}) => ({ attemptId: PAYMENT, requestId: REQUEST, cafeId: CAFE, amountHalalas: 7500, resumed: false, token: "token_active0000", ...over });
  w = world({ env: {}, claim: [job()] });
  result = await w.renewals.runCardRenewals();
  check(result.enabled === false && w.calls.rpc.length === 0 && w.calls.gateway.length === 0, "switched off: the worker claims and charges nothing");

  w = world({ claim: [job()] });
  result = await w.renewals.runCardRenewals();
  const charge = gateway(w, "POST", /^\/payments$/)[0].body;
  check(result.paid === 1 && charge.given_id === PAYMENT && charge.amount === 7500 && charge.currency === "SAR" && charge.source.type === "token" && charge.source["3ds"] === false, "a due renewal is charged once, under the try's own id");
  check(charge.description === `Branda subscription request ${REQUEST}` && charge.metadata.kind === "renewal", "the charge names its request and says it is a renewal");
  sent = rpc(w, "approve_card_paid_subscription_request")[0].args.p_payment;
  check(sent.kind === "renewal" && sent.attemptId === PAYMENT && !("token" in sent), "the renewal is approved against its try");

  w = world({ claim: [job({ token: "token_declined00" })] });
  result = await w.renewals.runCardRenewals();
  let failed = rpc(w, "fail_card_subscription_renewal")[0]?.args;
  check(result.failed === 1 && failed.p_attempt_id === PAYMENT && failed.p_retry === true && /INSUFFICIENT/.test(failed.p_message), "a declined renewal is recorded and tried again later");

  w = world({ claim: [job({ token: "token_invalid000" })] });
  await w.renewals.runCardRenewals();
  check(rpc(w, "fail_card_subscription_renewal")[0].args.p_retry === false, "a card the gateway no longer knows is not tried again");

  w = world({ claim: [job({ token: "token_timeout000" })] });
  result = await w.renewals.runCardRenewals();
  check(result.waiting === 1 && rpc(w, "fail_card_subscription_renewal").length === 0, "no answer from the gateway: the try stays open, nothing is assumed");

  // The try was cut off after the charge: the payment is read back, never charged again
  w = world({ claim: [job({ resumed: true })], payments: { [PAYMENT]: paid({ metadata: { kind: "renewal" } }) } });
  result = await w.renewals.runCardRenewals();
  check(result.paid === 1 && gateway(w, "POST", /^\/payments$/).length === 0, "a try that was cut off is read back from the gateway, not charged twice");

  w = world({ claim: [job({ resumed: true, token: null })] });
  await w.renewals.runCardRenewals();
  check(gateway(w, "POST", /^\/payments$/).length === 0 && rpc(w, "fail_card_subscription_renewal")[0].args.p_retry === false, "no card left: the try is closed without a charge");

  w = world({ claim: [job()], payments: {} , approve: () => ({ data: { approved: false, reason: "request_closed" }, error: null }) });
  result = await w.renewals.runCardRenewals();
  check(gateway(w, "POST", /refund$/).length === 1 && result.failed === 1, "a renewal charged for a request that closed meanwhile goes back");

  // ── The source itself ────────────────────────────────────────────────────────────────────────────────────
  const webhook = read("app/api/payments/moyasar/webhook/route.ts"), back = read("app/api/payments/moyasar/return/route.ts");
  const intent = read("app/api/payments/moyasar/intent/route.ts"), cron = read("app/api/payments/moyasar/renewals/route.ts");
  check(/timingSafeEqual/.test(webhook) && /expected\.length < 24/.test(webhook) && /settleCardPayment\(paymentId\)/.test(webhook) && !/settleCardPayment\(paymentId,/.test(webhook), "the gateway's notice is checked by its secret and only its id is used");
  check(/settleCardPayment\(paymentId\)/.test(back) && !/searchParams\.get\("status"\)/.test(back), "the return page uses the id alone, never the words in the address");
  check(/cafe\.role !== "owner"/.test(intent) && /cardPaymentsOpenFor\(cafe\.id\)/.test(intent) && /\.eq\("cafe_id", cafe\.id\)/.test(intent) && /row\.status !== "awaiting_receipt"/.test(intent), "only the owner starts a payment, for an open request of their own brand");
  check(/amountHalalas,\s*\n\s*description: requestDescription\(requestId\)/.test(intent.replace(/\r/g, "")) && !/body\.amount/.test(intent), "the amount comes from the request, never from the browser");
  check(/CRON_SECRET/.test(cron) && /timingSafeEqual/.test(cron), "the renewal worker answers the scheduler alone");
  const vercel = JSON.parse(read("vercel.json"));
  check(vercel.crons.some(item => item.path === "/api/payments/moyasar/renewals"), "the renewal worker is scheduled");
  check(vercel.buildCommand === "npm run build && node scripts/verify-deployment-size.mjs", "the deployment guard's build command is untouched");

  const form = read("components/dashboard/payments/moyasar-card-payment.tsx");
  check(/moyasar-payment-form@\d+\.\d+\.\d+\/dist\/moyasar\.umd\.js"/.test(form) && /FORM_SCRIPT_INTEGRITY = "sha384-/.test(form) && /script\.integrity = FORM_SCRIPT_INTEGRITY/.test(form), "the gateway's form is pinned to a version and a fingerprint");
  check(/use_payment_intent: true/.test(form) && /save_card: autoRenew/.test(form) && !/sk_(test|live)/.test(form), "the form completes a payment the server approved, and keeps the card only when asked");
  for (const file of ["components/dashboard/payments/moyasar-card-payment.tsx", "components/dashboard/payments/saved-card-panel.tsx", "components/dashboard/pages/subscription-page.tsx", "lib/platform/subscription-card.ts"])
    check(!/MOYASAR_SECRET_KEY|createAdminClient|server-only/.test(read(file)), `${file} holds nothing of the server's`);
  for (const file of ["lib/payments/moyasar.ts", "lib/payments/card-settlement.ts", "lib/payments/card-renewals.ts", "lib/data/subscription-card.ts"])
    check(/^import "server-only";/.test(read(file)), `${file} cannot be bundled for a browser`);
  check(!/NEXT_PUBLIC_[A-Z_]*SECRET/.test(read("lib/payments/moyasar.ts")), "the secret key has no public name");
  check(!/token/.test(read("lib/platform/subscription-card.ts").replace(/token never/g, "")), "the page's card shape has no token");

  const sql = read("supabase/migrations/20261203010000_subscription_card_payments.sql");
  for (const name of ["approve_card_paid_subscription_request(uuid, jsonb)", "record_card_payment_refund(jsonb)", "subscription_card_state(uuid)", "subscription_card_set_auto_renew(uuid, boolean, uuid)", "subscription_card_forget(uuid, uuid)", "claim_card_subscription_renewals(integer)", "fail_card_subscription_renewal(uuid, text, boolean)"])
    check(sql.split(`public.${name}`).length === 3, `${name} is taken from everyone and given to the service role alone`);
  check(/REVOKE ALL ON FUNCTION[\s\S]+FROM PUBLIC, anon, authenticated;\s+GRANT EXECUTE ON FUNCTION[\s\S]+TO service_role;/.test(sql), "no browser session can call the card functions");
  check(/REVOKE ALL ON SCHEMA subscription_card_private FROM PUBLIC, anon, authenticated, service_role/.test(sql) && (sql.match(/ENABLE ROW LEVEL SECURITY/g) ?? []).length === 3, "the private tables are closed");
  check(/provider_payment_id text NOT NULL UNIQUE/.test(sql) && /UNIQUE \(subscription_id, renews_from, try_number\)/.test(sql), "one payment settles once, one try is queued once");
  check(/\(p_payment->>'amountHalalas'\)::bigint <> round\(v_request\.amount_sar \* 100\)::bigint/.test(sql) && /upper\(coalesce\(p_payment->>'currency', ''\)\) <> 'SAR'/.test(sql), "the database compares the amount and the currency itself");
  check(/md5\(pg_get_functiondef\('public\.admin_approve_subscription_request\(uuid\)'::regprocedure\)\) <> '[0-9a-f]{32}'/.test(sql), "the card approval refuses to install beside a bank approval it was not copied from");
  check(!/token/.test(sql.slice(sql.indexOf("FUNCTION public.subscription_card_state"), sql.indexOf("FUNCTION public.subscription_card_set_auto_renew"))), "the card's token is not in what the page is given");

  console.log(`check-moyasar-card-payments: ${checks} checks passed`);
})().catch(error => { console.error(error); process.exit(1); });
