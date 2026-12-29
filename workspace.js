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
  byId('again').onclick = () => navigate('scan');
  document.addEventListener('click', event => {
    if (event.target.closest('[data-new-scan], #start-scanning-btn')) navigate('scan');
  });
  new MutationObserver(highlight).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style']});
  highlight();
  if (location.hash === '#scan') history.replaceState(null,'',location.pathname+location.search);

  // Follow the actual task lifecycle. The list describes stages, not server-reported progress.
  const loading = byId('loading');
  new MutationObserver(() => {
    const busy = loading.style.display === 'block';
    document.body.classList.toggle('busy', busy);
    if (busy) window.scrollTo(0,0);
    else if (isCameraOn && results.style.display === 'block') byId('toggleCamera').click();
  }).observe(loading,{attributes:true,attributeFilter:['style']});
  window.addEventListener('cb-result', ({detail}) => {
    const meal = diary.entryFromCurrentAnalysis();
    if (!meal) return;
    const host = byId('estimate');
    const items = detail.foodIdentification?.mainItems;
    const food = Array.isArray(items) ? items : [];
    host.innerHTML = diary.summary(meal) + '<p></p><ul></ul>';
    host.querySelector('p').textContent = meal.serving + ' · Check your portion';
    for (const name of food.length ? food : [meal.name]) {
      const li = document.createElement('li');
      li.textContent = name;
      host.querySelector('ul').append(li);
    }
    const count = host.querySelector('.amount');
    if (meal.calories && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const start = performance.now();
      function frame(now) {
        const t = Math.min(1, Math.max(0, (now-start)/650));
        count.textContent = Math.round(meal.calories * (1-(1-t)**3));
        if (t < 1) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }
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
