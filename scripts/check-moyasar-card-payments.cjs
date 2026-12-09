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
const PAYMENT = "99999999-8888-4777-8666-555555555555", GROUP = "77777777-6666-4555-8444-333333333333";
const testKeys = { MOYASAR_PAYMENTS: "on", MOYASAR_SECRET_KEY: "sk_test_fixture", NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY: "pk_test_fixture" };
const liveKeys = { MOYASAR_PAYMENTS: "on", MOYASAR_SECRET_KEY: "sk_live_fixture", NEXT_PUBLIC_MOYASAR_PUBLISHABLE_KEY: "pk_live_fixture" };

function paid(over = {}) {
  return { id: PAYMENT, status: "paid", amount: 7500, currency: "SAR", refunded: 0, description: `Branda subscription request ${REQUEST}`,
    metadata: { request_id: REQUEST }, source: { type: "creditcard", company: "mada", number: "4201-32XX-XXXX-1010", token: null, message: "APPROVED" }, ...over };
}

/** A world: what the gateway holds and how the database answers, with a record of every call made */
function world({ payments = {}, tokens = {}, approve, approveGroup, env = { ...testKeys, MOYASAR_PAYMENTS_CAFE_IDS: CAFE }, refundFails = false, claim = [] } = {}) {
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
    if (name === "approve_card_paid_checkout") return approveGroup ? approveGroup(args) : { data: { approved: true, requestId: REQUEST, subscriptionId: "sub", subscriptionIds: ["sub", "sub2"] }, error: null };
    if (name === "claim_card_subscription_renewals") return { data: claim, error: null };
    if (name === "card_payment_cafe") return { data: CAFE, error: null };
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
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "refunded" && gateway(w, "POST", /refund$/).length === 1, "recorded as sent back while the gateway still holds it as paid: the refund is tried again");
  w = world({ payments: { [PAYMENT]: paid({ status: "refunded" }) } });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "refunded" && gateway(w, "POST", /refund$/).length === 0 && rpc(w, "record_card_payment_refund")[0]?.args.p_payment.status === "refunded", "a payment the gateway already returned is not sent back again and its record stops waiting");
  // Test keys: a test payment for an account that is not named for testing never activates a real plan
  w = world({ payments: { [PAYMENT]: paid() }, env: { ...testKeys, MOYASAR_PAYMENTS_CAFE_IDS: REQUEST } });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "refunded" && rpc(w, "approve_card_paid_subscription_request").length === 0, "test keys: a payment for an unnamed account is sent back, nothing is activated");
  // An approval that can never pass (the brand's plans cannot share the end date) sends the money back
  w = world({ payments: { [PAYMENT]: paid() }, approve: () => ({ data: null, error: { message: "brand_subscription_invalid_deadline" } }) });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "refunded", "a permanent approval error is refunded, not left pending");

  // A caller cannot hand in its own version of a payment under another id
  w = world({ payments: { [PAYMENT]: paid({ status: "failed" }) } });
  result = await w.settlement.settleCardPayment(PAYMENT, paid({ id: "00000000-0000-4000-8000-000000000000" }));
  check(result.state === "failed", "a payment object for another id is ignored and the gateway is asked");

  // ── Several plans in one payment (2026-12-08) ──────────────────────────────────────────────────────────────
  const groupPaid = (over = {}) => paid({ amount: 24000, description: `Branda subscription checkout ${GROUP}`, metadata: { request_id: REQUEST, checkout_group: GROUP }, ...over });
  check(w.moyasar.checkoutGroupFromDescription(w.moyasar.checkoutDescription(GROUP)) === GROUP && w.moyasar.requestIdFromDescription(w.moyasar.checkoutDescription(GROUP)) === null
    && w.moyasar.checkoutGroupFromDescription(w.moyasar.requestDescription(REQUEST)) === null, "a checkout's line names its group and is never read as one request");
  w = world({ payments: { [PAYMENT]: groupPaid() } });
  result = await w.settlement.settleCardPayment(PAYMENT);
  sent = rpc(w, "approve_card_paid_checkout")[0]?.args;
  check(result.state === "paid" && result.requestId === REQUEST && rpc(w, "approve_card_paid_subscription_request").length === 0, "a paid checkout is approved as one group, never as a single request");
  check(sent.p_group === GROUP && sent.p_payment.amountHalalas === "24000" && sent.p_payment.kind === "checkout" && !("attemptId" in sent.p_payment), "the group is given the whole amount the gateway read");
  w = world({ payments: { [PAYMENT]: groupPaid({ metadata: { kind: "renewal", checkout_group: GROUP } }) } });
  await w.settlement.settleCardPayment(PAYMENT);
  sent = rpc(w, "approve_card_paid_checkout")[0].args.p_payment;
  check(sent.kind === "renewal" && sent.attemptId === PAYMENT && !("token" in sent), "a group marked as a renewal is checked against the group's open tries (the database refunds a browser that types it)");
  for (const reason of ["checkout_changed", "amount_mismatch", "request_closed"]) {
    w = world({ payments: { [PAYMENT]: groupPaid() }, approveGroup: () => ({ data: { approved: false, reason, requestId: REQUEST }, error: null }) });
    result = await w.settlement.settleCardPayment(PAYMENT);
    const record = rpc(w, "record_card_payment_refund")[0]?.args.p_payment;
    check(result.state === "refunded" && gateway(w, "POST", /refund$/).length === 1 && record.checkoutGroup === GROUP && record.requestId === REQUEST && record.amountHalalas === 24000,
      `a checkout refused as a whole (${reason}): the whole payment goes back and is filed under its group`);
  }
  w = world({ payments: { [PAYMENT]: groupPaid() }, approveGroup: () => ({ data: { approved: false, reason: "request_missing" }, error: null }) });
  result = await w.settlement.settleCardPayment(PAYMENT);
  check(result.state === "refunded" && rpc(w, "record_card_payment_refund")[0].args.p_payment.requestId === null, "an unknown group: the money goes back with no request to file it under");
  w = world({ payments: { [PAYMENT]: groupPaid() }, approveGroup: () => ({ data: null, error: { message: "could not serialize access" } }) });
  check((await w.settlement.settleCardPayment(PAYMENT)).state === "pending" && gateway(w, "POST", /refund$/).length === 0, "a passing database error on a checkout: nothing is sent back");
  w = world({ payments: { [PAYMENT]: groupPaid(), "12121212-3434-4565-8787-909090909090": paid({ id: "12121212-3434-4565-8787-909090909090", description: `Branda subscription checkout 00000000-0000-4000-8000-000000000000` }) } });
  result = await w.settlement.settlePaymentsNamingRequest(REQUEST, GROUP);
  check(result.state === "paid" && gateway(w, "GET", /metadata\[checkout_group\]=/).length === 1 && rpc(w, "approve_card_paid_checkout").length === 1 && rpc(w, "approve_card_paid_checkout")[0].args.p_group === GROUP,
    "the owner's refresh finds a checkout's payment by its group and settles only that group");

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

  // A brand's plans due together: one charge for their total, approved as one group (the owner's word of 2026-12-08)
  w = world({ claim: [job({ checkoutGroup: GROUP, amountHalalas: 24800 })] });
  result = await w.renewals.runCardRenewals();
  const groupCharge = gateway(w, "POST", /^\/payments$/);
  check(result.paid === 1 && groupCharge.length === 1 && groupCharge[0].body.amount === 24800 && groupCharge[0].body.description === `Branda subscription checkout ${GROUP}`
    && groupCharge[0].body.metadata.checkout_group === GROUP && groupCharge[0].body.given_id === PAYMENT, "several plans: one charge of the saved card for their total");
  sent = rpc(w, "approve_card_paid_checkout")[0]?.args;
  check(sent?.p_group === GROUP && sent.p_payment.kind === "renewal" && sent.p_payment.attemptId === PAYMENT && rpc(w, "approve_card_paid_subscription_request").length === 0, "the group renewal is approved together against its first try");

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
  check(/!maySubscribeAndPay\(cafe\.id, cafe\.role\)/.test(intent) && /role === "owner" \|\| maintenancePaysSubscription/.test(read("lib/platform/maintenance-payers.ts")) && /role === "platform_admin" && !!cafeId && MAINTENANCE_SUBSCRIPTION_PAYERS\.has\(cafeId\)/.test(read("lib/platform/maintenance-payers.ts")) && /cardPaymentsOpenFor\(cafe\.id\)/.test(intent) && /\.eq\("cafe_id", cafe\.id\)/.test(intent) && /row\.status !== "awaiting_receipt"/.test(intent), "only the owner (or an administrator in maintenance for a listed brand) starts a payment, for an open request of their own brand");
  check(/amountHalalas,\s*\n\s*description: requestDescription\(requestId\)/.test(intent.replace(/\r/g, "")) && !/body\.amount/.test(intent), "the amount comes from the request, never from the browser");
  check(/\.eq\("checkout_group", group\)\.eq\("cafe_id", cafe\.id\)/.test(intent) && /reduce\(\(sum, item\) => sum \+ toHalalas\(Number\(item\.amount_sar\)\), 0\)/.test(intent) && /description: checkoutDescription\(group\)/.test(intent),
    "a checkout's amount is the sum of its own brand's requests, never the browser's");
  check(/if \(row\.checkout_group\) return refuse\(409/.test(intent), "a plan of a checkout cannot be paid on its own");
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

  const groups = read("supabase/migrations/20261208070000_subscription_checkout_groups.sql");
  check(/REVOKE ALL ON FUNCTION public\.approve_card_paid_checkout\(uuid, jsonb\) FROM PUBLIC, anon, authenticated;\s+GRANT EXECUTE ON FUNCTION public\.approve_card_paid_checkout\(uuid, jsonb\) TO service_role;/.test(groups), "the group approval is the service role's alone");
  check(/REVOKE ALL ON FUNCTION public\.create_subscription_checkout\(jsonb, numeric\), public\.owner_cancel_subscription_checkout\(uuid\) FROM PUBLIC, anon, service_role;\s+GRANT EXECUTE ON FUNCTION public\.create_subscription_checkout\(jsonb, numeric\), public\.owner_cancel_subscription_checkout\(uuid\) TO authenticated;/.test(groups), "the owner functions are for signed-in owners");
  check(/REVOKE ALL ON FUNCTION subscription_card_private\.approve_checkout_member\([^)]*\) FROM PUBLIC, anon, authenticated, service_role;/.test(groups), "the per-plan approval is reachable from the group approval alone");
  check(/\(p_payment->>'amountHalalas'\)::bigint <> v_sum_halalas/.test(groups) && /upper\(coalesce\(p_payment->>'currency', ''\)\) <> 'SAR'/.test(groups), "the database compares the whole payment with the sum of the group");
  check(/IF v_known\.status = 'paid' AND v_known\.checkout_group = p_group THEN/.test(groups), "the same payment arriving twice for a group is answered from the record");
  check(/EXCLUDE USING gist \(cafe_id WITH =, \(coalesce\(checkout_group, id\)\) WITH <>\)/.test(groups), "a brand still holds one open checkout");
  check(/Every start before any approval/.test(groups) && groups.indexOf("v_starts := v_starts || v_start") < groups.indexOf("approve_checkout_member(v_ids[i]"), "every plan's start is taken before the shared end date moves");
  check(/md5\(pg_get_functiondef\('public\.approve_card_paid_subscription_request\(uuid,jsonb\)'::regprocedure\)\) <> '[0-9a-f]{32}'/.test(groups), "the group approval refuses to install beside a card approval it was not copied from");

  console.log(`check-moyasar-card-payments: ${checks} checks passed`);
})().catch(error => { console.error(error); process.exit(1); });
