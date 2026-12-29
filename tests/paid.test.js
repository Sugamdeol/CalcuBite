const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID,createHmac}=require('node:crypto');
const {Readable}=require('node:stream');
for(const name of ['VERCEL','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','ZAPUPI_KEY','RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET','ADMIN_PASSWORD']) delete process.env[name];
process.env.NODE_ENV='test';
process.env.PASS_SECRET=randomUUID();
const token=require('../api/_lib/token');
const store=require('../api/_lib/store');
const pay=require('../api/_lib/pay');
const {TTL,PRICE_INR}=require('../api/_lib/config');
const {readFileSync}=require('node:fs');
async function run(route,body,headers={},query={},method='POST'){
  const req=Object.assign(Readable.from(body instanceof Buffer?[body]:[]),{body,headers,query,method});
  const res={code:200,setHeader(k,v){this[k]=v},status(c){this.code=c;return this},json(d){this.data=d},send(s){this.data=JSON.parse(s)}};
  await require('../api/'+route)(req,res);
  return res;
}
async function member(id){
  const version=randomUUID();
  await store.register({id,email:id+'@example.org',version});
  return {cookie:'cb_account='+token.sign('cb_account',{id,version},60000)};
}
test('checkout requires login and a device header cannot restore account access',async()=>{
  const id=randomUUID(),headers=await member(id);
  const r=await run('pay/create',{deviceId:id,gateway:'zapupi'});
  assert.equal(r.code,401);
  assert.ok(r.data.loginRequired);
  await store.manage(id,true);
  const status=h=>run('pay/status',null,h,{},'GET');
  assert.deepEqual((await status({'x-device-id':id})).data,{paid:false});
  assert.ok((await status(headers)).data.account);
  await store.manage(id,false);
});
test('signatures bind purpose and payload, reject tampering and expired sessions',()=>{
  const t=token.sign('pass','device');
  assert.equal(token.verify('pass',t),'device');
  assert.equal(token.verify('pass',t+'1'),undefined);
  assert.equal(token.verify('cb_admin',t),undefined);
  assert.equal(token.verify('cb_admin',token.sign('cb_admin','session',-1)),undefined);
});
test('client price and public copy match server',()=>{
  for(const file of ['index.html','README.md','app.html','bosshere.html','PAID-SYSTEM.md','og-image.svg']) {
    const text=readFileSync(require.resolve('../'+file),'utf8');
    assert.ok(text.includes('Rs '+PRICE_INR+'/month'));
    assert.doesNotMatch(text,/one[- ]time|life[ ]?time/i);
  }
});
test('one concurrent reservation, replacement at eight minutes',async()=>{
  const d=randomUUID();
  const [a,b]=await Promise.all([store.reserve(d,0),store.reserve(d,1)]);
  assert.equal(a.order_id,b.order_id);
  assert.equal(a.expires,480000);
  assert.notEqual((await store.reserve(d,TTL)).order_id,a.order_id);
});
test('strict amount, order and URL checks',async()=>{
  const r=await store.reserve(randomUUID());
  for(const [pay_amount,expected] of [['48.99',undefined],['49',4900],['49.99',4999],['50',undefined],['49.001',undefined]]) {
    assert.equal(pay.paidAmount(r,'zapupi',{status:'Success',order_id:r.order_id,pay_amount}),expected);
  }
  assert.equal(pay.paidAmount(r,'zapupi',{status:'Success',order_id:'other',amount:49}),undefined);
  for(const url of ['http://pay.zapupi.com','https://badzapupi.com','https://pay.zapupi.com.example.com'])assert.throws(()=>pay.safe(url));
});
test('setup pending for both gateways and admin',async()=>{
  for(const gateway of ['zapupi','razorpay']){
    const r=await run('pay/create',{gateway,deviceId:randomUUID()},await member(randomUUID()));
    assert.equal(r.code,503);
    assert.deepEqual(r.data,{setupPending:true,gateway});
  }
  assert.equal((await run('admin')).code,503);
});
test('ZapUPI hint cannot grant, status heals once, revocation survives replay',async t=>{
  process.env.ZAPUPI_KEY=randomUUID();
  let paid=false,calls=0;
  t.mock.method(global,'fetch',async(url,opts)=>{
    const data=JSON.parse(opts.body);
    if(url.endsWith('create-order')){
      calls++;
      assert.equal(data.amount,'49');
      return Response.json({payment_url:'https://pay.zapupi.com/pay'});
    }
    return Response.json({order_id:data.order_id,status:paid?'Success':'Pending',amount:'49',pay_amount:'49.50'});
  });
  const deviceId=randomUUID(),body={deviceId,gateway:'zapupi',amount:1};
  const headers=await member(deviceId);
  const {order_id}= (await run('pay/create',body,headers)).data;
  assert.ok(order_id);
  await run('pay/create',body,headers);
  assert.equal(calls,1);
  await run('pay/webhook',Buffer.from(JSON.stringify({order_id,status:'Success'})),{},{gateway:'zapupi'});
  assert.ok(!await store.pass(deviceId));
  paid=true;
  const check=async id=>(await run('pay/status',null,id===deviceId?headers:{'x-device-id':id},{order_id},'GET')).data;
  assert.equal((await check(randomUUID())).passToken,undefined);
  const a=await check(deviceId);
  assert.ok(a.account&&a.paid&&!a.passToken);
  assert.deepEqual(await check(deviceId),a);
  await store.manage(deviceId,false);
  assert.ok((await check(deviceId)).revoked);
});
test('Razorpay requires exact signed bytes and full INR payment',async()=>{
  const device=randomUUID(),r=await store.reserve(device);
  await store.link(r,'razorpay',{id:'plink_test'});
  const key=process.env.RAZORPAY_WEBHOOK_SECRET=randomUUID();
  const entity={id:r.razorpay.id,reference_id:r.order_id,currency:'INR',status:'paid',amount:4900,amount_paid:4800};
  async function post(change=false){
    const bytes=JSON.stringify({payload:{payment_link:{entity}}});
    const signature=createHmac('sha256',key).update(bytes).digest('hex');
    return run('pay/webhook',Buffer.from(bytes+(change?' ':'')),{'x-razorpay-signature':signature},{gateway:'razorpay'});
  }
  await post();
  assert.ok(!await store.pass(device));
  entity.amount_paid=4900;
  assert.equal((await post(true)).code,401);
  assert.ok(!await store.pass(device));
  assert.equal((await post()).code,200);
  assert.ok(await store.pass(device));
  await store.manage(device,false);
  await post();
  assert.ok(!await store.pass(device));
});
test('Gemini shape, one taste under contention, cookie and paid device checks',async t=>{
  process.env.ARENA_API_KEY=randomUUID();
  const mock=t.mock.method(global,'fetch',async()=>Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({items:[{name:'samosa',grams:60,confidence:1}]})}}]}));
  const device=randomUUID(),h={'x-device-id':device};
  const scan=async headers=>{
    const session=await run('session',{deviceId:headers['x-device-id']});
    const data=Buffer.from([255,216,255,headers['x-pass-token']?1:0]).toString('base64');
    return run('gemini',{body:{contents:[{role:'user',parts:[{inline_data:{mime_type:'image/jpeg',data}}]}]}},
      {...headers,'x-session-token':session.data.sessionToken});
  };
  assert.equal((await scan({})).code,401);
  const both=await Promise.all([scan(h),scan(h)]);
  const ok=both.find(x=>x.code===200);
  assert.equal(JSON.parse(ok.data.candidates[0].content.parts[0].text).nutritionEstimate.calories,'151 kcal');
  assert.ok(both.find(x=>x.code===402).data.paywall);
  const changed={'x-device-id':randomUUID(),cookie:ok['Set-Cookie'].split(';')[0]};
  assert.equal((await scan(changed)).code,402);
  await store.manage(device,true);
  const pass=pay.unlock(await store.pass(device)).passToken;
  assert.equal((await scan({...changed,'x-pass-token':pass})).code,402);
  h['x-pass-token']=pass;
  assert.equal((await scan(h)).code,200);
  const row=await store.pass(device);
  const end=row.expires_at;
  row.expires_at=Date.now();
  const locked=await scan(h);
  assert.equal(locked.code,402);
  assert.equal(locked.data.error,'Your month is over. Renew for Rs 49 to keep scanning.');
  row.expires_at=end;
  await store.manage(device,false);
  assert.equal((await scan(h)).code,402);
  const id=randomUUID(),auth=await member(id);
  await store.manage(id,true);
  assert.equal((await scan({...changed,...auth})).code,200);
  await store.manage(id,false);
  assert.equal(mock.mock.callCount(),2);
});
test('Razorpay uses paise, shares the order and cancels expired checkout',async t=>{
  process.env.RAZORPAY_KEY_ID=randomUUID();
  process.env.RAZORPAY_KEY_SECRET=randomUUID();
  const deviceId=randomUUID(),r=await store.reserve(deviceId);
  let cancelled=false;
  t.mock.method(global,'fetch',async(url,options)=>{
    if(url.endsWith('/cancel')){
      cancelled=true;
      return Response.json({status:'cancelled'});
    }
    if(options.method==='GET')return Response.json({status:'created'});
    const payload=JSON.parse(options.body);
    assert.equal(payload.amount,4900);
    assert.equal(payload.notes.orderId,r.order_id);
    assert.ok(payload.expire_by>Date.now()/1000+900);
    return Response.json({id:'plink_fixture',short_url:'https://rzp.io/example'});
  });
  const created=await run('pay/create',{gateway:'razorpay',deviceId,amount:9},await member(deviceId));
  assert.equal(created.data.order_id,r.order_id);
  r.expires=1;
  await pay.check(r);
  assert.ok(cancelled);
});
test('admin requires session for grant, dashboard and revoke',async()=>{
  const password=process.env.ADMIN_PASSWORD=randomUUID(), deviceId=randomUUID();
  const headers={'content-type':'application/json'};
  await member(deviceId);
  const grant={deviceId,action:'grant'};
  assert.equal((await run('admin',grant,headers)).code,401);
  const auth=await run('admin',{action:'login',password},headers);
  headers.cookie=auth['Set-Cookie'].split(';')[0];
  assert.equal((await run('admin',grant,headers)).code,200);
  assert.ok(await store.pass(deviceId));
  const dashboard=(await run('admin',null,headers,{},'GET')).data;
  const subscriber=dashboard.passes.find(x=>x.device_id===deviceId);
  assert.equal(subscriber.email,deviceId+'@example.org');
  assert.equal(subscriber.status,'active');
  assert.equal(dashboard.mrr,dashboard.passes.filter(x=>x.active).length*49);
  await run('admin',{...grant,action:'extend'},headers);
  const row=await store.pass(deviceId);
  assert.equal(row.expires_at,subscriber.expires_at+30*86400000);
  row.expires_at=Date.now();
  const expired=(await run('admin',null,headers,{},'GET')).data;
  assert.equal(expired.mrr,dashboard.mrr-49);
  assert.equal(expired.passes.find(x=>x.device_id===deviceId).status,'expired');
  assert.equal((await run('admin',{...grant,action:'revoke'},headers)).code,200);
  assert.ok(!await store.pass(deviceId));
});
test('monthly settlement extends once per order and restarts after expiry',async t=>{
  const d=randomUUID(),month=30*86400000;
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const settle=r=>store.settle({...r},'zapupi',4900);
  const first=await store.reserve(d);
  now+=1000;
  await settle(first);
  const end=now+month;
  const signed=pay.unlock(await store.pass(d)).passToken;
  assert.equal(token.verify('pass',signed).expires_at,end);
  now+=5000;
  const second=await store.reserve(d);
  await Promise.all([settle(second),settle(second),settle(first)]);
  assert.equal((await store.pass(d)).expires_at,end+month);
  now=end+month+1000;
  assert.equal(token.verify('pass',signed),undefined);
  assert.equal(await store.pass(d),undefined);
  await settle(await store.reserve(d));
  assert.equal((await store.pass(d)).expires_at,now+month);
  await store.manage(d,false);
});
test('early renewal creates a fresh checkout and stale retries restore access',async t=>{
  process.env.ZAPUPI_KEY=randomUUID();
  const deviceId=randomUUID(),headers=await member(deviceId);
  await store.manage(deviceId,true);
  const renewFrom=(await store.pass(deviceId)).expires_at;
  const body={deviceId,gateway:'zapupi',renewFrom};
  t.mock.method(global,'fetch',async(url,opts)=>Response.json(url.endsWith('create-order')?
    {payment_url:'https://pay.zapupi.com/pay'}:
    {order_id:JSON.parse(opts.body).order_id,status:'Success',pay_amount:'49'}));
  const {order_id}=(await run('pay/create',body,headers)).data;
  assert.ok(order_id);
  const check=async()=> (await run('pay/status',null,headers,{order_id},'GET')).data;
  const end=renewFrom+30*86400000;
  assert.equal((await check()).expires_at,end);
  assert.equal((await check()).expires_at,end);
  assert.equal((await run('pay/create',body,headers)).data.expires_at,end);
  await store.manage(deviceId,false);
});
