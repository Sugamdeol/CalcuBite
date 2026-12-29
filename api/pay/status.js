const {endpoint,validDevice}=require('../_lib/config');
const store=require('../_lib/store');
const pay=require('../_lib/pay');
module.exports=endpoint('GET',async(req,res)=>{
  const id=req.query.order_id;
  const device=req.headers["x-device-id"];
  if(id===undefined && validDevice(device)) {
    const p=await store.subscription(device);
    return res.json(p?pay.unlock(p):{paid:false});
  }
  if(typeof id!=='string'||!/^CB[a-f0-9]{28}$/.test(id)) return res.status(400).json({});
  let r=await store.order(id);
  if(!r) return res.status(404).json({});
  r=await pay.check(r);
  if(r.status!=='paid') return res.json({paid:false,expires:r.expires});
  if(req.headers['x-device-id']!==r.device_id) return res.json({paid:true});
  const p=await store.subscription(r.device_id);
  res.json(p && p.pass_id===r.pass_id?pay.unlock(p):{paid:true,revoked:true});
});
