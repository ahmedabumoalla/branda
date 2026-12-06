import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function load(file,stubs={}){const result={};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;new Function('require','exports','setTimeout',code)(n=>n==='server-only'?{}:stubs[n]??(n.startsWith('@/')?load(n.slice(2)+'.ts',stubs):require(n)),result,fn=>{fn();return 0;});return result}
let checks=0;const cafe='4e5a661a-7029-40ec-a3bc-dc75959a05bb';
function context(options={}){const calls=[];let finishes=0;const admin={from:table=>({select:()=>({eq:()=>({maybeSingle:async()=>{calls.push({name:'brand-name',table});return options.savedNameError?{data:null,error:{message:'network'}}:{data:options.savedName===undefined?null:{name:options.savedName},error:null}}})})}),rpc:async(name,args)=>{calls.push({name,args});if(name==='admin_claim_brand_welcome_v2')return options.claimError?{error:{message:'ACTIVE_SUBSCRIPTION_REQUIRED'}}:{data:options.sent?{sent:true}:{phone:'966511111111',brandName:'Fixture',ciphertext:'test',requestId:'test',startsTrial:options.startsTrial??false,trialTerms:[{planId:"starter",planName:"Menu",days:30}]}};if(name==='admin_finish_brand_welcome'){finishes++;return{error:finishes<=(options.finishFailures??0)?{message:'network'}:null}}return{data:null,error:null}}};const api=load('lib/data/admin-brand-onboarding.ts',{
  '@/lib/data/cafes':{requirePlatformAdmin:async()=>{if(options.denied)throw Error('denied');return{id:'admin'}}},
  '@/lib/supabase/admin':{createAdminClient:()=>admin},
  '@/lib/auth/brand-welcome-secret':{openWelcomePassword:()=> 'fixture-only'},
  '@/lib/platform/brand-onboarding':{},
  '@/lib/whatsapp/green-api':{isGreenApiConfigured:()=>true,sendGreenApiOwnerWelcome:async input=>{calls.push({name:'provider',input});if(options.providerError)throw Error(options.providerError);return{providerMessageId:'test-receipt'}}},
});return{calls,send:()=>api.sendBrandOwnerWelcome(cafe)}}
for(const startsTrial of [true,false]){const c=context({startsTrial,finishFailures:2});await c.send();assert.equal(c.calls.filter(x=>x.name==='provider').length,1);assert.equal(c.calls.find(x=>x.name==='provider').input.startsTrial,startsTrial);assert.deepEqual(c.calls.find(x=>x.name==='provider').input.trialTerms,[{planId:"starter",planName:"Menu",days:30}]);assert.equal(c.calls.filter(x=>x.name==='admin_finish_brand_welcome').length,3);checks++}
for(const options of [{denied:true},{claimError:true}]){const c=context(options);await assert.rejects(c.send);assert(!c.calls.some(x=>x.name==='provider'));checks++}
{const c=context({sent:true});await c.send();assert(!c.calls.some(x=>x.name==='provider'));assert(!c.calls.some(x=>x.name==='brand-name'));checks++}
// A brand renamed after its draft was staged is greeted with the saved name; a failed read keeps the staged one
for(const [options,expected] of [[{savedName:'Renamed'},'Renamed'],[{savedName:'  '},'Fixture'],[{savedNameError:true},'Fixture'],[{},'Fixture']]){const c=context(options);await c.send();assert.equal(c.calls.find(x=>x.name==='brand-name').table,'cafes');assert.equal(c.calls.find(x=>x.name==='provider').input.brandName,expected);checks++}
for(const providerError of ['OWNER_WELCOME_REJECTED','timeout']){const c=context({providerError});await assert.rejects(c.send);assert.equal(c.calls.filter(x=>x.name==='provider').length,1);assert.equal(c.calls.find(x=>x.name==='admin_fail_brand_welcome').args.p_uncertain,providerError!=='OWNER_WELCOME_REJECTED');assert(!c.calls.some(x=>x.name==='admin_finish_brand_welcome'));checks++}

const oldEnv={...process.env},oldFetch=globalThis.fetch;
const input={phone:'966511111111',brandName:'Fixture',password:'fixture-only',startsTrial:false};
let posts=[],outcomes=[];
try {
  for(const key of Object.keys(process.env))if(key.startsWith('GREEN_API_'))delete process.env[key];
  process.env.BRANDA_ACCESS_MESSAGES_ONLY='true';
  Object.assign(process.env,{GREEN_API_API_URL:'https://api.green-api.com',GREEN_API_ID_INSTANCE:'123456',GREEN_API_API_TOKEN_INSTANCE:'fixture-token'});
  globalThis.fetch=async(url,init={})=>{
    if(init.method!=='POST'){assert(String(url).includes('/getStateInstance/'));return {ok:true,json:async()=>({stateInstance:'authorized'})};}
    posts.push({url:String(url),payload:JSON.parse(init.body)});
    assert.match(String(url), /\/(sendMessage|sendFileByUrl)\//);
    const result=outcomes.shift();if(result instanceof Error)throw result;
    return result??{ok:true,json:async()=>({idMessage:'fixture-receipt'})};
  };
  let notifications = null;
  const api=load('lib/whatsapp/green-api.ts', {
    '@/lib/whatsapp/notification-sender': {selectNotificationSender: async () => notifications},
  });
  function handoff(){
    const {url,payload}=posts.at(-1);
    assert(url.includes('/sendMessage/'));
    assert.equal(payload.chatId,'966511111111@c.us');
    assert(payload.message.includes('https://barndaksa.com/login'));
    assert.equal(payload.urlFile,undefined);
    assert.equal(payload.caption,undefined);
    assert(!payload.message.includes('.mp4'));
    return payload.message;
  }
  for(const startsTrial of [true,false]){
    await api.sendGreenApiOwnerWelcome({...input,startsTrial,trialTerms:[{planId:'starter',planName:'Menu',days:30}]});
    const caption=handoff();assert(caption.includes(input.password));assert.equal(caption.includes('شهر كامل (٣٠ يومًا)'),startsTrial);assert.equal(caption.includes('دون تغيير مدة الاشتراك'),!startsTrial);checks++;
  }
  for(const planId of ['-','pro','plan-b523d348']){await api.sendGreenApiOwnerWelcome({...input,startsTrial:true,trialTerms:[{planId,planName:planId,days:30}]});assert(handoff().includes('شهر كامل'));checks++;}
  await api.sendGreenApiOwnerWelcome({...input,startsTrial:true,trialTerms:[{planId:'finance',planName:'Finance',days:7}]});assert(handoff().includes('٧ أيام'));assert(!handoff().includes('شهر'));checks++;
  await api.sendGreenApiOwnerWelcome({...input,startsTrial:true,trialTerms:[{planId:'starter',planName:'Menu',days:30},{planId:'finance',planName:'Finance',days:7}]});assert(handoff().includes('٣٠ يومًا) من اليوم لباقات: Menu'));assert(handoff().includes('٧ أيام من اليوم لباقات: Finance'));checks++;
  for(const trialTerms of [undefined,[],[{planId:'finance',planName:'Finance',days:30}],[{planId:'pro',planName:'Loyalty',days:7}]]){const count=posts.length;await assert.rejects(()=>api.sendGreenApiOwnerWelcome({...input,startsTrial:true,trialTerms}),/OWNER_WELCOME_REJECTED/);assert.equal(posts.length,count);checks++;}
  await api.sendGreenApiOwnerWelcome({...input,brandName:'ب'.repeat(120),password:'a'.repeat(72),startsTrial:true,trialTerms:[{planId:'pro',planName:'L'.repeat(400),days:30},{planId:'finance',planName:'F'.repeat(400),days:7}]});assert(handoff().includes('٣٠ يومًا أو ٧ أيام'));checks++;
  for(const phone of ['+966511111111','966111111111','not-phone']){
    const count=posts.length;
    await assert.rejects(()=>api.sendGreenApiOwnerCompanionGuide(phone,'setup'),/INVALID_OWNER_RECIPIENT/);
    assert.equal(posts.length,count);checks++;
  }
  for(const [result,expected] of [[{ok:false,status:400},'REJECTED'],[{ok:false,status:503},'UNCERTAIN'],[{ok:true,json:async()=>({})},'UNCERTAIN'],[new Error('network'),'UNCERTAIN']]){outcomes=[result];const count=posts.length;await assert.rejects(()=>api.sendGreenApiOwnerWelcome(input),new RegExp('OWNER_WELCOME_'+expected));assert.equal(posts.length,count+1);checks++;}
  Object.assign(process.env,{GREEN_API_OTP_BACKUP_API_URL:'https://api.green-api.com',GREEN_API_OTP_BACKUP_ID_INSTANCE:'987654',GREEN_API_OTP_BACKUP_API_TOKEN_INSTANCE:'fixture-backup'});
  outcomes=[{ok:false,status:401},{ok:false,status:401},{ok:false,status:401}];const before=posts.length;await assert.rejects(()=>api.sendGreenApiOwnerWelcome(input), /OWNER_WELCOME_REJECTED/);assert.equal(posts.length,before+3);assert(posts.slice(before).every(p=>p.url.includes('/waInstance123456/')));checks++;
  outcomes=[new Error('unknown')];const single=posts.length;await assert.rejects(()=>api.sendGreenApiOwnerWelcome(input),/UNCERTAIN/);assert.equal(posts.length,single+1);checks++;
  notifications = {apiUrl:'https://api.green-api.com',idInstance:'333',apiTokenInstance:'fixture-notifications'};
  for (const status of [400,401,403,429,466]) {
    outcomes=[{ok:false,status}];
    const before=posts.length;
    await api.sendGreenApiOwnerWelcome(input);
    const attempts=posts.slice(before);
    assert.deepEqual(attempts.map(row=>/waInstance(\d+)/.exec(row.url)[1]), ['123456','333']);
    assert.deepEqual(attempts[0].payload,attempts[1].payload);
    checks++;
  }
  for (const result of [new Error('timeout'),{ok:false,status:408},{ok:false,status:499},{ok:false,status:502},{ok:true,json:async()=>({})}]) {
    outcomes=[result];const before=posts.length;
    await assert.rejects(()=>api.sendGreenApiOwnerWelcome(input),/UNCERTAIN/);
    assert.equal(posts.length,before+1);checks++;
  }
  delete process.env.GREEN_API_ID_INSTANCE;
  assert.equal(await api.ownerWelcomeCanSend(input.phone),true);
  await api.sendGreenApiOwnerWelcome(input);
  assert.match(posts.at(-1).url,/waInstance333/);checks++;
  process.env.GREEN_API_ID_INSTANCE='123456';
  // User's word of 2026-12-02: the tutorials message is stopped unless next.config.ts declares it on
  {
    const before=posts.length;
    const result=await api.sendGreenApiOwnerCompanionGuide(input.phone,'setup',true);
    assert.equal(posts.length,before,'nothing leaves while the tutorials message is stopped');
    assert.equal(result.providerMessageId,'not-sent-tutorials-stopped');checks++;
  }
  process.env.BRANDA_OWNER_GUIDES_MESSAGE='on';
  // User's word of 2026-12-01: the three tutorials are one text message with one link to the tutorials page. It leaves
  // with the first of an owner's three jobs; the cashier and customer jobs send nothing.
  {
    const before=posts.length;
    await api.sendGreenApiOwnerCompanionGuide(input.phone,'setup');
    const {url,payload}=posts.at(-1);
    assert.equal(posts.length,before+1);
    assert.ok(url.includes('waInstance123456/sendMessage/'));
    assert.equal(payload.chatId,input.phone+'@c.us');
    assert.ok(payload.message.includes('https://barndaksa.com/guides'));
    assert.equal((payload.message.match(/https?:\/\//g)||[]).length,1,'one link only');
    assert(payload.message.length<=1024);
    assert(!payload.message.includes(input.password));
    assert.equal(payload.urlFile,undefined);
    assert.equal(payload.caption,undefined);checks++;
  }
  for(const guide of ['cashier','customer']){
    const before=posts.length;
    const result=await api.sendGreenApiOwnerCompanionGuide(input.phone,guide);
    assert.equal(posts.length,before,'nothing leaves for a tutorial that is part of the link');
    assert.equal(result.providerMessageId,'included-in-guides-link');checks++;
  }
  for(const [outcome,expected] of [[{ok:false,status:401},'OWNER_GUIDE_PRIMARY_UNAVAILABLE'],[{ok:false,status:400},'OWNER_WELCOME_REJECTED'],[new Error('timeout'),'OWNER_WELCOME_UNCERTAIN']]){
    outcomes=[outcome];const before=posts.length;
    await assert.rejects(()=>api.sendGreenApiOwnerCompanionGuide(input.phone,'setup'),new RegExp(expected));
    assert.equal(posts.length,before+1);
    assert.ok(posts.at(-1).url.includes('waInstance123456/'));checks++;
  }
} finally {globalThis.fetch=oldFetch;if(oldEnv.BRANDA_ACCESS_MESSAGES_ONLY===undefined)delete process.env.BRANDA_ACCESS_MESSAGES_ONLY;else process.env.BRANDA_ACCESS_MESSAGES_ONLY=oldEnv.BRANDA_ACCESS_MESSAGES_ONLY;for(const key of Object.keys(process.env))if(key.startsWith('GREEN_API_'))delete process.env[key];for(const [key,value] of Object.entries(oldEnv))if(key.startsWith('GREEN_API_'))process.env[key]=value;}
console.log('PASS '+checks+' owner welcome authorization, video, trial, failover and no-duplicate checks; no live messages');
