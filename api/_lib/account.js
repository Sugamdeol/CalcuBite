const {randomBytes,randomUUID,scrypt}=require('node:crypto');
const derive=require('node:util').promisify(scrypt);
const store=require('./store');
const token=require('./token');
const name='cb_account';
async function account(req){
  const session=token.read(req,name);
  if(!session?.id) return;
  const u=await store.user({id:session.id,version:session.version});
  if(u) return {id:u.id,email:u.email};
}
function session(res,u){
  token.cookie(res,name,u?{id:u.id,version:u.version}:null,u?2592000:0);
}
async function hash(password,salt){
  const v2=salt.startsWith('v2:');
  return (await derive(password,v2?salt.slice(3):salt,64,{N:v2?65536:32768,maxmem:128*1024*1024})).toString('hex');
}
async function revoke(req){
  const u=await account(req);
  if(u) await store.updateUser({id:u.id},{version:randomUUID()});
}
async function credentials(password){
  const salt='v2:'+randomBytes(16).toString('hex');
  return {salt,password_hash:await hash(password,salt),version:randomUUID()};
}
async function recover(email,config=process.env){
  const {RESEND_API_KEY:key,AUTH_EMAIL_FROM:from}=config;
  if(!key||!from) return false;
  const code=randomBytes(32).toString('hex');
  if(!await store.updateUser({email},{reset_hash:token.mac('reset:'+code),reset_expires:Date.now()+1800000})) return true;
  fetch('https://api.resend.com/emails',{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({from,to:[email],subject:'Reset your CalcuBite password',
      text:'Choose a new password within 30 minutes: '+(process.env.APP_ORIGIN||'https://calcubite.vercel.app')+'/app.html#reset='+code}),
    redirect:'error',signal:AbortSignal.timeout(8000)
  }).then(r=>{if(!r.ok)console.error('reset email send failed',r.status);}).catch(()=>console.error('reset email send failed'));
  return true;
}
module.exports={account,session,credentials,hash,recover,revoke};
