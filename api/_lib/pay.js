const {PRICE_INR,PRODUCT}=require('./config');
const store=require('./store');
const {sign}=require('./token');
const env=process.env;
const razor='https://api.razorpay.com/v1/payment_links';
const configured=g=>g==='zapupi'?env.ZAPUPI_KEY:env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET;
async function request(url,options) {
  const response=await fetch(url,{...options,signal:AbortSignal.timeout(9000),redirect:'error'});
  if(!response.ok) throw Error('Gateway unavailable');
  return response.json();
}
function zap(action,fields) {
  return request('https://pay.zapupi.com/api/'+action,{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({zap_key:env.ZAPUPI_KEY,...fields})});
}
function rp(path,data) {
  const auth=Buffer.from(env.RAZORPAY_KEY_ID+':'+env.RAZORPAY_KEY_SECRET).toString('base64');
  return request(razor+path,{method:data?'POST':'GET',body:JSON.stringify(data),
    headers:{Authorization:'Basic '+auth,'Content-Type':'application/json'}});
}
function safe(value,zapupi=true) {
  const u=new URL(value);
  if(u.protocol!=='https:' || u.username || u.password || u.port ||
    (zapupi?!u.hostname.endsWith('.zapupi.com'):!/(^|\.)(rzp\.io|razorpay\.com|rzp\.co)$/.test(u.hostname))) throw Error('Invalid checkout');
  return u.href;
}
async function create(r,g) {
  const {order_id,device_id,amount}=r;
  const callback=(process.env.APP_ORIGIN||'https://calcubite.vercel.app')+'/app.html?order_id='+order_id;
  if(g==='zapupi') {
    const reply=await zap('create-order',{order_id,amount:String(amount),redirect_url:callback,success_url:callback,failed_url:callback,timeout_url:callback,remark:PRODUCT});
    const x=reply.data || reply.result || reply;
    if(!x.payment_url && !x.payment_image_url) throw Error('Missing checkout');
    return {payment_url:x.payment_url && safe(x.payment_url),payment_image_url:x.payment_image_url && safe(x.payment_image_url),
      note:'Screenshot only. Select the QR screenshot from your UPI app gallery. Pay only once.'};
  }
  const x=await rp('',{amount:amount*100,currency:'INR',reference_id:order_id,description:PRODUCT,
    callback_url:callback,callback_method:'get',expire_by:Math.ceil(Date.now()/1000)+16*60,notes:{deviceId:device_id,orderId:order_id}});
  if(!/^plink_\w+$/.test(x.id)) throw Error('Missing payment link');
  return {id:x.id,short_url:safe(x.short_url,false)};
}
function paidAmount(r,g,x) {
  if(r.amount!==PRICE_INR || (x.currency && x.currency!=='INR')) return;
  const price=PRICE_INR*100;
  if(g==='razorpay') {
    if(x.id===r.razorpay.id && x.status==='paid' && x.currency==='INR' && x.amount===price && x.amount_paid===price) return price;
    return;
  }
  if(x.order_id!==r.order_id || String(x.txn_status ?? x.payment_status ?? x.status).toUpperCase()!=='SUCCESS') return;
  const paise=v=>/^\d+(\.\d{1,2})?$/.test(String(v))?Math.round(Number(v)*100):NaN;
  if(x.amount!=null && paise(x.amount)!==price) return;
  const a=paise(x.pay_amount ?? x.amount);
  if(a>=price && a<=price+99) return a;
}
async function check(r,only) {
  if(r.status==='paid') return r;
  let failed=false;
  for(const g of only?[only]:['razorpay','zapupi']) {
    if(!r[g] || !configured(g) || (g==='razorpay' && !r[g].id)) continue;
    try {
      const reply=g==='zapupi'?await zap('order-status',{order_id:r.order_id}):await rp('/'+r[g].id);
      const a=paidAmount(r,g,reply.data || reply.result || reply);
      // Razorpay can require a 15-minute minimum provider expiry.
      if(g==='razorpay' && !a && r.expires<=Date.now() && reply.status==='created') {
        await rp('/'+r[g].id+'/cancel',{});
      }
      if(a) {
        await store.settle(r,g,a);
        return store.order(r.order_id);
      }
    } catch { failed=true; }
  }
  if(failed) throw Error('Verification unavailable');
  return r;
}
function unlock(p) {
  const {device_id,pass_id,expires_at}=p;
  if(expires_at<=Date.now()) return {paid:false,expired:true,expires_at};
  return {paid:true,expires_at,passToken:sign('pass',{device_id,pass_id,expires_at},null,expires_at)};
}
module.exports={configured,create,paidAmount,check,unlock,safe};
