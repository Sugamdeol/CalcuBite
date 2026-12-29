const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const store=require('../api/_lib/store');
const {recover}=require('../api/_lib/account');
const password=randomUUID();
async function call(action,email,secret=password,cookie='',code,ip='auth-test'){
  const req={method:'POST',headers:{'content-type':'application/json',cookie},
    socket:{remoteAddress:ip},body:{action,email,password:secret,code}};
  const res={code:200,setHeader(k,v){this[k]=v},status(c){this.code=c;return this},json(d){this.data=d}};
  await require('../api/auth')(req,res);
  return res;
}
test('signup is generic, login persists and logout clears the cookie',async()=>{
  const email=randomUUID()+'@example.org';
  for(const bad of ['invalid','a..b@example.org','a@-example.org']) assert.equal((await call('signup',bad)).code,400);
  assert.equal((await call('signup',email,'short')).code,400);
  const first=await call('signup',email.toUpperCase());
  assert.deepEqual(first.data,{ok:true});
  assert.deepEqual((await call('signup',email,randomUUID())).data,first.data);
  const wrong=await call('login',email,randomUUID());
  assert.equal(wrong.code,401);
  assert.deepEqual(wrong.data,(await call('login','other'+email)).data);
  const cookie=(await call('login',email))['Set-Cookie'];
  assert.match(cookie,/HttpOnly; SameSite=Strict; Max-Age=2592000/);
  const state=async c=>(await call('session',null,null,c)).data;
  assert.deepEqual(await state(cookie),{email,expires_at:null});
  assert.equal((await state(cookie.replace('=','=x'))).email,null);
  const cleared=(await call('logout',null,null,cookie))['Set-Cookie'];
  assert.match(cleared,/Max-Age=0/);
  assert.equal((await state(cleared)).email,null);
  assert.equal((await state(cookie)).email,null); // logout revokes replayed cookie
});
test('recovery is generic, hashed, expires, consumes once and rotates sessions',async t=>{
  const email=randomUUID()+'@example.org';
  await call('signup',email);
  const cookie=(await call('login',email))['Set-Cookie'];
  let code;
  t.mock.method(global,'fetch',async(url,opts)=>{
    code=JSON.parse(opts.body).text.split('#reset=')[1];
    return Response.json({});
  });
  assert.deepEqual((await call('forgot',email)).data,(await call('forgot','x'+email)).data);
  const send=()=>recover(email,{RESEND_API_KEY:'mock',AUTH_EMAIL_FROM:'mock'});
  await send();
  const u=await store.user({email});
  assert.ok(code&&u.reset_hash!==code&&u.password_hash!==password);
  u.reset_expires=Date.now()-1;
  const next=randomUUID();
  const reset=()=>call('reset',null,next,'',code);
  assert.equal((await reset()).code,400);
  await send();
  assert.deepEqual((await Promise.all([reset(),reset()])).map(r=>r.code).sort(),[200,400]);
  assert.equal((await call('session',null,null,cookie)).data.email,null);
  assert.equal((await call('login',email)).code,401);
  assert.equal((await call('login',email,next)).code,200);
});
test('auth throttles by IP+email pair, rotating IPs cannot lock the victim',async()=>{
  const email=randomUUID()+'@example.org';
  await call('signup',email);
  for(let i=0;i<12;i++) await call('login',email,randomUUID(),'',null,'attacker-'+i);
  assert.equal((await call('login',email,password,'',null,'victim-home')).code,200);
  for(let i=0;i<12;i++) await call('login',email,'bad','',null,'same-ip');
  assert.equal((await call('login',email,password,'',null,'same-ip')).code,429);
});
test('one IP cannot rotate emails to bypass the attempt cap',async()=>{
  const attempt=()=>call('login',randomUUID()+'@example.org','bad','',null,'rotating');
  for(let i=0;i<120;i++) assert.equal((await attempt()).code,400);
  assert.equal((await attempt()).code,429);
});
test('weak passwords rejected and forgot reports setup pending honestly',async()=>{
  const email=randomUUID()+'@example.org';
  for(const weak of ['12345678','password']) assert.equal((await call('signup',email,weak)).code,400);
  const forgot=await call('forgot',email);
  assert.equal(forgot.data.ok,true);
  if(!process.env.RESEND_API_KEY) assert.equal(forgot.data.setupPending,true);
});
test('deployed store fails closed without Supabase',async()=>{
  const isolated={exports:{}};
  const source=require('node:fs').readFileSync(require.resolve('../api/_lib/store'),'utf8');
  require('node:vm').runInNewContext(source,{
    module:isolated,process:{env:{}},URLSearchParams,
    require:id=>id==='./config'?{deployed:true}:require(id)
  });
  await assert.rejects(isolated.exports.user({email:'demo@example.org'}),/Storage setup pending/);
  await assert.rejects(isolated.exports.register({}),/Storage setup pending/);
});
test('account copy and hidden admin route stay consistent',async()=>{
  const read=path=>require('node:fs').readFileSync(require.resolve('../'+path),'utf8');
  for(const file of ['app.html','index.html']){
    assert.doesNotMatch(read(file),/no sign.?up|no account required|month on this device/i);
    assert.match(read(file),/1 free scan, then Rs 49\/month with an account/);
  }
  const routes=JSON.parse(read('vercel.json')).rewrites;
  assert.equal(routes.find(r=>r.source==='/admin').destination,'/api/admin?missing=1');
  const res={setHeader(){},status(n){this.code=n;return this},end(){}};
  await require('../api/admin')({query:{missing:'1'}},res);
  assert.equal(res.code,404);
});
