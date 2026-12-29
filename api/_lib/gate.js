const {endpoint,deployed,validDevice}=require('./config');
const token=require('./token');
const store=require('./store');

function allowed({headers}){
  for(const value of [headers.origin,headers.referer]){
    if(value===undefined) continue;
    try {
      const url=new URL(value);
      if(url.protocol!=='https:'&&url.protocol!=='http:') return false;
      if(['https://calcubite.vercel.app','https://nutriscanai.vercel.app'].includes(url.origin)) continue;
      if(!deployed && ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && /^https?:$/.test(url.protocol)) continue;
    } catch {}
    return false;
  }
  return true;
}
function post(run){
  return endpoint(null,async(req,res)=>{
    if(!allowed(req)){
      if(process.env.PASS_SECRET||!deployed)
        return context(req,res,req.headers['x-device-id']||req.body?.deviceId).deny(403,'origin','Origin denied');
      return res.status(403).json({error:'Origin denied'});
    }
    if(req.headers.origin){
      res.setHeader('Vary','Origin');
      res.setHeader('Access-Control-Allow-Origin',new URL(req.headers.origin).origin);
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Headers','Content-Type, X-Device-Id, X-Session-Token, X-Pass-Token, X-Turnstile-Token');
    }
    if(req.method==='OPTIONS') return res.status(204).end();
    if(req.method!=='POST') return res.status(405).json({});
    return run(req,res);
  });
}
function context(req,res,id){
  const ip=deployed ? req.headers['x-real-ip'] || req.headers['x-vercel-forwarded-for'] : req.socket?.remoteAddress;
  const ipHash=token.mac('ip:'+(ip||'unknown'));
  const device=validDevice(id)?token.mac('device:'+id):null;
  async function deny(status,type,error,extra={}){
    await store.log(type,device,ipHash).catch(()=>{});
    return res.status(status).json({error,...extra});
  }
  return {ipHash,device,deny,binding:device+':'+ipHash};
}
async function challenge(value){
  if(!process.env.TURNSTILE_SECRET_KEY) return true;
  if(typeof value!=='string'||!value||value.length>2048) return false;
  const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
    method:'POST',body:new URLSearchParams({secret:process.env.TURNSTILE_SECRET_KEY,response:value}),
    signal:AbortSignal.timeout(8000),redirect:'error'
  });
  return r.ok && (await r.json()).success===true;
}
module.exports={post,context,challenge};
