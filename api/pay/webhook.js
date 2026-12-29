const {endpoint}=require('../_lib/config');
const {equal,mac}=require('../_lib/token');
const store=require('../_lib/store');
const pay=require('../_lib/pay');
module.exports=endpoint('POST',async(req,res)=>{
  const g=req.query.gateway;
  if(!['zapupi','razorpay'].includes(g)) return res.status(400).json({});
  const chunks=[];
  for await(const chunk of req) chunks.push(Buffer.from(chunk));
  const raw=Buffer.concat(chunks);
  if(g==='razorpay') {
    const key=process.env.RAZORPAY_WEBHOOK_SECRET;
    if(!key) return res.status(503).json({setupPending:true});
    if(!equal(mac(raw,key),req.headers['x-razorpay-signature'])) return res.status(401).json({});
  }
  let data;
  try { data=JSON.parse(raw); }
  catch { data=Object.fromEntries(new URLSearchParams(raw.toString())); }
  const link=data?.payload?.payment_link?.entity;
  const id=g==='razorpay'?link?.notes?.orderId || link?.reference_id:data?.order_id || data?.data?.order_id;
  if(typeof id==='string' && /^CB[a-f0-9]{28}$/.test(id)) {
    const r=await store.order(id);
    if(r && r.status!=='paid') {
      if(g==='zapupi') await pay.check(r,g);
      else if(r.razorpay?.id) {
        const amount=pay.paidAmount(r,g,link);
        if(amount) await store.settle(r,g,amount);
      } else return res.status(503).json({});
    }
  }
  res.json({status:'ok'});
});
module.exports.config={api:{bodyParser:false}};
