const {endpoint,validDevice,PRICE_INR}=require('./_lib/config');
const {mac,equal,cookie,read}=require('./_lib/token');
const store=require('./_lib/store');
// Best effort per instance. Apply a durable login rate limit at the edge.
const failures=new Map();
module.exports=endpoint(null,async(req,res)=>{
  if(req.query?.missing) return res.status(404).end();
  const password=process.env.ADMIN_PASSWORD;
  if(!password || (require('./_lib/config').deployed&&!process.env.PASS_SECRET)) return res.status(503).json({setupPending:true});
  const session=mac('admin:'+password);
  if(req.method==='POST') {
    if(!req.headers['content-type']?.startsWith('application/json')) return res.status(415).json({});
    const {action,deviceId,password:input}=req.body||{};
    if(action==='login') {
      const ip=req.headers['x-real-ip'] || req.socket?.remoteAddress || 'local';
      const now=Date.now();
      for(const [key,value] of failures) if(value.until<=now) failures.delete(key);
      const bucket=failures.get(ip) || {count:0,until:now+60000};
      if(bucket.count>=8) return res.status(429).json({});
      if(typeof input!=='string'||!equal(session,mac('admin:'+input))) {
        bucket.count++;
        failures.set(ip,bucket);
        return res.status(401).json({});
      }
      failures.delete(ip);
      cookie(res,'cb_admin',session,14400);
    } else {
      if(!equal(read(req,'cb_admin'),session)) return res.status(401).json({});
      if(action==='logout') cookie(res,'cb_admin','',0);
      else if(action==='pause' && typeof req.body.enabled==='boolean') await store.pause(req.body.enabled);
      else if(validDevice(deviceId) && ['grant','extend','revoke'].includes(action)) await store.manage(deviceId,action!=='revoke',action==='extend');
      else return res.status(400).json({});
    }
    return res.json({ok:true});
  }
  if(req.method!=='GET') return res.status(405).json({});
  if(!equal(read(req,'cb_admin'),session)) return res.status(401).json({});
  const [orders,passes,scans]=await Promise.all(['orders','passes','scans'].map(store.list));
  const now=Date.now();
  const emails=await store.emails(passes.map(p=>p.device_id));
  const subscribers=passes.map(({device_id,active,expires_at})=>{
    const status=!active?'revoked':expires_at>now?'active':'expired';
    return {device_id,email:emails.get(device_id),status,active:status==='active',expires_at};
  });
  res.json({paused:await store.paused(),forced:process.env.SCAN_KILL_SWITCH==="1",abuse:await store.abuse(),orders:orders.map(({order_id,device_id,status,expires,paid_paise,gateway})=>({
    order_id,device_id,status:status==='pending' && expires<=Date.now()?'expired':status,gateway,paid_paise
  })),passes:subscribers, mrr:subscribers.filter(p=>p.active).length*PRICE_INR,
    revenue:orders.reduce((s,r)=>s+(r.paid_paise||0),0)/100,
    scans:scans.reduce((s,r)=>s+Number(r.total),0)});
});
