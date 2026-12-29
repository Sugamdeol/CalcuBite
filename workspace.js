/* Navigation uses the app's existing flows and stored nutrition data. */
(() => {
  document.getElementById('cancel-analysis')?.addEventListener('click', window.cb.cancelTask);
  const theme = window.cb.storage.get('cb_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  if (theme === 'dark') toggleTheme();
  window.addEventListener('cb-profile-updated', () => window.diary?.renderTodayStrip());
  document.getElementById('foodSearchInput')?.setAttribute('aria-label', 'Describe a food or meal');
  document.getElementById('error')?.setAttribute('role', 'alert');
  document.querySelectorAll('.tab-button').forEach(button => button.setAttribute('type','button'));
  const tabs = [...document.querySelectorAll('.dock button')];
  const byId = id => document.getElementById(id);
  const results = byId('results');
  const panels = ['diary', 'dashboard', 'profile'];
  const panel = name => byId(name + '-modal');
  let base = 'scan';
  function highlight() {
    const active = panels.find(name => panel(name)?.getClientRects().length) || base;
    for (const tab of tabs) {
      if (tab.dataset.workspace === active) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
  }
  function navigate(name) {
    for (const key of panels) {
      const current = panel(key);
      if (current?.getClientRects().length) current.querySelector('.close-modal').click();
    }
    if (isCameraOn && (name !== 'scan' || results.style.display === 'block')) byId('toggleCamera').click();
    if (name === 'profile') byId('profile-link').click();
    else if (name === 'dashboard') showDashboard();
    else if (name === 'diary') window.diary.openDiaryModal(0);
    else {
      base = name;
      if (results.style.display === 'block') {
        results.style.display = 'none';
        document.querySelector('.camera-container').style.display = 'none';
        byId('fileInput').value = '';
      }
      byId('error').style.display = 'none';
      document.body.classList.toggle('search', name === 'search');
      window.scrollTo(0,0);
      if (name === 'search') byId('foodSearchInput').focus();
    }
    if (panel(name)) panel(name).scrollTop = 0;
    highlight();
  }
  tabs.forEach(tab => tab.onclick = () => navigate(tab.dataset.workspace));
  document.addEventListener('focusin', ({target}) => {
    if (results.contains(target) && target.getBoundingClientRect().bottom > document.querySelector('.dock').getBoundingClientRect().top) {
      target.scrollIntoView({block:'center'});
    }
  });
  byId('again').onclick = () => navigate('scan');
  document.addEventListener('click', event => {
    if (event.target.closest('[data-new-search]')) navigate('search');
    if (event.target.closest('[data-new-scan], #start-scanning-btn')) navigate('scan');
  });
  new MutationObserver(highlight).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style']});
  highlight();
  if (location.hash === '#scan') history.replaceState(null,'',location.pathname+location.search);

  // Follow the actual task lifecycle.
  const loading = byId('loading');
  new MutationObserver(() => {
    const busy = loading.style.display === 'block';
    document.body.classList.toggle('busy', busy);
    if (busy) window.scrollTo(0,0);
    else if (isCameraOn && results.style.display === 'block') byId('toggleCamera').click();
  }).observe(loading,{attributes:true,attributeFilter:['style']});
  window.addEventListener('cb-result', ({detail}) => {
    const meal = diary.entryFromCurrentAnalysis(detail);
    if (!meal) return;
    const host = byId('estimate');
    const items = detail.foodIdentification?.mainItems;
    const food = Array.isArray(detail.items) && detail.items.length ? detail.items : Array.isArray(items) ? items : [];
    host.innerHTML = `<div id="meal-total" aria-live="polite"></div>
      <div class="portion-card"><label for="meal-size">Portion <output></output></label>
      <div class="sizes"><button value="50">Half</button><button value="100">Full</button><button value="150">1.5×</button></div>
      <input type="range" id="meal-size" min="25" max="200" step="5" value="100"></div>
      <small>Detected foods</small><ul></ul>`;
    const slider = byId('meal-size');
    const buttons = host.querySelectorAll('.sizes button');
    const rows = (food.length ? food : [meal.name]).map((item,index) => {
      const li = document.createElement('li');
      li.style.animationDelay = Math.min(index,5)*45 + 'ms';
      host.querySelector('ul').append(li);
      return {li,item};
    });
    let firstRender = true;
    function review() {
      const factor = slider.value / 100;
      const draft = {...meal, name: detail.productMeta?.name || food.map(i=>i?.name || i).join(", ") || meal.name, serving: factor + '× · ' + meal.serving};
      for (const key of ['calories','protein','carbs','fat']) {
        if (meal[key] != null) draft[key] = meal[key] * factor;
      }
      diary.draft = draft;
      byId('meal-total').classList.toggle('adjusted', !firstRender);
      firstRender = false;
      byId('meal-total').innerHTML = diary.summary(draft, 'meal');
      const base = meal.serving.replace('per ', '').replace(' (Estimate)', '');
      host.querySelector('output').textContent = factor + '× ' + base + ' · ' +
        (draft.calories == null ? 'kcal unavailable' : Math.round(draft.calories) + ' kcal');
      slider.setAttribute('aria-valuetext',factor + ' times the whole meal');
      buttons.forEach(b => b.setAttribute('aria-pressed', b.value === slider.value));
      for (const {li,item} of rows) {
        const grams = cb.number(item?.grams ?? item?.weightGrams);
        const kcal = cb.number(item?.calories ?? item?.kcal);
        li.textContent = (item?.name || item) + (item?.estimated ? ' (generic estimate)' : '') + ' · ' + (grams == null ? factor + '×' : Math.round(grams*factor) + ' g');
        if (kcal != null && meal.calories > 0 && kcal <= meal.calories) {
          const bar = document.createElement('progress');
          bar.max = meal.calories;
          bar.value = kcal;
          bar.setAttribute('aria-label','Share of meal calories');
          li.append(' · ' + Math.round(kcal*factor) + ' kcal',bar);
        }
      }
    }
    slider.oninput = review;
    buttons.forEach(b => b.onclick = () => { slider.value = b.value; review(); });
    review();
    byId('meal-details').open = false;
    results.querySelector('.results-actions details').open = false;
    document.querySelector('[data-tab="overview"]').click();
    window.scrollTo(0,0);
  });
  // File upload remains keyboard accessible when the native input is hidden.
  document.querySelectorAll('.input-actions label[for]').forEach(label => {
    label.tabIndex = 0;
    label.setAttribute('role','button');
    label.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault(); document.getElementById(label.htmlFor)?.click();
      }
    });
  });
})();

/* All static and dynamically created dialogs share keyboard behavior. */
(() => {
  let active = null, previous = null;
  const isTab = modal => modal.matches('#dashboard-modal,#profile-modal,#diary-modal');
  const focusables = modal => [...modal.querySelectorAll('button, a[href], input, select, textarea, [tabindex="0"]')]
    .filter(el => !el.disabled && el.getClientRects().length);
  const sync = () => {
    document.querySelectorAll('.modal, #onboarding-overlay').forEach(modal => {
      modal.setAttribute('role',isTab(modal) ? 'region' : 'dialog');
      if (!isTab(modal)) modal.setAttribute('aria-modal','true');
      const title = modal.querySelector('h2,h3');
      if (title) { if (!title.id) title.id = (modal.id || 'dialog') + '-title'; modal.setAttribute('aria-labelledby',title.id); }
      modal.querySelectorAll('.close-modal').forEach(close => {
        if (close.tagName !== 'BUTTON') {
          close.tabIndex=0; close.setAttribute('role','button');
          if (!close.dataset.keyboardBound) { close.dataset.keyboardBound='true'; close.addEventListener('keydown',e => { if (e.key==='Enter'||e.key===' ') { e.preventDefault(); close.click(); } }); }
        }
        close.setAttribute('aria-label','Close dialog');
      });
    });
    const open = [...document.querySelectorAll('.modal, #onboarding-overlay')].filter(el => getComputedStyle(el).display !== 'none' && el.getClientRects().length).at(-1) || null;
    if (open !== active) {
      if (!active && open) previous=document.activeElement;
      active=open;
      document.body.classList.toggle('dialog-open',!!open);
      if (open) { const target=focusables(open)[0] || open; open.tabIndex=-1; target.focus({preventScroll:true}); }
      else previous?.focus?.({preventScroll:true});
    }
  };
  new MutationObserver(sync).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['style','class']});
  document.addEventListener('keydown',event => {
    if (!active || document.querySelector('dialog[open]')) return;
    if (event.key==='Escape') { const close=active.querySelector('.close-modal, .onb-skip'); if (close) close.click(); else active.style.display='none'; event.preventDefault(); }
    if (event.key==='Tab') {
      const items=focusables(active);
      if (isTab(active)) items.push(...focusables(document.querySelector('.dock')));
      const first=items[0], last=items.at(-1);
      if (!first) { event.preventDefault(); active.focus(); }
      else if (event.shiftKey && (document.activeElement===first || !items.includes(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement===last || !items.includes(document.activeElement))) { event.preventDefault(); first.focus(); }
    }
  });
  sync();
})();

// Offline indicator: diary works offline, AI does not.
function syncOfflineBanner() {
  let b = document.getElementById('offline-banner');
  if (!navigator.onLine) {
    if (!b) {
      b = document.createElement('div');
      b.id = 'offline-banner';
      b.setAttribute('role', 'status');
      b.textContent = "You're offline — your diary still works. Analysis and barcode lookup need a connection.";
      document.body.prepend(b);
    }
  } else if (b) b.remove();
}
window.addEventListener('online', syncOfflineBanner);
window.addEventListener('offline', syncOfflineBanner);
syncOfflineBanner();
