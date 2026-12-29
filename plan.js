(() => {
  const PRICE_INR = 99;
  const plan = Object.freeze({
    PRICE_INR, PASS_DAYS: 30, FREE_SCANS: 1,
    PLAN_LABEL: `Rs ${PRICE_INR}/month`,
    RENEWAL: `Your month is over. Renew for Rs ${PRICE_INR} to keep scanning.`
  });
  if (typeof module !== 'undefined') module.exports = plan;
  else window.cbPlan = plan;
})();
