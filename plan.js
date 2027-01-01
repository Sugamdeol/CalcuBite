(() => {
  const PRICE_INR = 49;
  const plan = Object.freeze({
    PRICE_INR, PASS_DAYS: 30, FREE_SCANS: Infinity, FREE: true,
    PLAN_LABEL: 'Free',
    RENEWAL: 'CalcuBite is free for everyone. Keep scanning.'
  });
  if (typeof module !== 'undefined') module.exports = plan;
  else window.cbPlan = plan;
})();
