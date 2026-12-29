const {randomUUID}=require('node:crypto');
const {post,context}=require('./_lib/gate');
const store=require('./_lib/store');
const token=require('./_lib/token');
const {account,session,credentials,hash,recover,revoke}=require('./_lib/account');

module.exports=post(async(req,res)=>{
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return res.status(415).json({});
  const {action,email:input,password,code}=req.body||{};
  const ok=()=>res.json({ok:true});
  if(action==='logout'){await revoke(req);session(res,null);return ok();}
  if(action==='session'){
    const u=await account(req);
    const pass=u&&await store.pass(u.id);
    return res.json({email:u?.email||null,expires_at:pass?.expires_at||null});
  }
  const email=typeof input==='string'?input.trim().toLowerCase():'';
  const invalid=()=>res.status(400).json({error:'Check your details or request a fresh link.'});
  if(!['login','signup','forgot','reset'].includes(action)) return invalid();
  const {ipHash}=context(req,res);
  const limited=()=>res.status(429).json({error:'Too many attempts. Try again later.'});
  if(!await store.limit('auth:'+ipHash,120,900000)) return limited();
  if(action!=='reset'){
    const [local,domain]=email.split('@');
    if(email.length>254||local.length>64||!/^[_a-z0-9%+-]+(?:\.[_a-z0-9%+-]+)*@[^@]+$/.test(email)
      ||!domain.includes('.')||domain.split('.').some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return invalid();
    if(!await store.limit(action+':'+ipHash+':'+token.mac(email),action==='forgot'?5:12,900000)) return limited();
  }
  if(action==='forgot'){const configured=await recover(email);return res.json({ok:true,setupPending:!configured});}
  if(typeof password!=='string'||password.length<8||password.length>256||/^\d+$/.test(password)||['password','password123','qwerty123','12345678','calcu123'].includes(password.toLowerCase())) return res.status(400).json({error:'Choose a stronger password: 8+ characters, not only numbers.'});
  if(action==='reset'){
    if(typeof code!=='string'||!/^[a-f0-9]{64}$/.test(code)) return invalid();
    const changed=await store.updateUser({reset_hash:token.mac('reset:'+code)},
      {...await credentials(password),reset_hash:null,reset_expires:null});
    if(!changed) return invalid();
    session(res,null);
    return ok();
  }
  if(action==='signup'){
    await store.register({id:randomUUID(),email,...await credentials(password)});
    return ok();
  }
  const u=await store.user({email});
  const digest=await hash(password,u?.salt||token.mac(email).slice(0,32));
  if(!token.equal(digest,u?.password_hash||'0'.repeat(128))||!u)
    return res.status(401).json({error:'Check your email and password.'});
  session(res,u);
  ok();
});
