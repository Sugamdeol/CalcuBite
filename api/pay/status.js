const {endpoint,validDevice}=require('../_lib/config');
const store=require('../_lib/store');
const pay=require('../_lib/pay');
module.exports=endpoint('GET',async(req,res)=>{
  if(require('../_lib/config').FREE) return res.json({free:true,paid:true});
  const id=req.query.order_id;
  const user=await require('../_lib/account').account(req);
  const device=user?.id||req.headers['x-device-id'];
  async function access(p){
    if(user) return {account:true,paid:p.expires_at>Date.now(),expired:p.expires_at<=Date.now(),expires_at:p.expires_at};
    if(await store.accountId(p.device_id)) return {paid:false};
    return pay.unlock(p);
  }
  if(id===undefined && validDevice(device)) {
    const p=await store.subscription(device);
    return res.json(p?await access(p):{paid:false});
  }
  if(typeof id!=='string'||!/^CB[a-f0-9]{28}$/.test(id)) return res.status(400).json({});
  let r=await store.order(id);
  if(!r) return res.status(404).json({});
  r=await pay.check(r);
  if(r.status!=='paid') return res.json({paid:false,expires:r.expires});
  if(device!==r.device_id) return res.json({paid:true});
  const p=await store.subscription(r.device_id);
  res.json(p && p.pass_id===r.pass_id?await access(p):{paid:true,revoked:true});
});
