import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const root=fileURLToPath(new URL("..",import.meta.url)), requireDependency=createRequire(import.meta.url);
function load(file,stubs={}) {
  const result={}; const output=ts.transpileModule(fs.readFileSync(path.join(root,file),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  new Function("require","exports",output)(name=>{
    if(Object.hasOwn(stubs,name))return stubs[name];
    if(name==="server-only")return {};
    if(name.startsWith("@/"))return load(`${name.slice(2)}.ts`,stubs);
    if(name.endsWith(".module.css"))return {__esModule:true,default:new Proxy({},{get:(_,key)=>key})};
    return requireDependency(name);
  },result);return result;
}
let checks=0;
async function test(run){await run();checks++;}
const phoneUtils=load("lib/auth/phone-utils.ts");
for(const input of ["0511111111", "511111111", "+966 51 111 1111", "00966 51 111 1111", "+966 (0)51 111 1111", "٠٥١١١١١١١١", "۰۵۱۱۱۱۱۱۱۱", "\u2066+٩٦٦ ٥١ ١١١ ١١١١\u2069"])
  await test(()=>assert.equal(phoneUtils.normalizeSaudiPhone(input),"966511111111"));
for(const input of ["", "+971501111111", "+447700900123", "051111", "٠٥١١١١١١١١١", "12345"])
  await test(()=>assert.equal(phoneUtils.normalizeSaudiPhone(input),null));
const { normalizeOwnerPhone, normalizeAuthPhone }=load("lib/auth/owner-phone.ts");
for (const phone of ["+970 59 123 4567", "00970591234567", "٠٥٩١٢٣٤٥٦٧", "۰۵۹۱۲۳۴۵۶۷"]) await test(()=>assert.equal(normalizeOwnerPhone(phone,"970"),"970591234567"));
await test(()=>assert.equal(normalizeOwnerPhone("0591234567"),"966591234567"));
for (const phone of ["+970551234567","+97059123","+972591234567"]) await test(()=>assert.equal(normalizeOwnerPhone(phone),null));
const valid={category:"car_washes",brandNameAr:"علامة الاختبار",brandNameEn:"Test Brand",ownerName:"Test Owner",email:"owner@example.invalid",phone:"0511111111",mapsUrl:"https://google.com/maps?q=24,46",couponCode:""};
function context(options={}) {
  const events=[], jar=new Map(), deferred=[]; let capturedCode="";
  const rpc=async(name,args)=>{events.push({name,args});
    if(name==="begin_owner_onboarding")return {data:{ok:!options.limited},error:null};
    if(name==="verify_owner_onboarding")return {data:{ok:!options.badCode},error:null};
    if(name==="get_verified_owner_for_approval")return {data:options.unverified?null:{draft:options.draft??valid,phone:options.verifiedPhone??"966511111111"},error:null};
    return {data:true,error:null};
  };
  const stubs={
    "next/server":{after:callback=>deferred.push(callback)},
    "@/lib/whatsapp/signup-team-notice":{deliverSignupTeamNotice:async id=>events.push({name:"teamNotice",id})},
    "next/headers":{cookies:async()=>({get:key=>jar.has(key)?{value:jar.get(key)}:undefined,set:(key,val,config)=>{jar.set(key,val);events.push({name:"cookie",config});},delete:key=>jar.delete(key)}),headers:async()=>new Headers()},
    "@/lib/barndaksa/env":{getSupabaseServiceRoleKey:()=>"test-secret-never-production"},
    "@/lib/supabase/admin":{createAdminClient:()=>({rpc,auth:{admin:{createUser:async input=>{events.push({name:"createUser",input});return {data:{user:{id:"new-owner"}},error:options.createError?{}:null};}}}})},
    "@/lib/supabase/server":{createClient:async()=>({auth:{signInWithPassword:async input=>{events.push({name:"signIn",input});return {data:{session:options.signInError?null:{}},error:null};}}})},
    "@/lib/maps/resolve-branch-location":{resolveBranchGoogleMapsUrl:async()=>{events.push({name:"mapPreview"});if(options.mapError)throw Error("unavailable");return {latitude:24,longitude:46};}},
    "@/lib/whatsapp/green-api":{isGreenApiConfigured:()=>!options.unconfigured,sendGreenApiOtp:async input=>{capturedCode=input.code;events.push({name:"provider"});if(options.providerError)throw Error("provider-error");return {providerMessageId:"test"};}},
  };
  return {api:load("lib/auth/owner-onboarding.ts",stubs),events,jar,deferred,get code(){return capturedCode;}};
}
for (const category of [undefined, "", "not_in_catalog", "other"]) await test(async () => {
  const c = context();
  assert(!(await c.api.requestOwnerOnboarding({ ...valid, category })).ok);
  assert.equal(c.events.length, 0);
});
for (const category of ["car_washes", "other"]) await test(async () => {
  const c = context();
  assert((await c.api.requestOwnerOnboarding({ ...valid, category, customCategoryName: "  صيانة دراجات  " })).ok);
  const draft = c.events.find(e => e.name === "begin_owner_onboarding").args.p_draft;
  assert.equal(draft.category, category);
  assert.equal(draft.customCategoryName, category === "other" ? "صيانة دراجات" : undefined);
});
for (const [accountCountry, expected] of [["SA","966591234567"],["PS","970591234567"]]) await test(async () => {
  const c = context();
  assert((await c.api.requestOwnerOnboarding({...valid, accountCountry, phone:"٠٥٩١٢٣٤٥٦٧"})).ok);
  const { p_draft, p_phone } = c.events.find(event => event.name === "begin_owner_onboarding").args;
  assert.equal(p_draft.accountCountry, accountCountry);
  assert.equal(p_phone, expected);
});
const { BRAND_COUNTRIES, inferPhoneCountry: inferCountry } = load("lib/auth/brand-phone.ts");
for (const country of BRAND_COUNTRIES) await test(async () => {
  for (const input of [{ accountCountry: country.code, phone: country.placeholder }, { phone: `+${country.callingCode}${country.example}` }]) {
    const c = context();
    const result = await c.api.requestOwnerOnboarding({ ...valid, ...input });
    if (!input.accountCountry && !inferCountry(input.phone)) { assert(!result.ok); continue; }
    assert(result.ok, country.code);
    const draft = c.events.find(event => event.name === "begin_owner_onboarding").args.p_draft;
    assert.equal(draft.accountCountry, country.code);
    assert.equal(draft.phone, `${country.callingCode}${country.example}`);
    assert.equal(draft.planChoice, "loyalty");
  }
});
// Exercise the actual form callbacks: a shared calling code alone must not silently select a country.
await test(async () => {
  const shared = BRAND_COUNTRIES.find(item => !inferCountry("+" + item.callingCode + item.example));
  assert(shared);
  const state = [], requests = [];
  let cursor = 0;
  const hooks = {
    useState(initial) {
      const slot = cursor++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], next => { state[slot] = typeof next === "function" ? next(state[slot]) : next; }];
    },
    useRef(initial) { const slot = cursor++; return state[slot] ??= { current: initial }; },
  };
  const Page = load("app/register/page.tsx", {
    react: hooks, "next/link": {}, "@/components/ui/barndaksa-logo": {}, "@/components/i18n/interface-language": { InterfaceLanguageArea: ({ children }) => children, InterfaceLanguageToggle: () => null },
    "@/app/actions/auth": { requestOwnerRegistrationOtpAction: async input => {
      requests.push(input); return {ok:true, message:"sent"};
    }},
  }).default;
  function fields() {
    cursor = 0;
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (node?.props) { nodes.push(node); visit(node.props.children); }
    }
    visit(Page());
    return nodes;
  }
  const tel = () => fields().find(node => node.type === "input" && node.props.type === "tel");
  const country = () => fields().find(node => node.type === "select" && Array.isArray(node.props.children) && node.props.children.length === BRAND_COUNTRIES.length);
  const submit = () => fields().find(node => node.type === "form").props.onSubmit({preventDefault(){}});
  fields().find(node => node.type === "select" && node.props.value === "").props.onChange({ target:{value:"restaurants"} });
  const canonical = "+" + shared.callingCode + shared.example;
  tel().props.onChange({target:{value:canonical}});
  assert.equal(country().props.value, "SA");
  await submit();
  assert.equal(requests.length, 0);
  country().props.onChange({target:{value:shared.code}});
  tel().props.onChange({target:{value:canonical}});
  await submit();
  assert.equal(requests[0].accountCountry,shared.code);
  assert.equal(requests[0].phone,canonical);
});
for (const [accountCountry, phone] of [["SA","+970591234567"],["PS","+966591234567"]]) await test(async () => {
  const c = context();
  assert(!(await c.api.requestOwnerOnboarding({...valid, accountCountry, phone})).ok);
  assert.equal(c.events.length, 0);
});
for(const planChoice of ['loyalty','menu_loyalty'])for(const signInError of [false,true])await test(async()=>{
  const c=context({draft:{...valid,planChoice},signInError});
  await c.api.requestOwnerOnboarding({...valid,planChoice});
  const result=await c.api.completeOwnerOnboarding({password:'fixture-password',confirmPassword:'fixture-password'});
  assert(result.ok);
  assert.equal(c.deferred.length,1);
  await c.deferred[0]();
  assert.equal(c.events.find(e=>e.name==="teamNotice").id,c.events.find(e=>e.name==="createUser").input.app_metadata.owner_onboarding_id);
  assert.equal(c.events.filter(e=>e.name==="createUser").length,1);
  assert.equal(c.events.filter(e=>e.name==="provider").length,1, "Only the verification code is sent during signup");
  assert(!(await c.api.completeOwnerOnboarding({password:'fixture-password',confirmPassword:'fixture-password'})).ok);
  assert.equal(c.events.filter(e=>e.name==="createUser").length,1);
});
for(const options of [{createError:true},{unverified:true}])await test(async()=>{
  const c=context(options);await c.api.requestOwnerOnboarding(valid);
  assert(!(await c.api.completeOwnerOnboarding({password:'12345678',confirmPassword:'12345678'})).ok);
  assert.equal(c.deferred.length,0);
});
await test(async()=>{const phone="970561234567", c=context({verifiedPhone:phone}); assert((await c.api.requestOwnerOnboarding({...valid,phone:"+٩٧٠ ٥٦ ١٢٣ ٤٥٦٧"})).ok);assert.equal(c.events.find(e=>e.name==="begin_owner_onboarding").args.p_phone,phone);assert((await c.api.verifyOwnerOnboarding(c.code)).ok);assert((await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"})).ok);assert.equal(c.events.find(e=>e.name==="createUser").input.phone,"+"+phone);});
for(const [field,value,expected] of [["brandNameAr","Test","بالعربية"],["brandNameEn","علامة","بالإنجليزية"],["ownerName","x","المسؤول"],["email","invalid","البريد الإلكتروني"],["phone","05111","رقم جوال صحيح"]])
  await test(async()=>{const c=context();const result=await c.api.requestOwnerOnboarding({...valid,[field]:value});assert(!result.ok);assert(result.message.includes(expected));if(field!=="phone")assert(!result.message.includes("سعودي"));assert.equal(c.events.length,0);});
for(const phone of ["٠٥١١١١١١١١", "\u2066+۹۶۶ ۵۱ ۱۱۱ ۱۱۱۱\u2069", "+966 (0)51 111 1111"])
  await test(async()=>{const c=context();assert((await c.api.requestOwnerOnboarding({...valid,phone,email:"",mapsUrl:""})).ok);assert.equal(c.events.find(e=>e.name==="begin_owner_onboarding").args.p_phone,"966511111111");const arabicCode=c.code.replace(/\d/g,d=>String.fromCharCode(0x660+Number(d)));assert((await c.api.verifyOwnerOnboarding(arabicCode)).ok);assert((await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"})).ok);assert.equal(c.events.find(e=>e.name==="createUser").input.phone,"+966511111111");});
for(const code of [null,undefined,123456,{},"1".repeat(65)])await test(async()=>{const c=context();assert(!(await c.api.verifyOwnerOnboarding(code)).ok);assert.equal(c.events.length,0);});
await test(async()=>{const c=context();assert.equal((await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"})).ok,false);assert.equal(c.events.length,0);});
for(const mapsUrl of ["https://evil.invalid/maps","https://google.com.evil.invalid/maps","https://user:pass@google.com/maps","https://google.com:99/maps","http://google.com/maps"])
  await test(async()=>{const c=context();assert.equal((await c.api.requestOwnerOnboarding({...valid,mapsUrl})).ok,false);assert.equal(c.events.length,0);});
await test(async()=>{const c=context({limited:true});assert.equal((await c.api.requestOwnerOnboarding(valid)).ok,false);assert(!c.events.some(e=>e.name==="provider"));assert.equal(c.jar.size,0);});
await test(async()=>{const c=context({providerError:true});assert.equal((await c.api.requestOwnerOnboarding(valid)).ok,false);assert.equal(c.jar.size,0);assert(c.events.some(e=>e.name==="mark_owner_onboarding_sent"&&e.args.p_sent===false));});
await test(async()=>{const c=context({unconfigured:true});assert.equal((await c.api.requestOwnerOnboarding(valid)).ok,false);assert.equal(c.events.length,0);});
await test(async()=>{const c=context({mapError:true});assert.equal((await c.api.requestOwnerOnboarding(valid)).ok,true);assert(c.events.some(e=>e.name==="mark_owner_onboarding_sent"&&e.args.p_sent===true));});
await test(async()=>{const c=context();assert.equal((await c.api.requestOwnerOnboarding(valid)).ok,true);assert.match(c.code,/^\d{6}$/);const event=c.events.find(e=>e.name==="begin_owner_onboarding");assert.equal(event.args.p_phone,"966511111111");assert.equal(event.args.p_code_hash.length,64);assert(!JSON.stringify(event).includes(`"${c.code}"`));assert(!JSON.stringify(event).includes("password"));const cookie=c.events.find(e=>e.name==="cookie");assert(cookie.config.httpOnly);assert.equal(cookie.config.sameSite,"lax");});
await test(async()=>{const c=context({unverified:true});await c.api.requestOwnerOnboarding(valid);const result=await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678",verified:true});assert(!result.ok);assert(!c.events.some(e=>e.name==="createUser"));});
await test(async()=>{const c=context();await c.api.requestOwnerOnboarding(valid);assert((await c.api.verifyOwnerOnboarding(c.code)).ok);assert(!(await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"wrongpass"})).ok);assert(!c.events.some(e=>e.name==="createUser"));});
await test(async()=>{const c=context();await c.api.requestOwnerOnboarding(valid);await c.api.verifyOwnerOnboarding(c.code);const result=await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"});assert(result.ok);assert.equal(result.redirectTo,undefined);assert.match(result.message,/فريق برندة/);const creation=c.events.find(e=>e.name==="createUser").input;assert.equal(creation.phone_confirm,true);assert.equal(creation.email_confirm,false);assert.equal(creation.email,undefined);assert.equal(creation.app_metadata.owner_onboarding_proof.length,64);assert(!creation.user_metadata.primary_branch_name);assert.equal(c.jar.size,0);assert(!c.events.some(e=>e.name==="signIn"));});
await test(async()=>{const c=context({createError:true});await c.api.requestOwnerOnboarding(valid);const result=await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"});assert(!result.ok);assert(!c.events.some(e=>e.name==="signIn"));});
await test(async()=>{const c=context({signInError:true});await c.api.requestOwnerOnboarding(valid);const result=await c.api.completeOwnerOnboarding({password:"12345678",confirmPassword:"12345678"});assert(result.ok);assert.equal(result.redirectTo,undefined);});
await test(()=>{const Page=load("app/register/page.tsx",{"@/components/i18n/interface-language": { InterfaceLanguageArea: ({ children }) => children, InterfaceLanguageToggle: () => null }, "next/link":{__esModule:true,default:"a"},"@/app/actions/auth":{},"@/components/ui/barndaksa-logo":{BarndaksaLogo:()=>React.createElement("span",null,"brand")}}).default;const html=renderToStaticMarkup(React.createElement(Page));assert.equal((html.match(/<input/g)||[]).length,6);assert(!html.includes('type="password"'));assert(!html.includes("Mapbox"));assert(!html.includes('type="url"')&&!html.includes('<iframe')&&!html.includes('موقع الفرع الأساسي'));assert(!html.match(/<input[^>]*type="email"[^>]*>/)[0].includes('required'));assert(html.includes('البريد الإلكتروني (اختياري)'));assert(html.match(/<input[^>]*type="tel"[^>]*>/)[0].includes('required'));assert(html.includes("تحقق واتساب"));assert(html.includes("باقة ولاء برندة"));assert(!html.includes("الولاء والمنيو"));assert(html.includes("شهر مجاني"));assert.equal((html.match(/type="radio"/g)||[]).length,0);});
for(const email of ['', '   ', undefined, null]) await test(async()=>{
  const input={...valid,email};delete input.mapsUrl;
  const c=context({draft:input});assert((await c.api.requestOwnerOnboarding(input)).ok);
  const request=c.events.find(event=>event.name==='begin_owner_onboarding');
  assert.equal(request.args.p_draft.email,null);assert.equal(request.args.p_draft.mapsUrl,null);
  assert(!c.events.some(event=>event.name==='mapPreview'));
  assert((await c.api.verifyOwnerOnboarding(c.code)).ok);
  assert((await c.api.completeOwnerOnboarding({password:'12345678',confirmPassword:'12345678'})).ok);
  assert.equal(c.events.find(event=>event.name==='createUser').input.email,undefined);
  assert(!c.events.some(event=>event.name==='signIn'));
});
await test(async()=>{const c=context();assert((await c.api.requestOwnerOnboarding({...valid,email:' Owner@Example.invalid ',mapsUrl:''})).ok);assert.equal(c.events.find(event=>event.name==='begin_owner_onboarding').args.p_draft.email,'owner@example.invalid');assert(!c.events.some(event=>event.name==='mapPreview'));});
for(const email of ['invalid', 'owner@', 'a'.repeat(255)+'@example.invalid'])await test(async()=>{const c=context();assert(!(await c.api.requestOwnerOnboarding({...valid,email})).ok);assert.equal(c.events.length,0);});


for(const planChoice of [undefined,'loyalty','menu_loyalty'])await test(async()=>{const c=context();assert((await c.api.requestOwnerOnboarding({...valid,planChoice})).ok);assert.equal(c.events.find(e=>e.name==='begin_owner_onboarding').args.p_draft.planChoice,'loyalty');});
for(const planChoice of ['finance','pro',null])await test(async()=>{const c=context();assert(!(await c.api.requestOwnerOnboarding({...valid,planChoice})).ok);assert.equal(c.events.length,0);});

function loginContext(options={}) {
  const calls=[];const chain=data=>{const builder=new Proxy({}, {get:(_,key)=>key==="maybeSingle"?async()=>({data,error:null}):()=>builder});return builder;};
  const stubs=Object.fromEntries([...fs.readFileSync(path.join(root,"app/actions/auth.ts"),"utf8").matchAll(/from "(@\/[^\"]+)"/g)].map(match=>[match[1],{}]));
  const user={id:"owner",phone:"+966511111111",email:options.attachedEmail?"unverified@example.invalid":undefined,phone_confirmed_at:options.unconfirmed?null:"2026-10-09",app_metadata:options.noMarker?{}:{owner_onboarding_id:"verified"},user_metadata:{}};
  Object.assign(stubs,{
    "next/headers":{},"next/navigation":{},
    "@/lib/auth/owner-phone":{normalizeOwnerPhone,normalizeAuthPhone},
    "@/lib/auth/phone-otp":{normalizeSaudiPhone:raw=>raw.replace(/\D/g,"").replace(/^05/,"9665")},
    "@/lib/supabase/server":{createClient:async()=>({auth:{signInWithPassword:async input=>{calls.push(input);if(options.serviceError)return {data:{user:null,session:null},error:options.serviceError};return input.phone&&!options.badPassword?{data:{user:{...user,id:options.foreignUser?"foreign":"owner"},session:{}},error:null}:{data:{user:null,session:null},error:{code:"invalid_credentials"}};},signOut:async()=>{calls.push("signOut");}},from:table=>chain(table==="profiles"?{id:"owner",full_name:"Owner",email:valid.email,role:"cafe_owner",status:"active"}:{cafe_id:"cafe",cafes:{id:"cafe",business_category:"cafes_coffee"}})})},
    "@/lib/supabase/admin":{createAdminClient:()=>({from:()=>chain({id:"owner",phone:options.phoneMismatch?"966522222222":"966511111111"}),auth:{admin:{getUserById:async()=>({data:{user}})}}})},
    "@/lib/platform/business-categories":{getDashboardPathForCategory:()=>"/dashboard"},
    "@/lib/data/operation-events":{operationEventTypes:{brandLogin:"brand_login"},recordOperationEvent:async()=>{}},
    "@/lib/data/representatives":{loginRepresentativeWithPassword:async()=>null},
    "@/lib/data/cashier":{loginCashierWithPassword:async()=>null},
  });
  return {api:load("app/actions/auth.ts",stubs),calls};
}
await test(async()=>{const c=loginContext();const result=await c.api.loginOwnerAction(valid.email,"password");assert(result.ok);assert.equal(c.calls.length,2);assert.equal(c.calls[1].phone,"+966511111111");});
await test(async()=>{const c=loginContext();const result=await c.api.loginOwnerAction("0511111111","password");assert(result.ok);assert.equal(c.calls.length,1);assert.equal(c.calls[0].phone,"+966511111111");});
await test(async()=>{const c=loginContext();assert((await c.api.loginOwnerAction("+970591234567","password")).ok);assert.equal(c.calls[0].phone,"+970591234567");});
for(const options of [{noMarker:true},{unconfirmed:true},{phoneMismatch:true},{attachedEmail:true},{badPassword:true},{foreignUser:true}])await test(async()=>{const c=loginContext(options);const result=await c.api.loginOwnerAction(valid.email,"password");assert(!result.ok);assert.equal(result.message,"بيانات الدخول غير صحيحة");if(options.foreignUser)assert(c.calls.includes("signOut"));});

for(const serviceError of [{status:402},{status:503},{name:"AuthRetryableFetchError"},{status:429}])await test(async()=>{const c=loginContext({serviceError});const result=await c.api.loginOwnerAction(valid.email,"password");assert(!result.ok);assert.equal(result.redirectTo,null);assert.equal(c.calls.length,1,"Service failure must not retry other login identities");assert.notEqual(result.message,"invalid_credentials");assert(result.message.includes(serviceError.status===429?String.fromCodePoint(1603,1579,1610,1585,1577):String.fromCodePoint(1594,1610,1585,32,1605,1578,1575,1581,1577)));});

function changePasswordContext(options={}) {
  const calls=[];
  const user={
    id:"owner", email:options.email ? valid.email : undefined, phone:options.noPhone ? undefined : "+966511111111",
    phone_confirmed_at:options.noPhone || options.unconfirmedPhone ? null : "2026-11-24",
    email_confirmed_at:options.email && !options.unconfirmedEmail ? "2026-11-24" : null,
  };
  let password="oldPassword";
  const profile={role:options.role ?? "cafe_owner",status:options.status ?? "active"};
  const chain=new Proxy({}, {get:(_,key)=>key==="maybeSingle"?async()=>({data:profile,error:null}):()=>chain});
  const stubs=Object.fromEntries([...fs.readFileSync(path.join(root,"app/actions/auth.ts"),"utf8").matchAll(/from "(@\/[^"]+)"/g)].map(match=>[match[1],{}]));
  async function signIn(input){
    calls.push({name:"verify",input});
    const matched = input.email ? input.email===user.email && user.email_confirmed_at : input.phone===user.phone && user.phone_confirmed_at;
    const error=options.verifyError || ((!matched || input.password!==password) && {code:"invalid_credentials",status:400});
    return error ? {data:{user:null,session:null},error}
      : {data:{user:{id:options.foreignUser?"foreign":"owner"},session:options.noSession?null:{}},error:null};
  }
  Object.assign(stubs,{
    "next/headers":{},"next/navigation":{},
    "@/lib/barndaksa/env":{requireSupabaseUrl:()=>"https://example.invalid",requireSupabaseAnonKey:()=>"test"},
    "@/lib/supabase/server":{createClient:async()=>({auth:{getUser:async()=>({data:{user},error:null})},from:()=>chain})},
    "@supabase/supabase-js":{createClient:()=>({auth:{signInWithPassword:signIn,signOut:async({scope})=>{calls.push({name:"verifySignOut",scope});}}})},
    "@/lib/supabase/admin":{createAdminClient:()=>({auth:{admin:{updateUserById:async(id,input)=>{calls.push({name:"update",id});assert.equal(id,user.id);password=input.password;return {error:null};}}}})},
  });
  const api=load("app/actions/auth.ts",stubs);
  return {calls, signIn, change:(currentPassword="oldPassword",confirmPassword="newPassword")=>
    api.changeOwnerPasswordAction({currentPassword,newPassword:"newPassword",confirmPassword})};
}
for(const [options,via] of [[{email:true,noPhone:true},"email"],[{},"phone"],[{email:true},"email"],[{email:true,unconfirmedEmail:true},"phone"]]) {
  await test(async()=>{
    const c=changePasswordContext(options);
    assert((await c.change()).ok);
    const input=c.calls[0].input;
    assert.equal(input[via],via==="email"?valid.email:"+966511111111");
    assert.equal(c.calls[1].scope,"local");
    assert.equal(c.calls[2].name,"update");
    assert.equal((await c.signIn(input)).error.code,"invalid_credentials");
    assert.equal((await c.signIn({...input,password:"newPassword"})).data.user.id,"owner");
  });
}
for(const options of [{foreignUser:true},{noSession:true},{noPhone:true},{email:true,unconfirmedEmail:true,noPhone:true},{status:"suspended"},{role:"customer"}]) {
  await test(async()=>{const c=changePasswordContext(options);assert(!(await c.change()).ok);assert(!c.calls.some(call=>call.name==="update"));});
}
await test(async()=>{
  const c=changePasswordContext();
  assert.equal((await c.change("wrongPassword")).message,"كلمة المرور الحالية غير صحيحة");
  assert(!(await c.change("oldPassword","different")).ok);
  assert(!c.calls.some(call=>call.name==="update"));
});
for(const error of [{code:"email_not_confirmed",status:400},{status:429},{status:503}]) {
  await test(async()=>{
    const c=changePasswordContext({verifyError:error});const result=await c.change();
    assert(!result.ok);assert.notEqual(result.message,"كلمة المرور الحالية غير صحيحة");
    assert(!c.calls.some(call=>call.name==="update"));
  });
}
console.log(`PASS owner onboarding: ${checks} isolated actual server/SSR checks; no live provider messages.`);
