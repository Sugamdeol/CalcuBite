(() => {
  const config = window.cbPlan;
  const storage = window.cb.storage;
  const headers = () => ({'X-Device-Id':deviceId,'X-Pass-Token':storage.get('cb_pass') || ''});
  async function status(id, isCurrent=()=>true) {
    const response = await window.cb.fetchWithTimeout('/api/pay/status'+(id?'?order_id='+encodeURIComponent(id):''),{
      headers:{'X-Device-Id':deviceId}
    });
    if(id && [400,404].includes(response.status)) return {invalid:true};
    if (!response.ok) throw Error('Could not verify payment');
    const data = await response.json();
    if (data.passToken && isCurrent()) {
      storage.set('cb_pass',data.passToken);
      const badge=document.querySelector('#pass-badge span');
      if(badge) badge.textContent='Renew · '+config.PLAN_LABEL;
    }
    return data;
  }

  const validOrder=id=>typeof id==='string' && /^CB[a-f0-9]{28}$/.test(id);
  const pendingKey = email => 'cb_pending_payment:' + email.trim().toLowerCase();
  function pending(email){
    if(!email) return null;
    try {
      const saved=JSON.parse(storage.get(pendingKey(email)));
      if(validOrder(saved?.order)) return saved;
      if(saved) storage.remove(pendingKey(email));
      return null;
    } catch { return null; }
  }
  let active;
  function checkout(returnId,renew=false) {
    if(active) return active;
    active = openSheet(returnId,renew).finally(()=>{active=null});
    return active;
  }
  async function openSheet(returnId,renew) {
    const account=window.cbAccount;
    await account.ready;
    let current;
    if(!validOrder(returnId)) returnId=null;
    returnId ||= pending(account.email())?.order;
    if(!returnId) {
      try { current=await status(); } catch {}
      if((current?.passToken||current?.account&&current.paid)&&!renew) return true;
    }
    if(!await account.require()) return false;
    const email=account.email(), saved=pending(email);
    const key=pendingKey(email);
    returnId ||= saved?.order;
    if(!returnId){
      current=await status().catch(()=>null);
      if(current?.account&&current.paid&&!renew) return true;
    }
    const renewFrom=current?.account&&current.paid?current.expires_at:undefined;
    const details=current?.expired?config.RENEWAL:renewFrom?
      'Add '+config.PASS_DAYS+' days to your current expiry on '+new Date(renewFrom).toLocaleDateString()+'.':
      '1 free scan per device and network. A shared network may have used it already.';
    const sheet=document.createElement('dialog');
    sheet.id='cb-checkout';
    sheet.setAttribute('aria-labelledby','pass-title');
    sheet.innerHTML=`
      <h2 id="pass-title">${renewFrom||current?.expired?'Renew your pass':'Monthly pass'}</h2>
      <strong>Rs ${config.PRICE_INR} for ${config.PASS_DAYS} days</strong>
      <small>About Rs ${(config.PRICE_INR/config.PASS_DAYS).toFixed(2)}/day · Renew manually</small>
      <p>Scan meals, check macros and get weekly reports. Use your pass on any device.</p>
      <p class="signed-in"></p>
      <p role="status">Preparing checkout…</p>
      <div class="links"></div>
      <button class="unpaid" hidden>I have not paid</button>
      <button class="razor">Pay with Razorpay instead</button>
      <button class="verify" hidden>I’ve paid · Check payment</button>
      <button class="retry" hidden>Try again</button>
      <strong class="timer"></strong>
      <small>${details}</small>
      <small>Charged twice? Stop paying and email support with both transaction references for a duplicate-charge review and possible refund.</small>
      <button class="close">Close</button><a href="mailto:bytebuildrz@gmail.com">Contact payment support</a>`;
    document.body.append(sheet);
    const el=s=>sheet.querySelector(s);
    el('.signed-in').textContent='Signed in as '+account.email();
    const resume=saved && saved.order===returnId ? saved : null;
    let order=returnId, expires=resume?.expires, checking=false, gateway=resume?.gateway || 'zapupi', success=false;
    let unconfirmed=Boolean(returnId && !resume);
    let persisted=Boolean(resume);
    function remember(){
      if(persisted || unconfirmed || !validOrder(order)) return;
      storage.set(key,JSON.stringify({order,gateway,expires:expires ?? null}));
      persisted=pending(email)?.order===order;
    }
    const message=el('[role=status]'), links=el('.links'), retry=el('.retry'), razor=el('.razor');
    let verifying = Boolean(returnId), preparing = false;
    const verify = el('.verify');
    const unpaid=el('.unpaid');
    function guard(showQR=false){
      verifying=true;
      remember();
      links.hidden=!showQR;
      const link=links.querySelector('a');
      if(link) link.hidden=true;
      razor.hidden=retry.hidden=true;
      unpaid.hidden=unconfirmed;
      verify.hidden=false;
      verify.textContent='Check payment';
      message.textContent='Checking payment · Please don’t pay again.';
    }
    function cancelPoll(){
      checking=false;
      unpaid.disabled=verify.disabled=razor.disabled=retry.disabled=false;
    }
    async function retire(){
      cancelPoll();
      persisted=verifying=unconfirmed=false;
      order=expires=null;
      links.replaceChildren();
      unpaid.hidden=links.hidden=verify.hidden=true;
      razor.hidden=retry.hidden=false;
      retry.textContent='Pay with ZapUPI';
      gateway='zapupi';
      el('.timer').textContent='';
      const request=checking={};
      retry.disabled=razor.disabled=true;
      message.textContent='Checking pass status…';
      const isCurrent=()=>sheet.open && checking===request && !syncPending();
      const data=await status(null,isCurrent).catch(()=>null);
      if(!isCurrent()) return;
      cancelPoll();
      if(data?.account && data.paid && data.expires_at!==renewFrom){
        success=true;
        activated(data);
        sheet.close();
        return;
      }
      message.textContent='Choose a payment method.';
    }
    function syncPending(){
      const saved=pending(email);
      if(!saved){
        if(!persisted) return false;
        retire();
        return true;
      }
      if(!verifying || saved.order!==order || unconfirmed){
        cancelPoll();
        persisted=true;
        order=saved.order;
        gateway=saved.gateway;
        expires=saved.expires;
        unconfirmed=false;
        guard();
        el('.timer').textContent='';
        tick();
      }
      return true;
    }
    function onStorage(event){
      if(!sheet.open || event.key!==key) return;
      if(event.newValue===null){
        try { if(JSON.parse(event.oldValue)?.order!==order) return; }
        catch { return; }
      }
      syncPending();
    }
    function activated(data){
      const until=data.expires_at && new Date(data.expires_at);
      window.cbToast?.('Pass active'+(until && Number.isFinite(+until)?' until '+until.toLocaleDateString():''));
    }
    function tick(){
      if(!expires) return;
      const left=Math.max(0,Math.ceil((expires-Date.now())/1000));
      el('.timer').textContent=left?(gateway==='zapupi'?'ZapUPI · ':'Checkout · ')+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+' left':'Checkout expired';
      if(!left && !verifying){
        links.replaceChildren();
        razor.hidden=true;
        retry.hidden=false;
        message.textContent='Check payment before starting again.';
      }
    }
    async function poll(){
      if(!order || checking || preparing) return;
      syncPending();
      if(!order) return;
      const request=checking={};
      function isCurrent(){
        if(!sheet.open || checking!==request) return false;
        syncPending();
        return checking===request;
      }
      unpaid.disabled=verify.disabled=razor.disabled=true;
      try{
        const data=await status(order,isCurrent);
        if(!isCurrent()) return;
        if(data.invalid){
          const prior=pending(email);
          unconfirmed=false;
          if(prior && prior.order!==order){
            persisted=true;
            order=prior.order;
            gateway=prior.gateway;
            expires=prior.expires;
            guard();
            queueMicrotask(poll);
          }else{
            persisted=false;
            if(prior) storage.remove(key);
            order=expires=null;
            verifying=false;
            unpaid.hidden=verify.hidden=links.hidden=true;
            el('.timer').textContent='';
            razor.hidden=false;
            queueMicrotask(()=>start('zapupi'));
          }
          return;
        }
        unconfirmed=false;
        // The status endpoint also reports expired orders as unpaid with a deadline.
        expires=data.expires ?? expires;
        const failed=data.failed || data.status==='failed';
        const expired=data.expired || data.status==='expired' || (data.expires && data.expires<=Date.now());
        if(data.passToken || data.paid || expired || failed){
          persisted=false;
          unpaid.hidden=true;
          if(pending(email)?.order===order) storage.remove(key);
          el('.timer').textContent='';
        }
        if(data.passToken||data.account&&data.paid){success=true;activated(data);sheet.close();return;}
        if(!data.paid && (expired || failed)){
          order=expires=null;
          message.textContent=failed?'Payment failed.':data.expired?config.RENEWAL:'Checkout expired.';
          verify.hidden=links.hidden=razor.hidden=true;
          verifying=false;
          retry.textContent=data.expired?'Renew':'Try again';
          retry.hidden=false;
          return;
        }
        if(data.paid){
          message.textContent=data.revoked?'Pass revoked.':'Payment received. Log in with the account used at checkout.';
          expires=order=null;
          links.replaceChildren();
          verify.hidden=razor.hidden=retry.hidden=true;
          return;
        }
        if(verifying){remember();unpaid.hidden=false;}
        message.textContent=verifying?'Checking payment · Please don’t pay again.':'Ready to pay · Pay only once.';
        tick();
        return true;
      }catch{
        if(!isCurrent()) return;
        guard();
        unpaid.hidden=true;
        message.textContent='Verification unavailable. Check again or contact support. Please don’t pay again.';
      }finally{if(checking===request) cancelPoll();}
    }
    async function start(g){
      if(verifying || checking || preparing || !sheet.open || syncPending()) return;
      preparing=true;
      links.hidden=verify.hidden=true;
      gateway=g;
      retry.hidden=true;
      razor.disabled=true;
      message.textContent='Preparing checkout…';
      try{
        const res=await window.cb.fetchWithTimeout('/api/pay/create',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceId,gateway:g,renewFrom})
        });
        const data=await res.json();
        if(!sheet.open || verifying || syncPending()) return;
        if(data.creating){setTimeout(()=>sheet.open && start(g),1500);return;}
        if(data.loginRequired){message.textContent='Session expired. Close checkout and log in again.';return;}
        if(data.setupPending){
          message.textContent=(g==='zapupi'?'ZapUPI':'Razorpay')+' setup pending. No payment started.';
          retry.hidden=false;
          return;
        }
        if(!res.ok)throw Error();
        if(data.account&&data.paid){success=true;activated(data);sheet.close();return;}
        order=data.order_id;
        expires=data.expires;
        links.replaceChildren();
        if(data.payment_image_url){
          const img=document.createElement('img');
          img.alt='ZapUPI payment QR';
          img.src=data.payment_image_url;
          const note=document.createElement('p');
          note.textContent='Use a second device to scan this QR in your UPI app.';
          if(data.short_url || data.payment_url){
            const qr=document.createElement('details');
            qr.innerHTML='<summary>Show ZapUPI QR</summary>';
            qr.append(img,note);
            links.append(qr);
            qr.ontoggle=()=>{
              if(qr.open && sheet.open && links.contains(qr) && !links.hidden && !syncPending()) guard(true);
            };
          }else links.append(img,note);
        }
        if(data.short_url || data.payment_url){
          const a=document.createElement('a');
          a.href=data.short_url || data.payment_url;
          if(data.short_url) a.target='_blank';
          a.rel='noopener noreferrer';
          a.textContent=data.short_url?'Open Razorpay':'Open ZapUPI';
          a.onclick=a.onauxclick=event=>{
            if(event.button>1) return;
            if(!sheet.open || verifying || preparing || !links.contains(a) || syncPending()){
              event.preventDefault();
              return;
            }
            guard();
          };
          links.prepend(a);
        }
        links.hidden=verify.hidden=false;
        if(data.payment_image_url && !data.short_url && !data.payment_url){
          guard(true);
          tick();
          return;
        }
        razor.hidden=g==='razorpay';
        message.textContent=verifying?'Checking payment · Please don’t pay again.':'Ready to pay · Pay only once.';
        tick();
      }catch{
        if(!sheet.open || verifying || syncPending()) return;
        message.textContent=(g==='zapupi'?'ZapUPI':'Razorpay')+' unavailable right now.';
        retry.hidden=false;
      }finally{preparing=false;razor.disabled=false;}
    }
    window.addEventListener('storage',onStorage);
    sheet.showModal();
    el('.close').onclick=()=>sheet.close();
    verify.onclick=()=>{guard();poll();};
    unpaid.onclick=async()=>{
      if(!await poll() || !sheet.open) return;
      if(pending(email)?.order===order) storage.remove(key);
      retire();
    };
    razor.onclick=async()=>{
      if(verifying || checking || razor.disabled) return;
      if(order && !await poll())return;
      await start('razorpay');
    };
    retry.onclick=async()=>{
      if(order && !await poll())return;
      if(verifying || syncPending()) return;
      razor.hidden=false;
      await start(gateway);
    };
    const timer=setInterval(tick,1000), checks=setInterval(()=>{if(verifying || !expires || expires+10000>Date.now()) poll()},4500);
    if(returnId){guard();poll();}
    else start(gateway);
    return new Promise(resolve=>{
      sheet.onclose=()=>{
        window.removeEventListener('storage',onStorage);
        clearInterval(timer);
        clearInterval(checks);
        sheet.remove();
        if(success) account.refresh().catch(()=>{});
        resolve(success);
      };
    });
  }
  const badge=document.querySelector('#pass-badge');
  badge.onclick=()=>checkout(null,true);
  if(storage.get('cb_pass')) badge.querySelector('span').textContent='Renew · '+config.PLAN_LABEL;
  const id=new URLSearchParams(location.search).get('order_id');
  window.cbPaid={config,headers,checkout,ready:id?checkout(id):window.cbAccount.ready.then(()=>{
    const saved=pending(window.cbAccount.email());
    if(saved) return checkout(saved.order);
  })};
  if(id) history.replaceState(null,'',location.pathname);
})();
