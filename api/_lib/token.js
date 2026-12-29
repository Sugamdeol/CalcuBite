const {createHmac,randomBytes,timingSafeEqual} = require('node:crypto');
const {deployed} = require('./config');
let secret = process.env.PASS_SECRET;
if (!secret && !deployed) {
  console.warn('Development only: temporary PASS_SECRET');
  secret = randomBytes(32);
}
function mac(data,key=secret) {
  return createHmac('sha256',key).update(data).digest('hex');
}
function equal(a,b) {
  return typeof a==='string' && typeof b==='string' && Buffer.byteLength(a)===Buffer.byteLength(b)
    && timingSafeEqual(Buffer.from(a),Buffer.from(b));
}
function sign(type,value,ttl,end=ttl ? Date.now()+ttl : null) {
  const body = Buffer.from(JSON.stringify([type,value,end])).toString('base64url');
  return body+'.'+mac(body);
}
function verify(type,token) {
  if (!token || typeof token !== 'string') return;
  const [body,sig,...extra] = token.split('.');
  if (extra.length || !equal(mac(body),sig)) return;
  const [kind,value,end] = JSON.parse(Buffer.from(body,'base64url'));
  if (kind===type && (!end || end>Date.now())) return value;
}
function read(req,name) {
  return verify(name,(req.headers.cookie||'').split(/; */).find(x=>x.startsWith(name+'='))?.slice(name.length+1));
}
function cookie(res,name,value,seconds) {
  res.setHeader('Set-Cookie',name+'='+sign(name,value,seconds*1000)+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(deployed?'; Secure':''));
}
module.exports={mac,equal,sign,verify,read,cookie};
