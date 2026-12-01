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
const valid = { email: "owner@example.invalid" };
await test(() => {
  const Page = load("app/register/page.tsx", {
    "@/components/i18n/interface-language": { InterfaceLanguageArea: ({children}) => children, InterfaceLanguageToggle: () => null },
    "next/link": {__esModule: true, default: "a"},
    "@/components/ui/barndaksa-logo": {BarndaksaLogo: () => null},
  }).default;
  const html = renderToStaticMarkup(React.createElement(Page));
  assert.doesNotMatch(html, /<(?:form|input|select)\b/);
  assert.match(html, /href="https:\/\/wa\.me\/966508333556"/);
  assert.match(html, /0508333556/);
  assert.match(html, /اسم العلامة وشعارها وموقعها على الخريطة/);
  assert.match(html, /href="\/login"/);
});
await test(async () => {
  const {api, calls} = loginContext();
  for (const [method, staleInput] of [
    ["requestOwnerRegistrationOtpAction", {phone: "0500000000"}],
    ["verifyOwnerRegistrationOtpAction", "123456"],
    ["registerCafeOwnerAction", {password: "test-only", confirmPassword: "test-only"}],
  ]) {
    const response = await api[method](staleInput);
    assert.equal(response.ok, false);
    assert.match(response.message, /0508333556/);
  }
  assert.equal(await api.resolveOwnerRegistrationMapAction("https://example.invalid"), null);
  assert.deepEqual(calls, []);
});

function loginContext(options={}) {
  const calls=[];const chain=data=>{const builder=new Proxy({}, {get:(_,key)=>key==="maybeSingle"?async()=>({data,error:null}):()=>builder});return builder;};
  const stubs=Object.fromEntries([...fs.readFileSync(path.join(root,"app/actions/auth.ts"),"utf8").matchAll(/from "(@\/[^\"]+)"/g)].map(match=>[match[1],{}]));
  const user={id:"owner",phone:"+966511111111",email:options.attachedEmail?"unverified@example.invalid":undefined,phone_confirmed_at:options.unconfirmed?null:"2026-10-09",app_metadata:options.noMarker?{}:{owner_onboarding_id:"verified"},user_metadata:{}};
  Object.assign(stubs,{
    "next/headers":{},"next/navigation":{},
    "@/lib/auth/owner-phone":{normalizeOwnerPhone,normalizeAuthPhone},
    "@/lib/auth/owner-onboarding":load("lib/auth/owner-onboarding.ts"),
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
