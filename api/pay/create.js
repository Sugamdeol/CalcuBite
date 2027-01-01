const {post}=require('../_lib/gate');
const {account}=require('../_lib/account');
const store=require('../_lib/store');
const pay=require('../_lib/pay');
module.exports=post(async(req,res)=>{
  if(require('../_lib/config').FREE) return res.json({free:true,paid:true});
  const user=await account(req);
  if(!user) return res.status(401).json({loginRequired:true});
  const deviceId=user.id;
  const {gateway:g}=req.body||{};
  if(!['zapupi','razorpay'].includes(g)) return res.status(400).json({});
  if(!pay.configured(g)) return res.status(503).json({setupPending:true,gateway:g});
  const prior=await store.pending(deviceId);
  if(prior && prior.expires<=Date.now()) await pay.check(prior);
  const p=await store.pass(deviceId);
  if(p && req.body.renewFrom!==p.expires_at) return res.json({paid:true,account:true,expires_at:p.expires_at});
  const r=await store.reserve(deviceId);
  let link=r[g];
  if(!link && await store.link(r,g,{creating:true},true)) {
    try {
      link=await pay.create(r,g);
      await store.link(r,g,link);
    } catch(e) {
      await store.link(r,g,null);
      throw e;
    }
  }
  if(!link || link.creating) return res.status(202).json({creating:true});
  res.json({order_id:r.order_id,expires:r.expires,amount:r.amount,gateway:g,...link});
});
