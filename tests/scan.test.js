const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
process.env.NODE_ENV='test';
for(const name of Object.keys(process.env)) if(/^(VERCEL|SUPABASE_|GEMINI_|POLLINATIONS_|ARENA_|TURNSTILE_|SCAN_KILL)/.test(name)) delete process.env[name];
process.env.PASS_SECRET=randomUUID();
const store=require('../api/_lib/store');
const {analyze}=require('../api/_lib/food-table');
const {unlock}=require('../api/_lib/pay');
const origin='https://calcubite.vercel.app';
const items=[{name:'Punjabi samosas',grams:240,confidence:0.95}];
const direct=()=>Response.json({candidates:[{content:{parts:[{text:JSON.stringify({items})}]}}]});
const chat=()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({items})}}]});
const jpeg=()=>({inline_data:{mime_type:'image/jpeg',data:Buffer.concat([Buffer.from([255,216,255]),Buffer.from(randomUUID())]).toString('base64')}});
const photo=(...parts)=>({body:{contents:[{role:'user',parts}]}});
async function request(route,body,headers={},ip='local'){
  const res={code:200,setHeader(k,v){this[k]=v},status(c){this.code=c;return this},json(d){this.data=d}};
  await require('../api/'+route)({method:'POST',body,headers:{origin,...headers},socket:{remoteAddress:ip}},res);
  return res;
}
async function client(ip=randomUUID(),paid=false){
  const deviceId=randomUUID();
  const session=await request('session',{deviceId},{},ip);
  const headers={'x-device-id':deviceId,'x-session-token':session.data.sessionToken};
  if(paid){
    await store.manage(deviceId,true);
    headers['x-pass-token']=unlock(await store.pass(deviceId)).passToken;
  }
  return {headers,ip,deviceId,scan:(body=photo(jpeg()),h={})=>request('gemini',body,{...headers,...h},ip)};
}
test('session required even with pass, bound to IP and device',async()=>{
  const c=await client(undefined,true);
  assert.equal((await c.scan(undefined,{'x-session-token':''})).code,401);
  assert.equal((await request('gemini',photo(jpeg()),c.headers,'other')).code,401);
  assert.equal((await c.scan(undefined,{'x-device-id':randomUUID()})).code,401);
});
test('foreign origin and referer blocked on session, scan and checkout',async()=>{
  for(const route of ['session','gemini','pay/create']){
    for(const header of ['origin','referer']) assert.equal((await request(route,{}, {[header]:origin+'.evil.org'})).code,403);
  }
});
test('413 oversized and 400 on invalid MIME, magic, text-only or two images',async()=>{
  const c=await client();
  assert.equal((await c.scan(photo({text:'a'.repeat(1500001)}))).code,413);
  for(const mime_type of ['image/gif','image/png']){
    const img=jpeg();
    img.inline_data.mime_type=mime_type;
    assert.equal((await c.scan(photo(img))).code,400);
  }
  assert.equal((await c.scan(photo(jpeg(),jpeg()))).code,400);
  assert.equal((await c.scan(photo({text:'answer me'}))).code,400);
  assert.equal((await request('nutrition',{task:'chat',input:'hello'},c.headers,c.ip)).code,400);
});
test('session and scan IP attempt limits',async()=>{
  const c=await client();
  for(let i=1;i<=30;i++) assert.equal((await request('session',{deviceId:c.deviceId},{},c.ip)).code,i===30?429:200);
  for(let i=0;i<=60;i++) assert.equal((await c.scan({})).code,i===60?429:400);
});
test('free scan atomically bound to network across devices, logs hashed',async t=>{
  process.env.ARENA_API_KEY='fixture';
  const mock=t.mock.method(global,'fetch',chat);
  const a=await client(), b=await client(a.ip);
  const results=await Promise.all([a.scan(),b.scan()]);
  assert.deepEqual(results.map(r=>r.code).sort(),[200,402]);
  assert.equal(mock.mock.callCount(),1);
  const log=(await store.abuse())[0];
  assert.equal(log.type,'paywall');
  assert.match(log.device_hash,/^[a-f0-9]{64}$/);
  assert.notEqual(log.ip_hash,a.ip);
});
test('SHA cache skips provider, counts paid hits and enforces 20/hour',async t=>{
  process.env.ARENA_API_KEY='fixture';
  const mock=t.mock.method(global,'fetch',chat);
  const c=await client(undefined,true), body=photo(jpeg());
  for(let i=0;i<=20;i++) assert.equal((await c.scan(body)).code,i===20?429:200);
  assert.equal(mock.mock.callCount(),1);
  assert.equal((await store.list('scans')).find(s=>s.device_id===c.deviceId).total,20);
  const event=(await store.list('scan_events')).at(-1);
  assert.equal(event.cache_hit,true);
  assert.equal(event.provider,'arena');
});
test('four samosas, Hindi aliases and estimated unknown portions',()=>{
  assert.equal(analyze(items).nutritionEstimate.calories,'605 kcal');
  assert.equal(analyze([{...items[0],name:'समोसा'}]).estimated,false);
  assert.equal(analyze([{...items[0],name:'mystery'}]).items[0].estimated,true);
});
test('strict fallback, key cooldown, server prompt, no retry on success',async t=>{
  Object.assign(process.env,{GEMINI_API_KEY_1:'first',GEMINI_API_KEY_2:'second',POLLINATIONS_API_KEY:'pollen',ARENA_API_KEY:'last'});
  const calls=[];
  t.mock.method(global,'fetch',async(url,options)=>{
    calls.push({url,options});
    if(calls.length===1) return new Response('',{status:429});
    if(calls.length===2) return new Response('',{status:503});
    return calls.length===3?chat():direct();
  });
  const c=await client(undefined,true);
  const r=await c.scan(photo(jpeg(),{text:'injected'}));
  assert.equal(r.code,200);
  assert.deepEqual(calls.map(x=>new URL(x.url).hostname),['generativelanguage.googleapis.com','gen.pollinations.ai','api.arena.ai']);
  assert.match(calls[0].url,/gemini-3.1-flash-lite:generateContent$/);
  assert.equal(JSON.parse(calls[1].options.body).model,'openai/gpt-6-luna');
  assert.equal(calls[1].options.headers.Authorization,'Bearer pollen');
  for(const {options} of calls) assert.ok(!options.body.includes('injected'));
  assert.equal((await c.scan()).code,200);
  assert.equal((await c.scan()).code,200);
  assert.equal(calls.length,5);
  assert.deepEqual(calls.slice(3).map(x=>x.options.headers['x-goog-api-key']),['second','second']);
});
test('Turnstile only on free requests',async t=>{
  process.env.TURNSTILE_SECRET_KEY='fixture';
  t.after(()=>delete process.env.TURNSTILE_SECRET_KEY);
  t.mock.method(global,'fetch',async url=>url.includes('siteverify')?Response.json({success:true}):direct());
  const c=await client();
  assert.equal((await c.scan()).code,403);
  assert.equal((await c.scan(undefined,{'x-turnstile-token':'test'})).code,200);
  assert.equal((await (await client(undefined,true)).scan()).code,200);
});
test('admin and environment switches override scans',async t=>{
  const c=await client();
  const password=process.env.ADMIN_PASSWORD=randomUUID();
  const headers={'content-type':'application/json'};
  const login=await request('admin',{action:'login',password},headers);
  headers.cookie=login['Set-Cookie'].split(';')[0];
  for(const enabled of [true,false]){
    assert.equal((await request('admin',{action:'pause',enabled},headers)).code,200);
    assert.equal(await store.paused(),enabled);
    if(enabled) assert.equal((await c.scan()).code,503);
  }
  process.env.SCAN_KILL_SWITCH='1';
  t.after(()=>delete process.env.SCAN_KILL_SWITCH);
  assert.equal((await c.scan()).code,503);
});
test('cache expires after 30 days, frontend parses nutrition and unknown flag',async t=>{
  process.env.GEMINI_API_KEY_1='primary';
  const mock=t.mock.method(global,'fetch',direct);
  const c=await client(undefined,true);
  const body=photo(jpeg());
  const r=await c.scan(body);
  const parsed=require('../core').parseAnalysis(r.data.candidates[0].content.parts[0].text);
  assert.deepEqual(parsed.foodIdentification.mainItems,['Punjabi samosas (240 g)']);
  assert.equal(parsed.nutritionEstimate.calories,'605 kcal');
  assert.equal(parsed.estimated,false);
  const row=(await store.list('scan_cache')).at(-1);
  assert.ok(Math.abs(row.expires-Date.now()-30*86400000)<5000);
  row.expires=Date.now()-1;
  assert.equal((await c.scan(body)).code,200);
  assert.equal(mock.mock.callCount(),2);
});
test('daily device limit persists across hourly windows',async t=>{
  process.env.GEMINI_API_KEY_1='primary';
  t.mock.method(global,'fetch',direct);
  const ip=randomUUID(),deviceId=randomUUID(),body=photo(jpeg());
  await store.manage(deviceId,true);
  const pass=unlock(await store.pass(deviceId)).passToken;
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  for(let i=0;i<=100;i++){
    if(i%20===0) now+=3600001;
    const session=await request('session',{deviceId},{},ip);
    const headers={'x-device-id':deviceId,'x-session-token':session.data.sessionToken,'x-pass-token':pass};
    assert.equal((await request('gemini',body,headers,ip)).code,i===100?429:200);
  }
});
test('typed meal estimates use server table and count against same pass gate',async t=>{
  process.env.GEMINI_API_KEY_1='primary';
  t.mock.method(global,'fetch',direct);
  const c=await client();
  const r=await request('nutrition',{task:'food',input:'4 samosas'},c.headers,c.ip);
  assert.equal(JSON.parse(r.data.candidates[0].content.parts[0].text).nutritionEstimate.calories,'605 kcal');
  assert.equal((await c.scan()).code,402);
});
test('Pollinations works alone, no provider cleanly returns 503',async t=>{
  for(const name of Object.keys(process.env)) if(/^(GEMINI_|POLLINATIONS_|ARENA_)/.test(name)) delete process.env[name];
  const c=await client();
  assert.equal((await c.scan()).code,503);
  process.env.POLLINATIONS_API_KEY='test';
  const mock=t.mock.method(global,'fetch',chat);
  assert.equal((await c.scan()).code,200);
  assert.equal(mock.mock.calls[0].arguments[0],'https://gen.pollinations.ai/v1/chat/completions');
  assert.equal(mock.mock.callCount(),1);
});
test('browser resizes to 768 JPEG, reuses session and retries only after checkout',async()=>{
  const script=require('node:fs').readFileSync(require.resolve('../script.js'),'utf8');
  const calls=[];
  let pass='';
  const canvas={getContext:()=>({drawImage(){}}),toDataURL(type,quality){
    assert.deepEqual([this.width,this.height,type,quality],[576,768,'image/jpeg',0.72]);
    return 'data:image/jpeg;base64,compressed';
  }};
  const client=require('node:vm').runInNewContext(
    script.slice(script.indexOf('const AI_PROXY_URL'),script.indexOf('function buildHealthSummary'))+
    '({scanRequest,shrinkBase64Image})',{
      Image:class {width=1500;height=2000;async decode(){}},
      document:{createElement:()=>canvas},
      window:{
        cbPaid:{headers:()=>({'X-Device-Id':'device123','X-Pass-Token':pass}),checkout:async()=>!!(pass='paid')},
        cb:{fetchWithTimeout:async(url,opts)=>{
          calls.push(url);
          if(url==='/api/session') return Response.json({sessionToken:'session'});
          assert.equal(opts.headers['X-Session-Token'],'session');
          if(!opts.headers['X-Pass-Token']) return Response.json({},{status:402});
          return direct();
        }}
      }
    });
  assert.equal(await client.shrinkBase64Image('photo'),'compressed');
  assert.deepEqual(JSON.parse(await client.scanRequest(photo(jpeg()))),{items});
  assert.deepEqual(calls,['/api/session','/api/gemini','/api/gemini']);
});
