const plan = require('../../plan');
module.exports = {
  ...plan, PRODUCT: 'CalcuBite '+plan.PLAN_LABEL,
  TTL: 8 * 60 * 1000,
  deployed: process.env.VERCEL_ENV !== 'development' && (!!process.env.VERCEL || process.env.NODE_ENV === 'production'),
  validDevice: id => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(id),
  endpoint(method, run) {
    return async (req,res) => {
      res.setHeader('Cache-Control','no-store');
      if (method && req.method !== method) return res.status(405).json({});
      try { return await run(req,res); }
      catch { return res.status(503).json({error:'Service unavailable. Please retry.'}); }
    };
  }
};
