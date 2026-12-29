// ============================================================
// CalcuBite — onboarding.js
// First-run welcome flow: what it does → personalize → go.
// ============================================================

(function () {
  const FLAG = 'cb_onboarded_v1';

  const STEPS = [
    {
      icon: 'fa-wand-magic-sparkles',
      title: 'Welcome to CalcuBite',
      body: `
        <p>Look up a food label, estimate a meal, and keep a diary you can review.</p>
        <ul class="onb-list">
          <li><i class="fas fa-camera"></i> <strong>Snap a label or a meal</strong> — get a nutrition estimate</li>
          <li><i class="fas fa-barcode"></i> <strong>Scan barcodes</strong> — community nutrition data from Open Food Facts</li>
          <li><i class="fas fa-keyboard"></i> <strong>Type or speak</strong> — "2 chapatis + dal" works too</li>
          <li><i class="fas fa-book-open"></i> <strong>Track your day</strong> — calories &amp; macros against your personal target</li>
        </ul>`
    },
    {
      icon: 'fa-user-gear',
      title: 'Set your targets',
      body: `
        <p>All fields are optional. Select a goal to preview your daily target.</p>
        <div class="onb-form">
          <div class="onb-row">
            <div class="form-group"><label for="onb-age">Age</label><input type="number" id="onb-age" min="10" max="100" placeholder="e.g. 25"></div>
            <div class="form-group"><label for="onb-sex">Sex</label>
              <select id="onb-sex"><option value="">Prefer to skip</option><option value="male">Male</option><option value="female">Female</option></select>
            </div>
          </div>
          <div class="onb-row">
            <div class="form-group"><label for="onb-height">Height (cm)</label><input type="number" id="onb-height" min="100" max="250" placeholder="e.g. 170"></div>
            <div class="form-group"><label for="onb-weight">Weight (kg)</label><input type="number" id="onb-weight" min="30" max="250" placeholder="e.g. 65"></div>
          </div>
          <div class="form-group"><label for="onb-goal">Your goal</label>
            <select id="onb-goal">
              <option value="">No specific goal</option>
              <option value="lose-weight">Lose weight</option>
              <option value="maintain">Maintain weight</option>
              <option value="gain-muscle">Build muscle</option>
            </select>
          </div>
          <div class="form-group"><label for="onb-diet">Dietary preference</label>
            <select id="onb-diet">
              <option value="">No preference</option>
              <option value="vegetarian">Vegetarian</option>
              <option value="vegan">Vegan</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="non-vegetarian">Non-vegetarian</option>
            </select>
          </div>
        </div>`
    },
    {
      icon: 'fa-rocket',
      title: 'You\'re all set!',
      body: `
        <ul class="onb-list">
          <li><i class="fas fa-bolt"></i> <strong>1 free scan</strong>, then Rs 49/month</li>
          <li><i class="fas fa-mobile-screen"></i> <strong>Installable</strong> — add to your home screen for the full app feel</li>
          <li><i class="fas fa-wifi"></i> <strong>Works offline</strong> — the app itself loads without internet</li>
        </ul>
        <p class="onb-go">You can adjust your targets in Profile.</p>`
    }
  ];

  function buildOverlay() {
    const overlay = document.createElement('div');
    overlay.id = 'onboarding-overlay';
    overlay.innerHTML = `
      <div class="onb-card">
        <button class="onb-skip" id="onb-skip">Skip</button>
        <div class="onb-icon-wrap"><div class="onb-icon"><i class="fas" id="onb-icon"></i></div></div>
        <h2 id="onb-title"></h2>
        <div class="onb-body" id="onb-body"></div>
        <div class="onb-dots" id="onb-dots"></div>
        <div class="onb-actions">
          <button class="secondary-button" id="onb-back" style="display:none"><i class="fas fa-arrow-left"></i> Back</button>
          <button class="primary-button" id="onb-next">Next <i class="fas fa-arrow-right"></i></button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    let step = 0;
    const iconEl = overlay.querySelector('#onb-icon');
    const titleEl = overlay.querySelector('#onb-title');
    const bodyEl = overlay.querySelector('#onb-body');
    const dotsEl = overlay.querySelector('#onb-dots');
    const backBtn = overlay.querySelector('#onb-back');
    const nextBtn = overlay.querySelector('#onb-next');
    const skipBtn = overlay.querySelector('#onb-skip');

    function render() {
      const s = STEPS[step];
      iconEl.className = 'fas ' + s.icon;
      titleEl.textContent = s.title;
      bodyEl.innerHTML = s.body;
      skipBtn.textContent=step===2?'Close':'Skip';
      overlay.scrollTop=0;
      dotsEl.setAttribute('aria-label', 'Step '+(step+1)+' of '+STEPS.length);
      titleEl.after(dotsEl);
      const goal = bodyEl.querySelector('#onb-goal');
      if (goal) {
        const profile = window.auth?.getHealth?.() || {};
        const fields = {age:'age',sex:'sex',height:'heightCm',weight:'weightKg',goal:'goal',diet:'dietary'};
        const field = key => bodyEl.querySelector('#onb-'+key);
        for (const [key,name] of Object.entries(fields)) field(key).value = profile[name] ?? '';
        goal.hidden=true;
        const cards=document.createElement('div');
        cards.className='goals';
        const preview=document.createElement('output');
        goal.after(cards,preview);
        for(const option of goal.options){
          const button=document.createElement('button');
          button.textContent=option.text;
          button.value=option.value;
          button.onclick=()=>{goal.value=button.value; update();};
          cards.append(button);
        }
        function update(){
          for(const b of cards.children) b.setAttribute('aria-pressed',b.value===goal.value);
          const values={...profile};
          for(const [key,name] of Object.entries(fields)) values[name]=field(key).value;
          const target=diary.computeTargets(values);
          preview.textContent=(target.basedOnProfile?'Estimated':'Default')+' target · '+target.calories+' kcal/day';
        }
        bodyEl.oninput=update;
        update();
      }
      dotsEl.innerHTML = STEPS.map((_, i) => `<span class="onb-dot ${i === step ? 'active' : ''}"></span>`).join('');
      backBtn.style.display = step === 0 ? 'none' : 'inline-flex';
      nextBtn.innerHTML = step === STEPS.length - 1
        ? '<i class="fas fa-camera"></i> Done'
        : 'Next <i class="fas fa-arrow-right"></i>';
      skipBtn.style.display = 'block';
    }

    function collectProfile() {
      if (!window.auth || !window.auth.updateProfile) return;
      const health = {};
      const age = parseFloat(overlay.querySelector('#onb-age')?.value);
      const sex = overlay.querySelector('#onb-sex')?.value;
      const height = parseFloat(overlay.querySelector('#onb-height')?.value);
      const weight = parseFloat(overlay.querySelector('#onb-weight')?.value);
      const goal = overlay.querySelector('#onb-goal')?.value;
      const diet = overlay.querySelector('#onb-diet')?.value;
      if (isFinite(age)) health.age = age;
      if (sex) health.sex = sex;
      if (isFinite(height)) health.heightCm = height;
      if (isFinite(weight)) health.weightKg = weight;
      if (goal !== undefined) health.goal = goal;
      if (diet) health.dietary = diet; // must match auth.js / script.js key
      if (Object.keys(health).length) {
        try { window.auth.updateProfile({ health: { ...window.auth.getHealth(), ...health } }); } catch (e) { /* non-critical */ }
      }
    }

    function finish() {
      collectProfile();
      localStorage.setItem(FLAG, '1');
      overlay.remove();
      document.getElementById('profile-link').click();
      if (window.diary) window.diary.renderTodayStrip(); // refresh targets with new profile

    }

    nextBtn.addEventListener('click', () => {
      if (step === STEPS.length - 1) { finish(); return; }
      if (step === 1) collectProfile(); // save as they go
      step++;
      render();
    });
    backBtn.addEventListener('click', () => { if (step > 0) { step--; render(); } });
    skipBtn.addEventListener('click', () => overlay.remove());

    render();
    return overlay;
  }

  document.getElementById('guide').onclick = () => {
    if (!document.getElementById('onboarding-overlay')) buildOverlay();
  };

  window.onboarding = { reset: () => localStorage.removeItem(FLAG) };
})();
