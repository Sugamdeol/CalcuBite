const {randomUUID,randomBytes} = require('node:crypto');
const {PRICE_INR,PASS_DAYS,TTL,deployed} = require('./config');
const {SUPABASE_URL:url,SUPABASE_SERVICE_ROLE_KEY:key}=process.env;
const local=!url && !key && !deployed;
const db={orders:[],passes:[],scans:[]};
if(local) console.warn('Development only: in-memory payments and scans are not durable');
async function rest(path,body,method='POST',headers={}) {
  if(!url || !key) throw Error('Storage setup pending');
  const response=await fetch(url+'/rest/v1/'+path,{
    method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation',...headers},
    body:JSON.stringify(body),signal:AbortSignal.timeout(8000),redirect:'error'
  });
  if(!response.ok) throw Error('Storage unavailable');
  const data=await response.text();
  return data && JSON.parse(data);
}
async function rows(table,filter={},suffix='') {
  if(local) return db[table].filter(r=>Object.entries(filter).every(([k,v])=>r[k]===v));
  const q=new URLSearchParams();
  for(const [k,v] of Object.entries(filter)) q.set(k,'eq.'+v);
  return rest('calcubite_'+table+'?'+q+suffix,undefined,'GET');
}
const order=async order_id=>(await rows('orders',{order_id}))[0];
const pending=async device_id=>(await rows('orders',{device_id,status:'pending'}))[0];
const duration=PASS_DAYS*86400000;
const subscription=async device_id=>(await rows('passes',{device_id,active:true}))[0];
async function pass(id) {
  const p=await subscription(id);
  if(p?.expires_at>Date.now()) return p;
}
async function reserve(device_id,now=Date.now()) {
  const r={device_id,order_id:'CB'+randomBytes(14).toString('hex'),expires:now+TTL,amount:PRICE_INR,status:'pending'};
  if(local) {
    const old=db.orders.find(x=>x.device_id===device_id && x.status==='pending');
    if(old?.expires>now) return old;
    if(old) old.status='expired';
    db.orders.push(r);
    return r;
  }
  await rest('calcubite_orders?device_id=eq.'+device_id+'&status=eq.pending&expires=lte.'+now,{status:'expired'},'PATCH');
  const created=await rest("rpc/cb_reserve",{r});
  return created || (await rows('orders',{device_id,status:'pending'}))[0];
}
async function link(r,g,value,claim=false) {
  if(local) {
    if(claim && r[g]) return false;
    r[g]=value;
    return true;
  }
  const result=await rest('calcubite_orders?order_id=eq.'+r.order_id+(claim?'&'+g+'=is.null':''),{[g]:value},'PATCH');
  return !!result.length;
}
function applyPass(device_id,action) {
  const old=db.passes.find(x=>x.device_id===device_id);
  const now=Date.now();
  const active=action!=='revoke';
  const current=old?.active && old.expires_at>now;
  if(current && action==='grant') return old;
  const data={device_id,active,pass_id:active && old?.active?old.pass_id:randomUUID(),
    expires_at:active?(current?old.expires_at:now)+duration:now};
  if(old) Object.assign(old,data);
  else db.passes.push(data);
  return data;
}
async function manage(device_id,active,extend=false) {
  const action=active?(extend?'extend':'grant'):'revoke';
  if(!local) return rest('rpc/cb_manage',{d:device_id,operation:action,duration});
  return applyPass(device_id,action);
}
async function settle(r,g,a) {
  if(!local) return rest('rpc/cb_settle',{o:r.order_id,g,a,duration});
  const order=db.orders.find(x=>x.order_id===r.order_id);
  if(order.status==='paid') return;
  const p=applyPass(order.device_id,'extend');
  Object.assign(order,{status:'paid',gateway:g,paid_paise:a,pass_id:p.pass_id});
}
async function scan(d,p,n) {
  if(!local) return rest('rpc/cb_scan',{d,p:p||null,n});
  let s=db.scans.find(x=>x.device_id===d);
  if(!s) db.scans.push(s={device_id:d,used:0,total:0});
  if(!db.passes.some(x=>x.device_id===d && x.active && x.expires_at>Date.now() && x.pass_id===p)) {
    if(s.used>=n) return false;
    s.used++;
  }
  s.total++;
  return true;
}
async function list(table) {
  if(local) return db[table];
  const all=[];
  for(;;) {
    const page=await rows(table,{},'&order='+(table==='orders'?'created_at.desc,order_id':'device_id')+'&limit=500&offset='+all.length);
    if(!page.length) return all;
    all.push(...page);
  }
}
module.exports={pending,reserve,link,order,pass,subscription,settle,scan,manage,list};

Object.assign(db,{scan_cache:[],settings:[],abuse:[],scan_events:[],free_ips:[]});
const limits=new Map();
async function limit(b,cap,ms=3600000){
  if(!local) return rest('rpc/cb_limit',{b,ms,cap});
  const now=Date.now();
  let entry=limits.get(b);
  if(!entry||entry.expires<=now) limits.set(b,entry={expires:now+ms,hits:0});
  return ++entry.hits<=cap;
}
async function claim(d,p,h){
  if(!local) return rest('rpc/cb_claim',{d,p,h});
  if(p) return scan(d,p,0);
  if(db.free_ips.includes(h)||db.scans.some(s=>s.device_id===d&&s.used)) return false;
  db.free_ips.push(h);
  return scan(d,null,1);
}
async function put(table,row,key){
  if(!local) return rest('calcubite_'+table,row,'POST',{Prefer:'resolution=merge-duplicates,return=minimal'});
  const old=key && db[table].find(x=>x[key]===row[key]);
  if(old) Object.assign(old,row);
  else db[table].push({...row,created_at:new Date().toISOString()});
}
async function cached(hash){
  const entry=(await rows('scan_cache',{hash}))[0];
  if(entry?.expires>Date.now()) return entry;
}
const paused=async()=>!!(await rows('settings',{name:'paused'}))[0]?.enabled;
const abuse=async()=>local?db.abuse.slice(-100).reverse():rows('abuse',{},'&order=id.desc&limit=100');
async function release(d,h){
  if(!local) return rest('rpc/cb_release_free',{d,h});
  const i=db.free_ips.indexOf(h); if(i>=0)db.free_ips.splice(i,1);
  const s=db.scans.find(x=>x.device_id===d);
  if(s&&s.used>0){s.used--;s.total=Math.max(0,s.total-1);}
  return true;
}
Object.assign(module.exports,{limit,claim,release,cached,paused,abuse,
  pause:enabled=>put('settings',{name:'paused',enabled},'name'),
  cache:(hash,result,provider)=>put('scan_cache',{hash,result,provider,expires:Date.now()+2592000000},'hash'),
  record:(device_hash,provider,cache_hit)=>put('scan_events',{device_hash,provider,cache_hit}),
  log:(type,device_hash,ip_hash)=>put('abuse',{type,device_hash,ip_hash})
});

db.users=[];
async function register(row){
  if(local){
    if(!db.users.some(u=>u.email===row.email)) db.users.push(row);
    return;
  }
  await rest('calcubite_users?on_conflict=email',row,'POST',{Prefer:'resolution=ignore-duplicates,return=minimal'});
}
async function updateUser(filter,changes){
  if(local){
    const u=db.users.find(u=>Object.entries(filter).every(([k,v])=>u[k]===v)
      && (!filter.reset_hash || u.reset_expires>Date.now()));
    if(u) Object.assign(u,changes);
    return !!u;
  }
  const q=new URLSearchParams();
  for(const [k,v] of Object.entries(filter)) q.set(k,'eq.'+v);
  if(filter.reset_hash) q.set('reset_expires','gt.'+Date.now());
  return !!(await rest('calcubite_users?'+q,changes,'PATCH')).length;
}
async function emails(ids){
  const result=new Map();
  for(let i=0;i<ids.length;i+=50){
    const batch=ids.slice(i,i+50).filter(uuid);
    if(!batch.length) continue;
    const users=local?db.users.filter(u=>batch.includes(u.id)):
      await rest('calcubite_users?select=id,email&id=in.('+batch.join(',')+')',undefined,'GET');
    for(const u of users) result.set(u.id,u.email);
  }
  return result;
}
const uuid=id=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
Object.assign(module.exports,{register,updateUser,emails,
  user:async filter=>(await rows('users',filter))[0],
  accountId:async id=>uuid(id)&&(await emails([id])).has(id)
});
