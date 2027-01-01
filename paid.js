(() => {
  const config = window.cbPlan;
  const storage = window.cb.storage;
  const headers = () => ({'X-Device-Id':deviceId,'X-Pass-Token':storage.get('cb_pass') || ''});
  async function status(id) {
    const response = await window.cb.fetchWithTimeout('/api/pay/status'+(id?'?order_id='+encodeURIComponent(id):''),{
      headers:{'X-Device-Id':deviceId}
    });
    if (!response.ok) throw Error('Could not verify payment');
    const data = await response.json();
    if (data.passToken) {
      storage.set('cb_pass',data.passToken);
      const badge=document.querySelector('#pass-badge span');
      if(badge) badge.textContent='Renew · '+config.PLAN_LABEL;
    }
    return data;
  }

  let active;
  function checkout(returnId,renew=false) {
    if(config.FREE) return Promise.resolve(true);
    if(active) return active;
    active = openSheet(returnId,renew).finally(()=>{active=null});
    return active;
  }
  async function openSheet(returnId,renew) {
    const account=window.cbAccount;
    await account.ready;
    let current;
    if(!returnId) {
      try { current=await status(); } catch {}
      if((current?.passToken||current?.account&&current.paid)&&!renew) return true;
    }
    if(!await account.require()) return false;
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
      <style>
        #cb-checkout{box-sizing:border-box;margin:auto;position:fixed;inset:0;width:min(92vw,420px);max-height:92dvh;overflow:auto;padding:clamp(20px,6vw,30px);border:2px solid var(--border-color,#171717);border-radius:2px;background:var(--bg-secondary,#fffdf6);color:var(--text-primary,#171717);text-align:left;font:16px/1.55 system-ui,sans-serif;box-shadow:6px 6px 0 var(--border-color,#171717)}
        #cb-checkout::backdrop{background:#171717aa}
        #cb-checkout h2{color:inherit;font-size:30px;line-height:1.1;margin:0 0 8px;letter-spacing:-.04em}
        #cb-checkout p{margin:12px 0;color:var(--text-secondary,#34332f)}
        #cb-checkout>strong:first-of-type{display:block;color:var(--text-primary,#171717);font-size:30px;line-height:1.2;margin:12px 0}
        #cb-checkout button,#cb-checkout a{display:flex;align-items:center;justify-content:center;min-height:48px;width:100%;box-sizing:border-box;border:2px solid var(--border-color,#171717);border-radius:2px;color:var(--text-primary,#171717);background:var(--bg-primary,#fff8e8);font:700 15px system-ui,sans-serif;padding:12px 16px;margin-top:12px;cursor:pointer;text-align:center;text-decoration:none}
        #cb-checkout a{background:var(--ascent-lime,#d7fe3f);color:#171717}
        #cb-checkout .razor{margin-top:10px}
        #cb-checkout button:focus-visible,#cb-checkout a:focus-visible{outline:3px solid var(--primary-dark,#8b225f);outline-offset:3px}
        #cb-checkout [hidden]{display:none}
        #cb-checkout .links{display:grid;gap:8px;margin:16px 0}
        #cb-checkout img{width:min(220px,100%);display:block;margin:4px auto 8px;border:1px solid #d9dfd9;border-radius:10px;background:white}
        #cb-checkout .timer{display:block;background:var(--bg-primary,#fff8e8);border:1px solid var(--border-color,#171717);padding:10px 12px;font-size:15px;color:var(--text-primary,#171717);font-variant-numeric:tabular-nums}
        #cb-checkout [role=status]{font-size:14px;color:var(--text-secondary,#34332f)}
        #cb-checkout small{display:block;overflow-wrap:anywhere;margin-top:14px;color:var(--text-tertiary,#66645f);font-size:13px}#cb-checkout .signed-in{font-weight:700;overflow-wrap:anywhere}
        @media(max-width:420px){#cb-checkout{padding:20px}#cb-checkout h2{font-size:27px}}
        @media(prefers-reduced-motion:reduce){#cb-checkout *,#cb-checkout *::before,#cb-checkout *::after{scroll-behavior:auto;animation:none!important;transition:none!important}}
      </style>
      <h2 id="pass-title">${renewFrom||current?.expired?'Renew your subscription':'Monthly subscription'}</h2>
      <strong>${config.PLAN_LABEL}</strong>
      <p>${details} Renew manually every ${config.PASS_DAYS} days. Log in on any device to use your pass.</p><p class="signed-in"></p>
      <div class="links"></div><strong class="timer"></strong>
      <p role="status">Preparing your ZapUPI QR…</p>
      <button class="razor">Pay with Razorpay instead</button>
      <button class="retry" hidden>Try again</button>
      <button class="close">Close</button><small></small>`;
    document.body.append(sheet);
    const el=s=>sheet.querySelector(s);
    el('.signed-in').textContent='Signed in as '+account.email();el('small').textContent='Paid twice or payment stuck? Email bytebuildrz@gmail.com with your payment screenshot. Duplicate charges are refunded after checking.';
    let order=returnId, expires, checking=false, gateway='zapupi', success=false;
    const message=el('[role=status]'), links=el('.links'), retry=el('.retry'), razor=el('.razor');
    function tick(){
      if(!expires) return;
      const left=Math.max(0,Math.ceil((expires-Date.now())/1000));
      el('.timer').textContent=left?'Checkout time left '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):'Checkout expired';
      if(!left){
        links.replaceChildren();
        razor.hidden=true;
        retry.hidden=false;
        message.textContent='Check payment before starting again.';
      }
    }
    async function poll(){
      if(!order || checking) return;
      checking=true;
      try{
        const data=await status(order);
        if(data.passToken||data.account&&data.paid){success=true;sheet.close();return;}
        if(data.expired){
          order=expires=null;
          message.textContent=config.RENEWAL;
          retry.textContent='Renew';
          retry.hidden=false;
          return;
        }
        if(data.paid){
          message.textContent=data.revoked?'Pass revoked.':'Payment received. Log in with the account used at checkout.';
          expires=order=null;
          links.replaceChildren();
          razor.hidden=retry.hidden=true;
          return;
        }
        expires=data.expires;
        message.textContent='Waiting for payment. Pay only once.';
        tick();
        return true;
      }catch{
        message.textContent='Verification unavailable. We’ll retry automatically.';
      }finally{checking=false;}
    }
    async function start(g){
      gateway=g;
      retry.hidden=true;
      razor.disabled=true;
      message.textContent='Preparing checkout…';
      try{
        const res=await window.cb.fetchWithTimeout('/api/pay/create',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceId,gateway:g,renewFrom})
        });
        const data=await res.json();
        if(!sheet.open)return;
        if(data.creating){setTimeout(()=>sheet.open && start(g),1500);return;}
        if(data.loginRequired){message.textContent='Session expired. Close checkout and log in again.';return;}
        if(!res.ok)throw Error();
        if(data.account&&data.paid){success=true;sheet.close();return;}
        order=data.order_id;
        expires=data.expires;
        links.replaceChildren();
        if(data.payment_image_url){
          const img=document.createElement('img');
          img.alt='ZapUPI payment QR';
          img.src=data.payment_image_url;
          const note=document.createElement('p');
          note.textContent=data.note;
          links.append(img,note);
        }
        if(data.short_url || data.payment_url){
          const a=document.createElement('a');
          a.href=data.short_url || data.payment_url;
          if(data.short_url) a.target='_blank';
          a.rel='noopener noreferrer';
          a.textContent=data.short_url?'Open Razorpay':'Open ZapUPI';
          links.append(a);
        }
        razor.hidden=g==='razorpay';
        message.textContent='Waiting for payment. Pay only once.';
        tick();
      }catch{
        message.textContent=(g==='zapupi'?'ZapUPI':'Razorpay')+' unavailable right now.';
        retry.hidden=false;
      }finally{razor.disabled=false;}
    }
    sheet.showModal();
    el('.close').onclick=()=>sheet.close();
    razor.onclick=()=>start('razorpay');
    retry.onclick=async()=>{
      if(order && !await poll())return;
      razor.hidden=false;
      await start(gateway);
    };
    const timer=setInterval(tick,1000), checks=setInterval(()=>{if(!expires || expires+10000>Date.now()) poll()},4500);
    if(returnId){razor.hidden=true;poll();}
    else start(gateway);
    return new Promise(resolve=>{
      sheet.onclose=()=>{
        clearInterval(timer);
        clearInterval(checks);
        sheet.remove();
        if(success) account.refresh().catch(()=>{});
        resolve(success);
      };
    });
  }
  const badge=document.querySelector('#pass-badge');
  badge.onclick=()=>{ if(!config.FREE) checkout(null,true); };
  badge.querySelector('span').textContent=config.FREE?'Free for everyone':storage.get('cb_pass')?'Renew · '+config.PLAN_LABEL:badge.querySelector('span').textContent;
  const id=new URLSearchParams(location.search).get('order_id');
  window.cbPaid={config,headers,checkout,ready:id&&!config.FREE?checkout(id):Promise.resolve()};
  if(id) history.replaceState(null,'',location.pathname);
})();
