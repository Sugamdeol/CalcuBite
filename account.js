(() => {
  const dialog=document.querySelector('#account-dialog'), form=dialog.querySelector('form');
  const button=document.querySelector('#account-button'), logout=document.querySelector('#account-logout');
  const message=form.querySelector('[role=status]'), submit=form.querySelector('[type=submit]');
  const {email,password}=form.elements;
  const code=new URLSearchParams(location.hash.slice(1)).get('reset');
  const login=location.hash==='#login';
  if(code||login) history.replaceState(null,'',location.pathname+location.search);
  let user={},mode,pending;
  async function request(action,fields={}){
    const response=await window.cb.fetchWithTimeout('/api/auth',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields})
    });
    const data=await response.json();
    if(!response.ok) throw Error(data.error||'Please try again.');
    return data;
  }
  const paid=()=>user.expires_at>Date.now();
  function render(data){
    user=data;
    const link=document.querySelector('#login-link');
    document.querySelector('#scan-plan').textContent=paid()?'Your monthly pass is active.':
      user.email?'Continue with a pass for Rs 49/month.':'1 free scan, then sign up for Rs 49/month.';
    link.textContent=user.email?'Profile':'Log in';
    link.onclick=()=>user.email?document.querySelector('[data-workspace="profile"]').click():open('login');
    document.querySelector('#pass-date').textContent=paid()?
      'Active until '+new Date(Number(user.expires_at)).toLocaleDateString('en-IN')+' · Renew manually':
      user.expires_at?'Pass expired':'No active pass';
    button.disabled=!!user.email;
    button.textContent=user.email||'Log in';
    logout.hidden=!user.email;
    document.querySelector('#pass-badge span').textContent=(paid()?'Active · Renew':user.email?'Free plan':'1 free scan')+' · '+cbPlan.PLAN_LABEL;
  }
  async function refresh(){render(await request('session'));}
  function view(action){
    mode=action;
    form.querySelector('p').textContent=mode==='signup'?
      'After 1 free scan, continue for Rs 49/month. Pass account se juda rahega.':
      mode==='forgot'?'Enter your account email to request a reset link.':
      mode==='reset'?'Choose a new password for your account.':
      'Use your pass on any device. Your diary stays on this device.';
    const title={login:'Log in',signup:'Create account',forgot:'Send reset link',reset:'Save new password'}[mode];
    submit.textContent=form.querySelector('h2').textContent=title;
    email.parentElement.hidden=email.disabled=mode==='reset';
    password.parentElement.hidden=password.disabled=mode==='forgot';
    password.autocomplete=mode==='login'?'current-password':'new-password';
    password.value=message.textContent='';
    message.setAttribute('aria-live','polite');
    message.dataset.state='idle';
    for(const b of form.querySelectorAll('[data-view]')) b.hidden=b.dataset.view===mode||mode==='reset'&&b.dataset.view!=='login';
    (email.disabled?password:email).focus();
  }
  function open(action){
    if(pending) return pending;
    dialog.showModal();
    view(action);
    pending=new Promise(resolve=>{
      dialog.onclose=()=>{
        form.reset();
        pending=null;
        resolve(!!user.email);
      };
    });
    return pending;
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    const fields={email:email.value,password:password.value};
    submit.disabled=true;
    submit.setAttribute('aria-busy','true');
    submit.dataset.label=submit.textContent;
    submit.textContent=mode==='forgot'?'Sending…':mode==='reset'?'Saving…':'Signing in…';
    message.textContent='One moment…';
    message.dataset.state='loading';
    try{
      if(mode==='forgot'){
        const r=await request(mode,{email:email.value});
        message.textContent=r.setupPending?'Reset email is not set up yet. Email bytebuildrz@gmail.com from your account email and we will help you back in.':'If an account matches, check your inbox for a link valid for 30 minutes.';
        message.dataset.state='success';
      }else if(mode==='reset'){
        await request(mode,{code,password:password.value});
        render({});
        view('login');
        message.textContent='Password changed. Log in again.';
        message.dataset.state='success';
      }else{
        if(mode==='signup'){
          await request('signup',fields);
          try{await request('login',fields);}
          catch{view('login');message.textContent='This email may already have an account. Log in, or use Forgot password.';message.dataset.state='error';return;}
        }else await request('login',fields);
        await refresh();
        if(!user.email) throw Error('Enable cookies to sign in.');
        dialog.close();
      }
    }catch(e){message.textContent=e.message||'Could not connect. Try again.';message.dataset.state='error';}
    finally{submit.disabled=false;submit.removeAttribute('aria-busy');submit.textContent=submit.dataset.label||'Continue';}
  };
  for(const b of form.querySelectorAll('[data-view]')) b.onclick=()=>view(b.dataset.view);
  form.querySelector('[data-close]').onclick=()=>dialog.close();
  render({});
  button.onclick=()=>open('login');
  logout.onclick=async()=>{
    try{await request('logout');try{localStorage.removeItem('cb_pass');}catch{}render({});logout.textContent='Log out';}
    catch{logout.textContent='Retry logout';}
  };
  const ready=refresh().catch(()=>{}).then(()=>{
    if(code) open('reset');
    else if(login&&!user.email) open('login');
  });
  window.cbAccount={ready,refresh,paid,email:()=>user.email,async require(){
    await ready;
    try{await refresh();}catch{render({});}
    return !!user.email||open('signup');
  }};
})();
