const {post,context}=require('./_lib/gate');
const store=require('./_lib/store');
const token=require('./_lib/token');
module.exports=post(async(req,res)=>{
  const id=req.body?.deviceId;
  const {device,ipHash,binding,deny}=context(req,res,id);
  if(!await store.limit('session:'+ipHash,30)) return deny(429,'sessions','Too many sessions. Try again later.');
  if(!device) return deny(400,'device','Device required');
  res.json({sessionToken:token.sign('scan',binding,600000),
    siteKey:process.env.TURNSTILE_SECRET_KEY?process.env.TURNSTILE_SITE_KEY:undefined});
});
