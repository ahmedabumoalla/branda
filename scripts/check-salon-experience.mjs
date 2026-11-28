import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
let checks = 0;
function ok(value, label) { assert.ok(value, label); checks++; }
async function reject(fn, pattern) { await assert.rejects(fn, pattern); checks++; }
async function load(file, stubs = {}) {
  const source = await readFile(file, "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports = {};
  new Function("require", "exports", code)(name => {
    if (name === "server-only") return {};

    if (name === "next/image") return { __esModule: true, default: (input) => { const props = { ...input }; delete props.unoptimized; delete props.priority; return React.createElement("img", props); } };
    if (name in stubs) return stubs[name];
    if (name.endsWith(".module.css")) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (["react", "react/jsx-runtime", "zod", "lucide-react"].includes(name) || name.startsWith("node:")) return require(name);
    throw new Error(`Unmocked dependency ${name}`);
  }, exports);
  return exports;
}
const originalFetch = globalThis.fetch;
const originalEnvironment = [process.env.VERCEL, process.env.VERCEL_ENV];
process.env.VERCEL = "1"; process.env.VERCEL_ENV = "production";
globalThis.fetch = async () => { throw new Error("Real network disabled in salon tests"); };
try {
  let publicBrand = null, directBrand = { id: "salon", status: "active", business_category: "hair_salons" }, adminReads = 0;
  const brandQuery = admin => { const query = { select: () => query, eq: () => query, is: () => query, maybeSingle: async () => { if (admin) adminReads++; return { data: admin ? directBrand : null, error: null }; } }; return query; };
  const cafeLookup = await load("lib/data/cafes.ts", {
    "@/lib/supabase/server": { createClient: async () => ({ from: () => brandQuery(false), rpc: async () => ({ data: publicBrand ? [publicBrand] : [], error: null }) }) },
    "@/lib/supabase/admin": { createAdminClient: () => ({ from: () => brandQuery(true) }) },
    ...Object.fromEntries(["@/lib/auth/active-user","@/lib/auth/active-profile-role","@/lib/whatsapp/brand-connection-types","@/lib/staff/brand-staff-access","@/lib/brands/management","next/navigation","@/lib/platform/maintenance"].map(name => [name, {}])),
  });
  ok((await cafeLookup.getCafeBySlug("salon-test"))?.id === "salon", "unlisted active salon direct loyalty link shares public salon visibility");
  directBrand = { ...directBrand, business_category: "cafes_coffee" };
  ok(await cafeLookup.getCafeBySlug("private-cafe") === null, "private cafe remains inaccessible");
  directBrand = { ...directBrand, business_category: "hair_salons", status: "suspended" };
  ok(await cafeLookup.getCafeBySlug("inactive-salon") === null, "inactive salon cannot use direct lookup");
  directBrand = null;
  ok(await cafeLookup.getCafeBySlug("missing-salon") === null, "missing or deleted salon remains unavailable");
  publicBrand = { id: "public-cafe" }; const priorReads = adminReads;
  ok((await cafeLookup.getCafeBySlug("public-cafe"))?.id === "public-cafe" && adminReads === priorReads, "existing public cafe resolution remains unchanged");
  const types = await load("lib/salon/types.ts");
  const currency = await load("lib/currency/account-currency.ts", { "./world-currencies": await load("lib/currency/world-currencies.ts") });
  const currencyImports = { "@/lib/currency/account-currency": currency };
  const loyaltyTheme = await load("components/rast-loyalty/loyalty-theme.ts");
  const salonTheme = await load("components/salon/salon-theme.ts", { "@/components/rast-loyalty/loyalty-theme": loyaltyTheme });
  ok(types.salonInputTime("2030-05-10T14:30") === "2030-05-10T11:30:00.000Z", "Saudi input never depends on client timezone");
  assert.throws(() => types.salonInputTime("invalid")); checks++;
  assert.throws(() => types.salonInputTime("2030-02-30T14:30")); checks++;
  const glyphs = await load("lib/loyalty/stamp-style.ts");
  ok(glyphs.loyaltyStampStyle("scissors") === "scissors" && glyphs.stampPaths.scissors, "scissors share native wallet renderer");
  ok(glyphs.loyaltyStampStyle("comb") === "comb" && glyphs.loyaltyStampStyle(undefined) === "ceramic", "salon styles preserve cafe default");
  const id = "11111111-1111-4111-8111-111111111111";
  const cafeId = "22222222-2222-4222-8222-222222222222";
  let category = "hair_salons", featureList = ["menu", "pager", "offers", "loyalty"], rpcCalls = [];
  const rows = { cafes: { id: cafeId, name: "صالون الاختبار", slug: "salon-test", business_category: category }, salon_bookings: { id, cafe_id: cafeId, customer_name: "عميل اختبار", phone: "966500000001", status: "confirmed", version: 1, requested_start: "2030-05-10T11:30:00Z", scheduled_start: "2030-05-10T11:30:00Z", service_snapshot: { name: "حلاقة شعر", price: 40 }, portal_hash: "secret", client_key: "private" } };
  let staffCafe = cafeId;
  let bookingCountry = "SA";
  const currencyRequests = [];
  const queueFilters = [];
  function builder(table) {
    const result = () => ({ data: table === "cafes" ? { ...rows.cafes, business_category: category } : rows[table], error: null });
    const b = { then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject) };
    for (const method of ["select", "eq", "is", "gte", "maybeSingle", "single", "order", "limit"]) b[method] = () => b;
    b.in = (field, values) => { queueFilters.push([field, values]); return b; };
    b.or = expression => { queueFilters.push(expression); return b; };
    b.range = async () => ({ data: [rows.salon_bookings], count: 1, error: null });
    return b;
  }
  const digits = await load("lib/auth/input-digits.ts");
  const brandPhone = await load("lib/auth/brand-phone.ts", { "@/lib/auth/input-digits": digits, "@/lib/auth/world-phone-plans": await load("lib/auth/world-phone-plans.ts"), "@/lib/loyalty/world-mobile-rules": await load("lib/loyalty/world-mobile-rules.ts"), "@/lib/auth/arab-phone-rules": await load("lib/auth/arab-phone-rules.ts") });
  const signing = { "@/lib/auth/brand-phone": brandPhone, "@/lib/barndaksa/env": { getSupabaseServiceRoleKey: () => "test-secret-only-never-production" } };
  const loyaltySessions = await load("lib/auth/loyalty-session-token.ts", signing);
  let linkContext = [{ cafe_id: cafeId, profile_id: id, slug: "salon-test", phone: "966500000001" }];
  const loyaltyLink = await load("lib/salon/loyalty-link.ts", { ...signing,
    "@/lib/auth/loyalty-session-token": loyaltySessions,
    "@/lib/supabase/admin": { createAdminClient: () => ({ rpc: async (name,args) => { assert.equal(name,"salon_loyalty_link_context"); assert.match(args.p_hash,/^[a-f0-9]{64}$/); return {data:linkContext,error:null}; } }) },
  });
  const degrees = await load("lib/salon/degrees.ts");
  const data = await load("lib/data/salon.ts", {
    "@/lib/data/brand-currency": { getBrandCurrency: async cafe => { currencyRequests.push(cafe); return currency.currencyForCountry(bookingCountry); } },
    "@/lib/salon/degrees": degrees,
    "@/lib/auth/brand-phone": brandPhone,
    "@/lib/data/brand-phone-country": { getBrandPhoneCountry: async () => "SA" },
    "@/lib/salon/loyalty-link": loyaltyLink,
    "next/headers": { headers: async () => new Headers({ "x-vercel-forwarded-for": "127.0.0.1" }) },
    "@/lib/supabase/admin": { createAdminClient: () => ({ from: builder, rpc: async (name, args) => { rpcCalls.push({ name, args }); return { data: true, error: null }; } }) },
    "@/lib/data/loyalty-identity": { getLoyaltyBrandAppearance: async () => ({ colors: { background: "#4a281d", foreground: "#ffffff", accent: "#d9a33f" } }) },
    "@/lib/supabase/server": { getSessionUser: async () => ({ id }) },
    "@/lib/barndaksa/env": { getSupabaseServiceRoleKey: () => "test-secret-only-never-production" },
    "@/lib/data/cafes": { requireOwnerCafeContext: async () => ({ id: cafeId, role: "owner", businessCategory: category }) },
    "@/lib/data/cashier": { requireCashierSessionContext: async () => ({cafeId: staffCafe, cashierId: id, canUsePager: true}), requireCashierPermission: async () => ({ cafeId: staffCafe, cashierId: id }) },
    "@/lib/data/feature-entitlements": { getCafeFeatureCodes: async () => featureList },
    "@/lib/salon/types": types,
  });
  const token = data.salonPortalToken(id);
  ok(/^[a-f0-9]{64}$/.test(token) && token === data.salonPortalToken(id), "retry-stable opaque capability");
  ok(token !== data.salonPortalToken(cafeId), "different bookings have different capabilities");
  ok(loyaltyLink.salonLoyaltyToken(id) !== token, "WhatsApp card capability differs from customer booking portal");
  const cardSession = await loyaltyLink.salonLoyaltySession(loyaltyLink.salonLoyaltyToken(id));
  ok(loyaltySessions.readLoyaltySessionToken(cardSession.token,"salon-test")?.profileId === id, "private link creates existing brand-scoped loyalty session");
  ok(await loyaltyLink.salonLoyaltySession("bad") === null, "malformed card capability rejected");
  const linkRoute = await load("app/salon/card/[token]/route.ts", { "next/server": require("next/server"), "@/lib/salon/loyalty-link": loyaltyLink });
  let linked = await linkRoute.GET(new Request("https://barndaksa.com/salon/card/test"), { params: Promise.resolve({token:loyaltyLink.salonLoyaltyToken(id)}) });
  ok(linked.status === 303 && linked.headers.get("location") === "https://barndaksa.com/loyalty/salon-test" && linked.headers.get("set-cookie").includes("HttpOnly"), "card link redirects to original loyalty page with HttpOnly session");
  ok(linked.headers.get("cache-control").includes("no-store") && linked.headers.get("referrer-policy") === "no-referrer", "capability response cannot be cached or leaked as referrer");
  linkContext = []; linked = await linkRoute.GET(new Request("https://barndaksa.com/salon/card/test"), { params: Promise.resolve({token:loyaltyLink.salonLoyaltyToken(id)}) });
  ok(linked.status === 404 && !linked.headers.get("set-cookie"), "expired or revoked link cannot mint cookie");
  const portal = await data.getSalonPortal(token);
  ok(portal.booking.currencyCode === "SAR" && currencyRequests.at(-1) === cafeId, "booking currency derives from its owning cafe");
  bookingCountry = "IQ";
  const iraqiPortal = await data.getSalonPortal(token);
  ok(iraqiPortal.booking.currencyCode === "IQD" && iraqiPortal.booking.service.price === 40, "Iraqi booking retains numeric amount with IQD denomination");
  const requestsBeforeList = currencyRequests.length;
  const iraqiBookings = await data.getSalonBookings();
  ok(iraqiBookings.bookings.every(booking => booking.currencyCode === "IQD") && currencyRequests.length === requestsBeforeList + 1, "list resolves account currency once, not per booking");
  bookingCountry = "SA";
  ok(portal.booking.phone === "" && !JSON.stringify(portal).includes("private") && !JSON.stringify(portal).includes("secret"), "public projection excludes phone and private hashes");
  ok(await data.getSalonPortal("wrong") === null, "invalid capabilities rejected before lookup");
  await reject(() => data.commandSalonBooking(id, 1, "confirm", null, "staff"), /مخصصة/);
  category = "cafes_coffee";
  const requestsBeforeDenied = currencyRequests.length;
  await reject(() => data.getSalonBookings(), /غير متاحة/);
  ok(currencyRequests.length === requestsBeforeDenied, "unauthorized account cannot trigger booking currency lookup");
  await reject(() => data.commandSalonBooking(id, 1, "call", null, "owner"), /غير متاحة/);
  ok(rpcCalls.length === 0, "unauthorized actors never reach RPC");
  category = "hair_salons"; featureList = ["menu"];
  await reject(() => data.commandSalonBooking(id, 1, "call", null, "owner"), /غير متاحة/);
  featureList = ["menu", "pager"];
  await data.commandSalonBooking(id, 1, "call", null, "staff");
  ok(rpcCalls[0].args.p_actor === id && rpcCalls[0].args.p_cafe === cafeId && rpcCalls[0].args.p_actor_kind === "staff", "actor and tenant derive from verified staff context");
  await data.commandSalonBooking(id, 1, "propose", "2030-05-11T11:30:00.000Z", "staff");
  ok(rpcCalls[1].args.p_action === "propose" && rpcCalls[1].args.p_actor_kind === "staff", "staff rescheduling uses verified pager actor");
  staffCafe = degrees.DEGREES_SALON_ID;
  const staffQueue = await data.getSalonBookings({status:"active"}, "staff", true);
  ok(queueFilters.at(-1)[1].includes("pending") && !staffQueue.bookings[0].phone, "100 Degrees staff queue includes new requests without exposing private phone");
  staffCafe = cafeId;
  await data.getSalonBookings({status:"active"}, "staff", true);
  ok(typeof queueFilters.at(-1) === "string" && !queueFilters.at(-1).includes("pending"), "other salons retain the confirmed queue");
  rpcCalls = [];
  await data.createSalonBooking({ id, slug: "salon-test", name: "عميل اختبار", phone: "٠٥٠٠٠٠٠٠٠١", serviceId: null, start: "2030-05-10T11:30:00.000Z" });
  ok(rpcCalls[0].name === "salon_create_booking_with_loyalty" && rpcCalls[0].args.p_loyalty_hash !== rpcCalls[0].args.p_portal_hash, "booking enrollment is atomic with independent hashed card capability");
  ok(rpcCalls[0].args.p_phone === "966500000001", "Arabic phone digits normalized");
  rows.cafes.id = degrees.DEGREES_SALON_ID;
  const serviceIds = ["3813d208-75ea-23d8-5502-2ce9f77ad015", id];
  await data.createSalonBooking({id, slug:"salon-test", name:"عميل اختبار", phone:"0500000001", serviceIds, start:"2030-05-10T11:30:00.000Z"});
  ok(rpcCalls.at(-1).name === "degrees_create_booking" && rpcCalls.at(-1).args.p_services.length === 2,"real imported haircut ID and multiple services accepted");
  rows.cafes.id = cafeId;
  ok(!rpcCalls[0].args.p_client_key.includes("127.0.0.1") && rpcCalls[0].args.p_portal_hash !== token, "IP and capabilities hashed before storage");

  async function workerHarness(options = {}) {
    let queue = options.kinds ?? ["call"], sent = [], finished = [], claims = 0, authorizations = 0;
    const db = { from: table => table === "salon_message_jobs" ? { select() { return this; }, eq() { return this; }, in() { return this; }, async limit() { return { data: options.degrees ? [{id}] : [], error: null }; } } : builder(table), rpc: async (name, args) => {
      if (name === "salon_claim_routed_messages") { claims++; if (options.degrees && !args.p_notifications_ready) return { data: [], error: null }; const jobs = queue.map(kind => ({ id: kind, kind, cafe_id: options.degrees ? degrees.DEGREES_SALON_ID : cafeId, booking_id: id, phone: "966500000001", lease_token: "lease" })); queue = []; return { data: jobs, error: null }; }
      if (name === "salon_authorize_dispatch") { authorizations++; return { data: options.authorized ?? true, error: null }; }
      if (name === "salon_finish_message") { finished.push(args); if (options.finishError) throw new Error("private db error"); return { data: true, error: null }; }
      throw new Error(name);
    } };
    const worker = await load("lib/salon/worker.ts", { "./loyalty-link": loyaltyLink, "./degrees": degrees,
      "@/lib/whatsapp/notification-sender": { selectNotificationSender: async () => options.offline ? null : { idInstance: "notice" } },
      "@/lib/supabase/admin": { createAdminClient: () => db }, "@/lib/data/salon": { salonPortalToken: () => token },
      "@/lib/data/feature-entitlements": { getCafeFeatureCodes: async () => options.features ?? ["menu", "pager", "loyalty"] },
      "@/lib/whatsapp/green-api": { isGreenApiBackupOnly: () => false, isPlatformAccessOnly: () => options.accessOnly ?? false, sendGreenApiCustomerMessage: async (sender, input) => { assert.equal(sender.idInstance, "notice"); sent.push(input); return { status: "queued", providerMessageId: "notice-id" }; }, isGreenApiConfigured: () => options.configured ?? true, sendGreenApiPagerMessage: async input => { sent.push(input); if (options.sendError) throw new Error("secret-provider-error"); return { providerMessageId: "provider-id" }; } }, "./types": types,
    });
    return { worker, sent, finished, counts: () => ({ claims, authorizations }) };
  }
  let h = await workerHarness({ configured: false }); await h.worker.runSalonMessageJobs(); ok(h.counts().claims === 0, "unconfigured transport never claims jobs");
  h = await workerHarness({ degrees: true, accessOnly: true }); await Promise.all([h.worker.runSalonMessageJobs(), h.worker.runSalonMessageJobs()]); ok(h.sent.length === 1 && h.sent[0].message.includes("اقترب موعدك") && h.finished[0].p_provider_id === "notice-id", "one 100 Degrees recall through verified notification sender");
  h = await workerHarness({ degrees: true, offline: true, accessOnly: true }); await h.worker.runSalonMessageJobs(); ok(h.counts().authorizations === 0 && h.sent.length === 0, "offline sender leaves notification pending");
  h = await workerHarness({ authorized: false }); await h.worker.runSalonMessageJobs(); ok(h.sent.length === 0, "stale or cancelled job never sends");
  h = await workerHarness(); await Promise.all([h.worker.runSalonMessageJobs(), h.worker.runSalonMessageJobs()]); ok(h.sent.length === 1 && h.finished.length === 1, "overlapping workers do not repeat call");
  ok(h.sent[0].message.includes("دورك جاء") && !h.sent[0].message.includes("الفاتورة"), "salon call names customer without cafe order semantics");
  h = await workerHarness({ sendError: true }); await h.worker.runSalonMessageJobs(); await h.worker.runSalonMessageJobs(); ok(h.sent.length === 1 && h.finished[0].p_provider_id === null && h.finished[0].p_error === "provider_send_uncertain", "ambiguous send recorded once without leaking credentials or retrying");
  h = await workerHarness({ finishError: true }); await h.worker.runSalonMessageJobs(); ok(h.sent.length === 1 && h.finished.length === 1, "successful send not retried when persistence fails");
  h = await workerHarness({ kinds: ["completed"] }); await h.worker.runSalonMessageJobs(); ok(h.sent[0].message.includes(`/salon/booking/${token}`) && h.sent[0].message.includes("/loyalty/salon-test"), "completion includes private review and existing loyalty links");
  h = await workerHarness({ kinds: ["completed"], features: ["pager"] }); await h.worker.runSalonMessageJobs(); ok(!h.sent[0].message.includes("/loyalty/"), "no unavailable loyalty link");
  h = await workerHarness({ kinds: ["owner_new", "owner_response", "proposed", "confirmed", "rejected"] }); await h.worker.runSalonMessageJobs(); ok(h.sent.length === 5 && h.sent.every(x => !x.message.includes("undefined")), "all notification kinds render");
  ok(h.sent.find(x => x.message.includes("عندك حجز جديد")).message.includes(`/dashboard/bookings?booking=${id}`), "owner deep link opens exact appointment");
  h = await workerHarness({ kinds: ["owner_declined"] }); await h.worker.runSalonMessageJobs();
  ok(h.sent.length === 1 && h.sent[0].message.includes("رفض العميل") && h.sent[0].message.includes(rows.salon_bookings.phone) && h.sent[0].message.includes("/dashboard/bookings?booking="), "decline notification explains rejection and includes customer phone for owner");
  h = await workerHarness({ kinds: ["loyalty_welcome"] }); await h.worker.runSalonMessageJobs(); await h.worker.runSalonMessageJobs();
  ok(h.sent.length === 1 && h.sent[0].message.includes(`/salon/card/${loyaltyLink.salonLoyaltyToken(id)}`) && h.sent[0].message.includes("ينتظر تأكيد الصالون"), "welcome sends one direct card link without falsely confirming appointment");
  const loyaltyEntry = await load("components/menu/brand-loyalty-entry.tsx", { "next/link": { __esModule: true, default: "a" }, "@/lib/analytics/public-tracking": { trackBrandEngagement() {} }, "./loyalty-link-content": { LoyaltyLinkContent: ({ label }) => React.createElement("span", null, label) } });
  const awlad = await load("lib/menu/awlad-al-izz.ts", { "./awlad-al-izz-catalog": await load("lib/menu/awlad-al-izz-catalog.ts") });
  const awladBrand = await load("components/menu/awlad-brand.tsx", { "@/lib/menu/awlad-al-izz": awlad });
  const degreesImports = { ...currencyImports, "@/lib/menu/awlad-al-izz": awlad, "@/components/menu/awlad-brand": awladBrand, "@/lib/salon/degrees": await load("lib/salon/degrees.ts"), "./degrees-opening": await load("components/salon/degrees-opening.tsx") };
  const publicUi = await load("components/salon/public-salon.tsx", { ...degreesImports, "@/app/actions/salon": {}, "@/lib/salon/types": types, "./salon-theme": salonTheme, "@/components/menu/brand-loyalty-entry": loyaltyEntry });
  const html = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { menu: { name: "صالون الاختبار", slug: "salon-test", products: [{ id, name: "حلاقة شعر", catalogKind: "service", price: 40, preparationTimeMinutes: 30, images: [] }, { id: cafeId, name: "زيت عناية", catalogKind: "product", price: 25, images: [] }], contacts: {}, loyaltyEnabled: true }, announcements: [{ id: "ad", title: "خدمة جديدة", description: "عناية باللحية" }], colors: { background: "#112211", foreground: "#ffffff", accent: "#aabbcc" } }));
  ok(html.includes("الخدمات والأسعار") && html.includes("منتجات العناية") && html.includes("حلاقة شعر") && html.includes("زيت عناية"), "services and retail products separated on public page");
  ok(html.includes('type="date"') && html.includes('type="time"') && !html.includes("نحضّر لك المنيو"), "direct booking without cafe loading or barber selector");
  ok(html.includes("خدمة جديدة") && html.includes("/loyalty/salon-test"), "announcements and original loyalty flow rendered");
  const slots = []; let cursor = 0;
  const hookReact = { ...React, useState: initial => { const i=cursor++; if (!(i in slots)) slots[i]=initial; return [slots[i],next=>{slots[i]=typeof next === "function" ? next(slots[i]) : next;}]; }, useRef: initial => { const i=cursor++; return slots[i] ?? (slots[i]={current:initial}); }, useEffect:()=>{}, useTransition:()=>[false,fn=>fn()] };
  const interactive = await load("components/salon/public-salon.tsx", { ...degreesImports, react: hookReact, "@/app/actions/salon": {}, "@/lib/salon/types": types, "./salon-theme": salonTheme, "@/components/menu/brand-loyalty-entry": loyaltyEntry });
  const props = {menu:{name:"صالون الاختبار",slug:"salon-test",contacts:{},categories:[{id:"hair",name:"الشعر"},{id:"beard",name:"اللحية"}],products:[{id,name:"حلاقة شعر",categoryId:"hair",catalogKind:"service",price:40,images:[]},{id:cafeId,name:"تهذيب اللحية",categoryId:"beard",catalogKind:"service",price:25,images:[]}]},announcements:[],colors:{background:"#112211",foreground:"#ffffff",accent:"#aabbcc"}};
  const walk = tree => Array.isArray(tree) ? tree.flatMap(walk) : tree && typeof tree==='object' ? [tree,...walk(tree.props?.children)] : [];
  const text = tree => Array.isArray(tree) ? tree.map(text).join('') : tree && typeof tree==='object' ? text(tree.props?.children) : typeof tree==='string' ? tree : '';
  const render = () => {cursor=0;return walk(interactive.PublicSalon(props));};
  let rendered = render();
  ok(rendered.filter(n=>n.type==='article').length===2 && !rendered.some(n=>n.props?.id==='offers'),"real services render and empty offers section is omitted");
  rendered.find(n=>n.type==='button'&&text(n)==='اللحية').props.onClick(); rendered=render();
  ok(rendered.filter(n=>n.type==='article').length===1 && text(rendered.find(n=>n.type==='article')).includes('تهذيب اللحية'),"category selection filters actual service cards");
  rendered.find(n=>n.type==='button'&&n.props['aria-label']==='احجز خدمة تهذيب اللحية').props.onClick(); rendered=render();
  ok(rendered.find(n=>n.type==='select').props.value===cafeId && slots[0]===true,"service booking opens modal with correct selected service");
  ok(text(rendered.find(n=>n.props?.id==='booking-heading')).includes('القادم يبدأ'),"booking heading preserves word separation across responsive layout");
  slots.length = 0;
  const renderDegrees = () => {cursor=0;return walk(interactive.PublicSalon({...props,menu:{...props.menu,cafeId:degrees.DEGREES_SALON_ID}}));};
  const boxes = () => renderDegrees().filter(n=>n.props?.type === "checkbox");
  boxes()[0].props.onChange({currentTarget:{checked:true}});
  boxes()[1].props.onChange({currentTarget:{checked:true}});
  ok(boxes().every(n=>n.props.checked) && text(renderDegrees().find(n=>n.props?.role==='status')).includes('٦٥'),"select two services in the same appointment and recalculate total");
  boxes()[0].props.onChange({currentTarget:{checked:false}});
  ok(!boxes()[0].props.checked && boxes()[1].props.checked,"remove one service without clearing remaining selection");
  const priceEditor = await load("components/salon/booking-price.tsx", { ...currencyImports, "@/app/actions/salon": {} });
  const consoleUi = await load("components/salon/booking-console.tsx", { "./booking-price": priceEditor, "@/components/ui/design-system": { DashboardPageShell: ({ title, children }) => React.createElement("section", null, React.createElement("h1", null, title), children) }, "@/app/actions/salon": {}, "@/lib/salon/types": types });
  const baseBooking = { ...portal.booking, phone: "966500000001", proposedStart: null, calledAt: null, completedAt: null, rating: null, review: "" };
  for (const code of ["IQD", "SAR"]) {
    const booking = { ...baseBooking, currencyCode: code };
    const editorHtml = renderToStaticMarkup(React.createElement(priceEditor.BookingPrice, { booking, mode: "owner", refresh: async () => {} }));
    ok(editorHtml.includes(currency.currencyByCode(code).currencyName), `booking price editor labels ${code}`);
    const completedHtml = renderToStaticMarkup(React.createElement(priceEditor.BookingPrice, { booking: { ...booking, status: "completed" }, mode: "owner", refresh: async () => {} }));
    ok(completedHtml.includes(currency.formatAccountMoney(40, code)), `completed booking keeps amount in ${code}`);
  }
  const degreesHtml = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { ...props, menu: { ...props.menu, loyaltyEnabled: true, cafeId: degreesImports["@/lib/salon/degrees"].DEGREES_SALON_ID, products: [...props.menu.products, { id:"vip", categoryId:"hair", name:"خدمات VIP", price:0, catalogKind:"service", commerceDetails:{quoteOnly:true}, images:[] }] } }));
  ok(degreesHtml.includes("الخدمات المطلوبة") && (degreesHtml.match(/type="checkbox"/g) ?? []).length === 3, "grouped booking service choices rendered");
  ok(degreesHtml.includes('data-salon-presentation="100-degrees"') && degreesHtml.includes('/salon/100-degrees/wordmark.webp') && degreesHtml.includes('شاملة ضريبة القيمة المضافة'), '100 Degrees scoped branding and tax-inclusive service list');
  ok(/<section class="degreesCover"[^>]*>[\s\S]*?<img[^>]+editorial-portrait-v1[\s\S]*?<header class="degreesHeader">/.test(degreesHtml) && degreesHtml.indexOf('<section id="loyalty"') > 0 && degreesHtml.indexOf('<section id="loyalty"') < degreesHtml.indexOf('id="services"'), "unified portrait hero followed by loyalty before services");
  ok(degreesHtml.includes('احجز خدمات VIP — يُحدّد مع الصالون') && !degreesHtml.includes('احجز خدمات VIP — ٠ ر س'), 'unpriced booking is shown as a quote');
  const fineCutHtml = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { menu: { cafeId: "b21a113d-918c-4934-ad47-7c60fa0f4aa9", name: "Fine Cut", slug: "fine-cut", products: [], contacts: {}, loyaltyEnabled: false }, announcements: [], colors: { background: "#10120f", foreground: "#f5f1e7", accent: "#d4b780" } }));
  ok(fineCutHtml.includes("fineCut") && fineCutHtml.includes("/salon/fine-cut/portrait-gold.webp") && fineCutHtml.includes("حضور يُتقن"), "commissioned Fine Cut identity renders only for its immutable tenant");
  ok(html.includes('data-salon-presentation="editorial"') && html.includes("/salon/editorial-portrait-v1.webp") && !html.includes("/salon/fine-cut/portrait-gold.webp"), "new and generic salons use the approved composition with independent shared portrait");
  const careMenu = { cafeId: "294d1c16-83d9-436f-bfc7-982e4a98f754", name: "صالون عناية", slug: "brand-04cb352c9f44", logoUrl: "/own-care-logo.webp", products: [], contacts: {}, loyaltyEnabled: true };
  const careHtml = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { menu: careMenu, announcements: [], colors: { background: "#FFF8EA", foreground: "#29221C", accent: "#A52E2E" } }));
  const careIdentity = careHtml.match(/<div class="salonIdentity">([\s\S]*?)<\/div>/)?.[1] || "";
  ok(careIdentity.includes(careMenu.logoUrl) && careIdentity.includes(careMenu.name), "Care hero prominently carries the current owner's own logo and Arabic name");
  ok(!careHtml.includes("FINE CUT") && !careHtml.includes("/salon/fine-cut/") && !careHtml.includes("/salon/barber-55/") && !careHtml.includes("barndaksa-logo"), "shared salon style never leaks another brand's name, portrait or platform logo");
  ok(careHtml.includes('/loyalty/'+careMenu.slug) && careHtml.includes('aria-labelledby="booking-heading"') && careHtml.includes("نبدأ بموعد يناسبك"), "Care empty catalog retains booking and its own enabled loyalty enrollment");
  const careEntry = careHtml.slice(careHtml.indexOf('<section id="loyalty"'), careHtml.indexOf('<section class="bookingTeaser"'));
  ok(careEntry.includes('data-loyalty-layout="compact"') && careEntry.includes(`/loyalty/${careMenu.slug}?source=salon`) && careEntry.includes(careMenu.logoUrl), "salon compact invitation carries its own logo and attributed loyalty destination");
  ok(careEntry.includes('--loyalty-entry-card-background:var(--card-background,#4a281d)') && !careEntry.includes('class="stamps"'), "salon invitation uses owner card colors without fabricated five-stamp progress");
  const noLogoHtml = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { menu: { ...careMenu, cafeId: "future-salon", name: "صالون جديد باسم عربي طويل", logoUrl: null, loyaltyEnabled: false }, announcements: [], colors: {} }));
  ok(noLogoHtml.includes('class="salonIdentity"') && noLogoHtml.includes("صالون جديد باسم عربي طويل") && !noLogoHtml.includes('id="loyalty"') && !noLogoHtml.includes("own-care-logo"), "future salon without logo gets its own full name and no invented loyalty offer");
  const barberHtml = renderToStaticMarkup(React.createElement(publicUi.PublicSalon, { menu: { ...careMenu, cafeId: "ac27c25a-79f3-40f7-ade2-70df8f715551", name: "Barber 55", slug: "barber-55" }, announcements: [], colors: {} }));
  ok(barberHtml.includes('data-salon-presentation="barber55"') && barberHtml.includes("/salon/barber-55/portrait-midnight.webp") && !barberHtml.includes('class="salonIdentity"') && !barberHtml.includes("editorial-portrait-v1"), "Barber55 commissioned identity and portrait remain independent");
  ok(barberHtml.includes('data-loyalty-layout="compact"') && barberHtml.includes('/loyalty/barber-55?source=salon') && !fineCutHtml.includes('data-loyalty-entry'), "Barber55 shares the compact entry while disabled Fine Cut loyalty stays hidden");
  const ownerHtml = renderToStaticMarkup(React.createElement(consoleUi.BookingConsole, { initial: { bookings: [{ ...baseBooking, status: "pending" }], total: 1, page: 0 } }));
  ok(ownerHtml.includes("تأكيد الموعد") && ownerHtml.includes("إرسال الموعد للعميل") && ownerHtml.includes("الحجوزات المرفوضة"), "owner supports confirmation, alternative proposal and rejected archive");
  const confirmedOwner = renderToStaticMarkup(React.createElement(consoleUi.BookingConsole, { initial: { bookings: [{ ...baseBooking, status: "confirmed" }], total: 1, page: 0 } }));
  ok(confirmedOwner.includes("تقديم أو تغيير الموعد") && !confirmedOwner.includes("رفض الحجز"), "owner can move confirmed appointment");
  const cashierUi = await load("components/salon/salon-cashier.tsx", { "./booking-price": priceEditor, "@/app/actions/salon": {}, "@/app/actions/cashier": { logoutCashierAction: async () => {} }, "@/lib/salon/types": types, "@/components/rast-loyalty/loyalty-theme": loyaltyTheme });
  const pagerHtml = renderToStaticMarkup(React.createElement(cashierUi.SalonCashier, { identity: { name: "صالون الاختبار", slug: "salon-test" }, initial: { bookings: [baseBooking, { ...baseBooking, id: cafeId, status: "in_service" }], total: 2, page: 0 } }));
  ok(pagerHtml.includes("استدعاء العميل") && pagerHtml.includes("إنهاء الخدمة") && !pagerHtml.includes("تقييمات العملاء") && !pagerHtml.includes("الخدمات المكتملة") && !pagerHtml.includes("تأكيد الموعد") && !pagerHtml.includes("رقم الفاتورة"), "cashier has call/completion only and no reviews or archive");
  ok(pagerHtml.includes("تغيير الموعد") && pagerHtml.includes('aria-labelledby="reschedule-title"'), "cashier exposes accessible date proposal dialog");
  const requestedHtml = renderToStaticMarkup(React.createElement(cashierUi.SalonCashier, { showRequests:true, identity:{name:"100 درجة",slug:"degrees"}, initial:{bookings:[{...baseBooking,status:"pending",scheduledStart:null}],total:1,page:0} }));
  ok(requestedHtml.includes("تأكيد الحجز") && requestedHtml.includes("حفظ السعر") && requestedHtml.includes("اقتراح موعد بديل") && requestedHtml.includes(types.salonTime(baseBooking.requestedStart)) && !requestedHtml.includes("استدعاء العميل"), "cashier sees requested time before confirmation without recall controls");
  const awaitingHtml = renderToStaticMarkup(React.createElement(cashierUi.SalonCashier, { identity: { name: "صالون الاختبار", slug: "salon-test" }, initial: { bookings: [{ ...baseBooking, status: "proposed", proposedStart: "2030-05-11T11:30:00Z" }], total: 1, page: 0 } }));
  ok(awaitingHtml.includes("بانتظار موافقة العميل") && !awaitingHtml.includes("استدعاء العميل") && !awaitingHtml.includes("إنهاء الخدمة"), "pending confirmed-time proposal cannot be called or completed");
  await reject(() => data.getSalonBookings({ status: "reviews" }, "staff", true), /الكاشير/);
  await reject(() => data.getSalonBookings({ status: "completed" }, "staff", true), /الكاشير/);
  const portalUi = await load("components/salon/booking-portal.tsx", { ...currencyImports, "./salon-theme": salonTheme, "next/navigation": { useRouter: () => ({ refresh() {} }) }, "@/app/actions/salon": {}, "@/lib/salon/types": types });
  for (const code of ["IQD", "SAR"]) {
    const priceHtml = renderToStaticMarkup(React.createElement(portalUi.BookingPortal, { token, booking: { ...baseBooking, currencyCode: code }, brandName: "صالون الاختبار", slug: "salon-test", loyaltyEnabled: false }));
    ok(priceHtml.includes(currency.formatAccountMoney(40, code)) && !priceHtml.includes("966500000001"), `customer portal displays ${code} without exposing phone`);
  }
  const proposedHtml = renderToStaticMarkup(React.createElement(portalUi.BookingPortal, { token, booking: { ...baseBooking, status: "proposed", proposedStart: "2030-05-11T11:30:00Z" }, brandName: "صالون الاختبار", slug: "salon-test", loyaltyEnabled: true }));
  ok(proposedHtml.includes("أوافق على الموعد") && proposedHtml.includes("أرفض الموعد") && !proposedHtml.includes("966500000001"), "proposal needs explicit customer choice and hides phone");
  const doneHtml = renderToStaticMarkup(React.createElement(portalUi.BookingPortal, { token, booking: { ...baseBooking, status: "completed", rating: 5, review: "تقييم محفوظ" }, brandName: "صالون الاختبار", slug: "salon-test", loyaltyEnabled: true }));
  ok(doneHtml.includes("تقييم محفوظ") && !doneHtml.includes("إرسال التقييم"), "submitted review is immutable in customer UI");
  console.log(`PASS ${checks} salon server, worker, capability, Saudi time, grooming icons and public rendering checks`);
} finally {
  globalThis.fetch = originalFetch;
  ["VERCEL","VERCEL_ENV"].forEach((key,i) => { if (originalEnvironment[i] === undefined) delete process.env[key]; else process.env[key] = originalEnvironment[i]; });
}
