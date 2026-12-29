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
    if(active) return active;
    active = openSheet(returnId,renew).finally(()=>{active=null});
    return active;
  }
  async function openSheet(returnId,renew) {
    let current;
    if(!returnId) {
      try { current=await status(); } catch {}
      if(current?.passToken && !renew) return true;
    }
    const renewFrom=current?.passToken?current.expires_at:undefined;
    const details=current?.expired?config.RENEWAL:renewFrom?
      'Add '+config.PASS_DAYS+' days to your current expiry on '+new Date(renewFrom).toLocaleDateString()+'.':
      '1 free scan per device and network. A shared network may have used it already.';
    const sheet=document.createElement('dialog');
    sheet.id='cb-checkout';
    sheet.setAttribute('aria-labelledby','pass-title');
    sheet.innerHTML=`
      <style>
        #cb-checkout{box-sizing:border-box;margin:auto;position:fixed;inset:0;width:min(92vw,400px);max-height:92dvh;overflow:auto;padding:clamp(20px,6vw,30px);border:1px solid #d9dfd9;border-radius:20px;background:#fff;color:#18231c;text-align:left;font:16px/1.55 system-ui,sans-serif;box-shadow:0 18px 60px #10201730}
        #cb-checkout::backdrop{background:#10201788}
        #cb-checkout h2{color:inherit;font-size:24px;line-height:1.2;margin:0 0 8px;letter-spacing:-.03em}
        #cb-checkout p{margin:12px 0;color:#414b44}
        #cb-checkout>strong:first-of-type{display:block;color:#173f2b;font-size:24px;line-height:1.2;margin:12px 0}
        #cb-checkout button,#cb-checkout a{display:flex;align-items:center;justify-content:center;min-height:48px;width:100%;box-sizing:border-box;border:1px solid #aab7ad;border-radius:12px;color:#173f2b;background:white;font:650 16px system-ui,sans-serif;padding:12px 16px;margin-top:12px;cursor:pointer;text-align:center;text-decoration:none}
        #cb-checkout a{background:#d7fe3f;border-color:#b1d42e;color:#172014}
        #cb-checkout .razor{margin-top:10px;background:#fff;color:#173f2b}
        #cb-checkout button:focus-visible,#cb-checkout a:focus-visible{outline:3px solid #225b3e;outline-offset:3px}
        #cb-checkout [hidden]{display:none}
        #cb-checkout .links{display:grid;gap:8px;margin:16px 0}
        #cb-checkout img{width:min(220px,100%);display:block;margin:4px auto 8px;border:1px solid #d9dfd9;border-radius:10px;background:white}
        #cb-checkout .timer{display:block;background:#f1f5ee;border-radius:10px;padding:10px 12px;font-size:17px;color:#173f2b;font-variant-numeric:tabular-nums}
        #cb-checkout [role=status]{font-size:14px;color:#414b44}
        #cb-checkout small{display:block;overflow-wrap:anywhere;margin-top:14px;color:#59645c;font-size:12px}
        @media(prefers-reduced-motion:reduce){#cb-checkout *,#cb-checkout *::before,#cb-checkout *::after{scroll-behavior:auto;animation:none!important;transition:none!important}}
      </style>
      <h2 id="pass-title">${renewFrom||current?.expired?'Renew your subscription':'Monthly subscription'}</h2>
      <strong>${config.PLAN_LABEL}</strong>
      <p>${details} Renew manually every ${config.PASS_DAYS} days. Clearing site data removes access.</p>
      <div class="links"></div><strong class="timer"></strong>
      <p role="status">Preparing your ZapUPI QR…</p>
      <button class="razor">Pay with Razorpay instead</button>
      <button class="retry" hidden>Try again</button>
      <button class="close">Close</button><small></small>`;
    document.body.append(sheet);
    const el=s=>sheet.querySelector(s);
    el('small').textContent='Device ID · '+deviceId;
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
        if(data.passToken){success=true;sheet.close();return;}
        if(data.expired){
          order=expires=null;
          message.textContent=config.RENEWAL;
          retry.textContent='Renew';
          retry.hidden=false;
          return;
        }
        if(data.paid){
          message.textContent=data.revoked?'Pass revoked.':'Payment received. Return to the browser where you started.';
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
        if(!res.ok)throw Error();
        if(data.passToken){storage.set('cb_pass',data.passToken);success=true;sheet.close();return;}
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
        resolve(success);
      };
    });
  }
  const badge=document.querySelector('#pass-badge');
  badge.onclick=()=>checkout(null,true);
  if(storage.get('cb_pass')) badge.querySelector('span').textContent='Renew · '+config.PLAN_LABEL;
  const id=new URLSearchParams(location.search).get('order_id');
  window.cbPaid={config,headers,checkout,ready:id?checkout(id):Promise.resolve()};
  if(id) history.replaceState(null,'',location.pathname);
})();
