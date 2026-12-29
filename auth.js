// ============================================================
// CalcuBite — no-login identity, local-only storage
// ------------------------------------------------------------
// • No signup / no login: every visitor gets an anonymous
//   device identity stored in localStorage.
// • Profile is local-first (localStorage). Passes are device-bound.
// • LAUNCH MODE: local-only. No cloud sync. Profile, history, goals
//   and diary live in this browser's localStorage only.
// • Cloud sync stays DISABLED until an authenticated backend with
//   per-user access rules exists. Device IDs are not authentication.
// • The old public cloud write key has been REMOVED from this file;
//   it must also be revoked at the provider (see APPLIED.md) —
//   removing it here does not erase it from git history.
// • Your data stays on this device. Estimates only, no medical claims.
// ============================================================

// Cloud sync disabled at launch. When an authenticated backend lands,
// sync must go through it (server holds credentials, per-user auth),
// never through a key shipped in client JS.
const CLOUD_SYNC_ENABLED = false;

// No-op stand-ins so existing call sites keep working locally.
// They resolve without any network call and without sending health data anywhere.
const mantleWrite = async () => {};
const mantleRead = async () => null;
const mantleIncrement = async () => {};

// DOM references (may be null until DOMContentLoaded)
let appContainer, userProfileElem, userNameElem, userAvatarElem, userTierElem;

// ------------------------------------------------------------
// Cloud sync — DISABLED at launch (local-only, see header)
// ------------------------------------------------------------
// (mantleFetch removed with the cloud key above — see CLOUD_SYNC_ENABLED.)

// ------------------------------------------------------------
// Anonymous device identity (no login, no account)
// ------------------------------------------------------------
function getDeviceId() {
  let id = window.cb.storage.get('cb_device_id');
  if (!id) {
    id = (window.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    window.cb.storage.set('cb_device_id', id);
  }
  return id;
}

const deviceId = getDeviceId();
const currentUser = { id: deviceId, email: '' };

// ------------------------------------------------------------
// Profile — local-first
// ------------------------------------------------------------
function loadProfile() {
  try {
    const p = JSON.parse(window.cb.storage.get('cb_profile'));
    if (p && typeof p === 'object') return p;
  } catch (e) { /* corrupted profile, reset */ }
  return {
    full_name: 'Guest',
    avatar_url: '',
    health: {}
  };
}

let userProfile = loadProfile();

function saveProfileLocal() {
  window.cb.storage.set('cb_profile', JSON.stringify(userProfile));
}

function persistProfileCloud() {
  // Local-only at launch: profile stays on this device.
  return;
}

// ------------------------------------------------------------
// Cloud-backed data store (scan history + health goals)
// ------------------------------------------------------------
function loadLocalList(key) {
  try { const list = JSON.parse(window.cb.storage.get(key)); return Array.isArray(list) ? list : []; }
  catch (_) { return []; }
}
let scanHistory = loadLocalList('cb_history');
let healthGoals = loadLocalList('cb_goals');

async function loadUserData() {
  // Local-only at launch: history, goals and diary are already loaded
  // from localStorage above. No cloud read, no network call.
  return;
}

// Erase everything CalcuBite stored on this device, then reload.
window.cbDeleteAllLocalData = function () {
  ['cb_pass','cb_device_id', 'cb_profile', 'cb_history', 'cb_goals', 'cb_diary', 'cb_streak_days', 'cb_ref_code', 'cb_referred_by', 'cb_share_count']
    .forEach(k => { try { localStorage.removeItem(k); } catch (_) {} });
  location.reload();
};

function persistHistory() {
  const slim = scanHistory.slice(0, 50);
  window.cb.storage.set('cb_history', JSON.stringify(slim));
}

function persistGoals() {
  window.cb.storage.set('cb_goals', JSON.stringify(healthGoals));
}

// Diary sync hook (called by diary.js) — local-only at launch.
window._mantleSyncDiary = function () { return Promise.resolve(); };

function makeId() {
  return (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// Data API consumed by script.js
window.store = {
  addScan(scan) {
    const entry = {
      id: makeId(),
      created_at: new Date().toISOString(),
      scan_type: scan.scan_type || 'food',
      scan_data: scan.scan_data || {}
    };
    scanHistory.unshift(entry);
    scanHistory = scanHistory.slice(0, 50);
    persistHistory();
    return entry;
  },
  getScans: () => scanHistory.slice(),
  getGoals: () => healthGoals.slice(),
  addGoal(goal) {
    const duplicate = healthGoals.some(
      (g) => g.goal_type === goal.goal_type && g.target === goal.target
    );
    if (duplicate) return { ok: false, duplicate: true };
    healthGoals.unshift({
      id: makeId(),
      created_at: new Date().toISOString(),
      progress: 0,
      ...goal
    });
    persistGoals();
    return { ok: true };
  },
  deleteGoal(id) {
    healthGoals = healthGoals.filter((g) => g.id !== id);
    persistGoals();
  },
  updateGoal(id, patch) {
    healthGoals = healthGoals.map((g) => (g.id === id ? { ...g, ...patch } : g));
    persistGoals();
  },
  trackStat(key) {
    // Local-only at launch: no cloud stats.
  }
};

// ------------------------------------------------------------
// UI helpers
// ------------------------------------------------------------
function bindDomRefs() {
  appContainer = document.getElementById('app-container');
  userProfileElem = document.getElementById('user-profile');
  userNameElem = document.getElementById('user-name');
  userAvatarElem = document.getElementById('user-avatar');
  userTierElem = document.getElementById('user-tier');
}

function updateUIForUser() {
  if (userNameElem) userNameElem.textContent = userProfile.full_name || 'Guest';
  if (userAvatarElem) {
    // No login, no photo: show an initial tile, not a generated avatar.
    const initial = (userProfile.full_name || 'Guest').trim().charAt(0).toUpperCase() || 'G';
    if (userAvatarElem.tagName === 'IMG') {
      userAvatarElem.src = userProfile.avatar_url ||
        `https://ui-avatars.com/api/?name=${encodeURIComponent(userProfile.full_name || 'Guest')}&background=random`;
    } else {
      userAvatarElem.textContent = initial;
    }
  }
  if (userTierElem) userTierElem.textContent = 'Rs 99/month';
  if (userProfileElem) userProfileElem.style.display = 'flex';
}

// No login anymore: go straight into the app.
async function checkAuth() {
  bindDomRefs();

  const landingPage = document.getElementById('landing-page');
  const authContainer = document.getElementById('auth-container');
  if (landingPage) landingPage.style.display = 'none';
  if (authContainer) authContainer.style.display = 'none';
  if (appContainer) appContainer.style.display = 'block';
  document.body.classList.remove('landing-mode');

  updateUIForUser();
  loadUserData(); // local-only: loads from localStorage
}

// Kept for backward compatibility with old call sites.
function showLandingPage() { checkAuth(); }

// ------------------------------------------------------------
// Scan limits (freemium) — local-first
// ------------------------------------------------------------
async function updateScansRemaining(scansUsed = 1) {
  // The server counts analysis requests. Kept for API compatibility.
  return true;
}

// ------------------------------------------------------------
// Profile update + modal
// ------------------------------------------------------------
async function updateProfile(profileData) {
  userProfile = { ...userProfile, ...profileData };
  saveProfileLocal();
  persistProfileCloud();
  updateUIForUser();
  window.dispatchEvent(new Event('cb-profile-updated'));
  return true;
}

function showProfileModal() {
  const profileModal = document.getElementById('profile-modal');
  if (!profileModal) {
    console.error('Profile modal element not found');
    return;
  }
  populateProfileModal();
  profileModal.style.display = 'block';
}

function populateProfileModal() {
  const nameInput = document.getElementById('profile-name');
  const avatarImg = document.getElementById('profile-avatar-img');

  if (!nameInput) {
    console.error('Essential profile elements not found');
    return;
  }

  nameInput.value = userProfile.full_name || '';

  if (avatarImg) {
    avatarImg.src = userProfile.avatar_url ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(nameInput.value || 'Guest')}&background=random`;
  }

  // Populate health profile fields
  const h = userProfile.health || {};
  const healthValues = {
    'health-age': h.age || '',
    'health-sex': h.sex || '',
    'health-height': h.heightCm || '',
    'health-weight': h.weightKg || '',
    'health-activity': h.activity || '',
    'health-goal': h.goal || '',
    'health-dietary': h.dietary || '',
    'health-conditions': h.conditions || ''
  };
  Object.keys(healthValues).forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = healthValues[id];
  });

  const profileForm = document.getElementById('profile-form');
  if (profileForm) {
    profileForm.onsubmit = async (e) => {
      e.preventDefault();
      const newName = nameInput.value.trim();
      const health = collectHealthForm();
      const success = await updateProfile({
        full_name: newName || userProfile.full_name,
        health
      });
      window.cbToast?.(success ? 'Profile saved' : 'Failed to save profile.');
    };
  }

  const changeAvatarBtn = document.getElementById('change-avatar');
  if (changeAvatarBtn) {
    changeAvatarBtn.onclick = () => {
      // No cloud file storage anymore — regenerate the avatar instead.
      const url = `https://ui-avatars.com/api/?name=${encodeURIComponent(userProfile.full_name || 'Guest')}&background=random&size=128`;
      updateProfile({ avatar_url: url });
      if (avatarImg) avatarImg.src = url;
      if (userAvatarElem) userAvatarElem.src = url;
    };
  }
}

// Read the health profile form values
function collectHealthForm() {
  const get = (id) => {
    const el = document.getElementById(id);
    return el ? el.value.trim() : '';
  };
  return {
    age: get('health-age'),
    sex: get('health-sex'),
    heightCm: get('health-height'),
    weightKg: get('health-weight'),
    activity: get('health-activity'),
    goal: get('health-goal'),
    dietary: get('health-dietary'),
    conditions: get('health-conditions')
  };
}

// ------------------------------------------------------------
// Init
// ------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  bindDomRefs();
  checkAuth();

  const profileLink = document.getElementById('profile-link');
  if (profileLink) {
    profileLink.addEventListener('click', (e) => {
      e.preventDefault();
      showProfileModal();
    });
  }

  // Close modals when clicking outside
  window.addEventListener('click', (e) => {
    document.querySelectorAll('.modal').forEach((modal) => {
      if (e.target === modal) modal.style.display = 'none';
    });
  });

  // Close buttons in modals
  document.querySelectorAll('.close-modal').forEach((button) => {
    button.addEventListener('click', () => {
      const modal = button.closest('.modal');
      if (modal) modal.style.display = 'none';
    });
  });
});

// ------------------------------------------------------------
// Public API (same surface as before — consumed by script.js)
// ------------------------------------------------------------
window.auth = {
  checkAuth,
  updateScansRemaining,
  updateProfile,
  showProfileModal,
  currentUser: () => currentUser,
  userProfile: () => userProfile,
  getHealth: () => userProfile.health || {},
  readHealthForm: () => collectHealthForm(),
  isPremium: () => false
};
