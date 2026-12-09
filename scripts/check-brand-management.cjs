const fs=require('fs'),path=require('path'),assert=require('assert/strict'),ts=require('typescript'),React=require('react');
function load(file,mocks={}){const exports={};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;new Function('require','exports',code)(name=>{if(name in mocks)return mocks[name];if(name==='server-only')return {};if(name.endsWith('.css'))return new Proxy({},{get:(_,key)=>String(key)});if(name.startsWith('@/')||name.startsWith('.')){const base=name.startsWith('@/')?name.slice(2):path.join(path.dirname(file),name);return load(base+(fs.existsSync(base+'.ts')?'.ts':'.tsx'),mocks);}return require(name);},exports);return exports;}
const nodes=tree=>!tree||typeof tree!=='object'?[]:[tree,...React.Children.toArray(tree.props?.children).flatMap(nodes)];
(async()=>{
 const brands=[{id:'restaurant',slug:'restaurant',name:'Restaurant',businessCategory:'restaurants'},{id:'coffee',slug:'coffee',name:'Coffee',businessCategory:'cafes_coffee'}];
 let user={id:'owner-a',app_metadata:{brand_management:true}},cookie,reads=0,failure=false,payload={name:'Management',brands};
 const client={rpc:async()=>{reads++;return {data:payload,error:failure?{}:null};}};
 let signed=0,registered=false;const signedBatches=[];const mocks={'@/lib/auth/active-profile-role':{readActiveProfileRole:async()=>({data:{role:'cafe_owner',brand_management_accounts:registered?{user_id:user.id}:null}})},'@/lib/supabase/admin':{createAdminClient:()=>({storage:{from:()=>({createSignedUrls:async paths=>{signedBatches.push(paths.length);return {data:paths.map(path=>({path,signedUrl:'https://example.test/'+path}))}},createSignedUrl:async path=>{signed++;return {data:{signedUrl:'https://example.test/'+path}};}})}})},react:{...React,cache:fn=>fn},'next/headers':{cookies:async()=>({get:()=>cookie?{value:cookie}:undefined})},'@/lib/supabase/server':{createClient:async()=>client},'@/lib/auth/active-user':{getActiveUser:async()=>user}};
 const management=load('lib/brands/management.ts',mocks);
 brands[0].logoPath='restaurant/logo.webp';const m=await management.getBrandManagement();assert.equal(m.userId,user.id);assert.equal(m.brands.length,2);assert.equal(await management.managedBrandLogo('foreign'),undefined);assert.equal(signed,0);assert.equal(await management.managedBrandLogo('restaurant'),'https://example.test/restaurant/logo.webp');brands[0].logoPath='foreign/logo.webp';assert.equal(await management.managedBrandLogo('restaurant'),undefined);assert.equal(signed,1);brands[0].logoPath='restaurant/logo.webp';
 for(const value of [undefined,'owner-b:restaurant','owner-a:foreign']){cookie=value;assert.equal(await management.selectedManagedBrand(m),null);}
 for(const id of ['restaurant','coffee']){cookie='owner-a:'+id;assert.equal((await management.selectedManagedBrand(m)).id,id);}
 user={id:'ordinary-owner',app_metadata:{}};reads=0;assert.equal(await management.getBrandManagement(),null);assert.equal(reads,0,'Existing accounts incur no management RPC');
 user={id:'owner-a',app_metadata:{brand_management:true}};failure=true;await assert.rejects(management.getBrandManagement());failure=false;payload=null;await assert.rejects(management.getBrandManagement());payload={name:'Management',brands};
 const {POST}=load('app/brands/select/route.ts',{'@/lib/brands/management':management});
 const post=(id,origin='https://example.test')=>POST(new Request('https://example.test/brands/select',{method:'POST',headers:{origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({brandId:id})}));
 assert.equal((await post('restaurant','https://foreign.test')).status,403);
 let response=await post('foreign');assert.equal(response.status,403);assert.equal(response.headers.get('set-cookie'),null);
 response=await post('coffee');assert.equal(response.status,303);assert.equal(response.headers.get('location'),'https://example.test/dashboard/loyalty');assert(response.headers.get('set-cookie').includes('HttpOnly'));assert(response.headers.get('set-cookie').includes('SameSite=lax'));assert.equal(response.headers.get('cache-control'),'private, no-store');
 user={id:'owner-a',app_metadata:{}};registered=true;
 const many=Array.from({length:205},(_,i)=>({id:'brand-'+i,slug:'brand-'+i,name:'Brand '+i,businessCategory:'retail_stores',logoPath:'brand-'+i+'/logo.webp'}));
 payload={name:'Owner',brands:many};
 assert.equal((await management.getBrandManagement()).brands.length,205);
 assert.equal((await management.managedBrandLogos()).size,205);assert.deepEqual(signedBatches,[100,100,5]);
 response=await post('brand-204');assert.equal(response.status,303);assert.equal(response.headers.get('location'),'https://example.test/dashboard');
 cookie='owner-a:brand-204';assert.equal((await management.selectedManagedBrand(await management.getBrandManagement())).id,'brand-204');
 payload={name:'Owner',brands:many.slice(0,204)};assert.equal(await management.selectedManagedBrand(await management.getBrandManagement()),null);
 payload={name:'Management',brands};registered=false;
 user=null;assert.equal((await post('coffee')).status,401);user={id:'owner-a',app_metadata:{brand_management:true}};
 const cafeMocks={...mocks,'@/lib/brands/management':management,'@/lib/auth/active-profile-role':{readActiveProfileRole:async()=>({data:{role:'cafe_owner'}})},'@/lib/platform/maintenance':{readMaintenanceSessionCookie:async()=>null},'@/lib/supabase/admin':{createAdminClient:()=>{throw Error('No elevated reads');}},'next/navigation':{redirect:url=>{throw Error('redirect:'+url);}}};
 const cafes=load('lib/data/cafes.ts',cafeMocks);
 for(const id of ['restaurant','coffee']){cookie='owner-a:'+id;const context=await cafes.requireOwnerCafeContext();assert.equal(context.id,id);assert.equal(context.role,'owner');assert.equal(context.managementName,'Management');}
 cookie='owner-a:foreign';await assert.rejects(cafes.requireOwnerCafeContext(),/redirect:\/brands/);
 let pageManagement=m;
 const {default:Page}=load('app/brands/page.tsx',{'@/lib/brands/management':{getBrandManagement:async()=>pageManagement,managedBrandLogos:async()=>new Map()},'@/app/actions/auth':{logoutAction:async()=>{}},'@/lib/storage/resolve-storage-url':{resolvePublishedStoragePathToUrl:async()=>undefined,storageBucketForLogo:()=> 'cafe-logos'},'next/font/google':{IBM_Plex_Sans_Arabic:()=>({className:'font'})},'next/navigation':{redirect:url=>{throw Error('redirect:'+url);}}});
 let tree=nodes(await Page());assert.equal(tree.filter(n=>n.type==='form'&&n.props.action==='/brands/select').length,2);assert.deepEqual(tree.filter(n=>n.type==='input').map(n=>n.props.value),['restaurant','coffee']);assert(tree.filter(n=>n.type==='button'&&n.props['aria-label']).length===2);
 pageManagement={...m,brands:[]};tree=nodes(await Page());assert.equal(tree.filter(n=>n.type==='input').length,0);pageManagement=null;await assert.rejects(Page(),/redirect:\/login/);
 const events=new Map(),stored=new Map(),redirects=[];let cleanup;
 global.window={addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k),location:{replace:v=>redirects.push(v)}};global.document={addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k)};global.localStorage={setItem:(k,v)=>stored.set(k,v),getItem:k=>stored.get(k)};
 const {ManagedBrandBoundary}=load('components/brands/managed-brand-boundary.tsx',{react:{useEffect:fn=>{cleanup=fn();}}});ManagedBrandBoundary({userId:'owner-a',brandId:'restaurant'});stored.set('branda-managed-brand:owner-a','coffee');let prevented=false;events.get('submit')({preventDefault(){prevented=true;},stopImmediatePropagation(){}});assert(prevented);assert.deepEqual(redirects,['/brands']);cleanup();assert.equal(events.size,0);
 console.log('Brand management passed: verified ownership, ordinary-owner fast path, no fallback to another brand, selection CSRF and cookies, hard redirect, 205 directly registered brands, batched logos, revocation, isolated cards, unauthenticated/empty states and stale-tab prevention');
})().catch(e=>{console.error(e);process.exitCode=1});
