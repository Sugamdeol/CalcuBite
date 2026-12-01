/* ============================================================
   CalcuBite — viral.js (Agent 06 patch, drop-in)
   Share card v2 (1080x1350 + 1080x1080, QR, photo, streak strip),
   one-tap X share, streak engine, no-login referral.
   Vanilla JS, no dependencies. Uses window.cb.storage / localDate
   already present in core.js. Does NOT replace diary.js —
   wire it per PATCH-NOTES.md, then swap shareResultCard's body
   for shareCardV2() when ready.
   ============================================================ */
(function (root) {
  'use strict';

  var APP_URL = 'https://calcubite.vercel.app';
  var STREAK_KEY = 'cb_streak_days';
  var REF_KEY = 'cb_ref_code';
  var REFERRED_KEY = 'cb_referred_by';
  var SHARE_COUNT_KEY = 'cb_share_count';

  /* ---------- small helpers ---------- */
  function store() { return (root.cb && root.cb.storage) || null; }
  function get(key) { try { var s = store(); return s ? s.get(key) : root.localStorage.getItem(key); } catch (e) { return null; } }
  function set(key, val) { try { var s = store(); if (s) return s.set(key, String(val)); root.localStorage.setItem(key, String(val)); return true; } catch (e) { return false; } }
  function todayStr(offset) {
    if (root.cb) return root.cb.localDate(offset || 0);
    var d = new Date(); d.setDate(d.getDate() + (offset || 0));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function num(v) {
    if (root.cb) return root.cb.number(v);
    if (v == null || v === '') return null;
    var m = String(v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    var n = m ? Number(m[0]) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  function esc(s) { return String(s == null ? '' : s); }
  function slug(s) { return String(s || 'food').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'food'; }
  function toast(msg) { if (root.cbToast) root.cbToast(msg); }

  function currentAnalysis() {
    return root.analysisData || (typeof analysisData !== 'undefined' ? analysisData : null);
  }
  function analysisName(data) {
    var meta = data.productMeta || {};
    if (meta.name) return meta.name;
    if (data.foodIdentification && data.foodIdentification.mainItems) return data.foodIdentification.mainItems[0];
    return 'Scanned food';
  }
  function analysisBasis(data) {
    if (root.cbPresentation && root.cbPresentation.analysisBasis) return root.cbPresentation.analysisBasis(data);
    return 'AI estimate. Check the portion before logging.';
  }

  /* ---------- referral (no login) ---------- */
  var REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
  function getRefCode() {
    var code = get(REF_KEY);
    if (code && /^CB-[A-Z2-9]{4}$/.test(code)) return code;
    var out = 'CB-';
    var buf = new Uint32Array(4);
    (root.crypto || {}).getRandomValues ? root.crypto.getRandomValues(buf)
      : buf.forEach(function (_, i) { buf[i] = Math.floor(Math.random() * 4294967296); });
    for (var i = 0; i < 4; i++) out += REF_ALPHABET[buf[i] % REF_ALPHABET.length];
    set(REF_KEY, out);
    return out;
  }
  // Read ?ref= on landing, remember who invited this device (one-time banner in app).
  function readRefParam() {
    try {
      var q = new URLSearchParams(root.location.search);
      var ref = q.get('ref');
      if (ref && /^CB-[A-Z2-9]{4}$/i.test(ref) && ref.toUpperCase() !== getRefCode()) {
        if (!get(REFERRED_KEY)) set(REFERRED_KEY, ref.toUpperCase());
        return ref.toUpperCase();
      }
    } catch (e) { /* ignore */ }
    return get(REFERRED_KEY);
  }
  function referralLink(medium) {
    var u = APP_URL + '/?ref=' + getRefCode() + '&utm_source=x&utm_medium=' + (medium || 'share');
    return u;
  }

  /* ---------- share text (verdict-driven) ---------- */
  // kind: 'shock' | 'win' | 'duel' | 'streak' | 'chai' | 'friend' | 'generic'
  function buildShareText(kind, data, extra) {
    extra = extra || {};
    var name = data ? analysisName(data) : 'this food';
    var score = data ? num(data.rating) : null;
    var kcal = data ? num((data.nutritionEstimate || {}).calories) : null;
    var kcalStr = kcal == null ? '?' : Math.round(kcal).toLocaleString('en-IN');
    var url = referralLink('share');
    var map = {
      shock: 'I thought 1 ' + name + ' was a "light snack". CalcuBite says ~' + kcalStr + ' kcal and ' + score + '/10. My evening snack was a whole meal. Scan your food free, no login: ' + url + ' #CalcuBite',
      win: name + ' scored ' + score + '/10 on CalcuBite and I finally have proof my plate is elite. ' + kcalStr + ' kcal, scanned in 3 seconds. Try your plate: ' + url + ' #CalcuBite #RateMyThali',
      duel: 'I scanned two plates on CalcuBite — one scored ' + score + '/10, the other did not come close. Free, no login. Which one do you think won? ' + url + ' #CalcuBite',
      streak: 'Day ' + (extra.days || '?') + ' of scanning everything I eat with CalcuBite. No login, no ads, just the truth about my food. Join the streak: ' + url + ' #CalcuBite',
      chai: 'Your daily chai with sugar is ~' + kcalStr + ' kcal. Two cups a day = a whole extra meal every week. I checked mine on CalcuBite (free, no login): ' + url + ' #CalcuBite',
      friend: 'I scanned my ' + name + ' — ' + score + '/10, ' + kcalStr + ' kcal. Scan yours and beat my score. Free, no login: ' + url + ' #CalcuBite'
    };
    if (!data || kind === 'generic') return 'Snap your food, know what\'s really in it. CalcuBite AI — free, no login, no ads: ' + APP_URL + ' #CalcuBite';
    // Auto-pick when no kind given: low score = shock, high score = win.
    if (!kind) kind = (score != null && score < 5) ? 'shock' : 'win';
    return map[kind] || map.win;
  }
  function shareTextFor(data) {
    // Default entry point: let the score pick the template.
    return buildShareText(null, data);
  }

  /* ---------- one-tap X share ---------- */
  function xIntentUrl(text, url, hashtags) {
    var p = new URLSearchParams({
      text: text,
      url: url || referralLink('share'),
      hashtags: hashtags || 'CalcuBite'
    });
    return 'https://twitter.com/intent/tweet?' + p.toString();
  }
  // Opens X intent in a new tab. NOTE: intent cannot attach an image —
  // use shareCardV2() first (mobile share sheet CAN attach the PNG to X).
  function shareToX(kind, hashtags) {
    var data = currentAnalysis();
    var text = buildShareText(kind, data);
    var url = xIntentUrl(text, referralLink('share'), hashtags);
    root.open(url, '_blank', 'noopener');
    return url;
  }
  async function copyShareText(kind) {
    var text = buildShareText(kind, currentAnalysis());
    try {
      await navigator.clipboard.writeText(text);
      toast('Caption copied — paste it on X');
    } catch (e) {
      // Clipboard blocked (insecure context): show it so the user can copy manually.
      root.prompt('Copy your X caption:', text);
    }
    return text;
  }

  /* ---------- streak engine (localStorage, from diary + scans) ---------- */
  function loadStreakDays() {
    try { var d = JSON.parse(get(STREAK_KEY) || '[]'); return Array.isArray(d) ? d : []; }
    catch (e) { return []; }
  }
  function saveStreakDays(days) { set(STREAK_KEY, JSON.stringify(days.slice(-365))); }
  // Call once per successful analysis. Also counts diary days (see below).
  function recordScanDay(dateStr) {
    var days = loadStreakDays();
    var d = dateStr || todayStr(0);
    if (days.indexOf(d) === -1) { days.push(d); days.sort(); saveStreakDays(days); }
    return computeStreak(days);
  }
  // Diary days count too: merge cb_diary day keys that have entries.
  function allActiveDays() {
    var days = loadStreakDays();
    try {
      var diary = JSON.parse(get('cb_diary') || '{}');
      Object.keys(diary.days || {}).forEach(function (k) {
        if (diary.days[k] && Array.isArray(diary.days[k].entries) && diary.days[k].entries.length > 0 && days.indexOf(k) === -1) days.push(k);
      });
    } catch (e) { /* corrupted diary: ignore */ }
    return days.sort();
  }
  // Pure: consecutive days ending today, or yesterday if today is not logged yet.
  function computeStreak(days) {
    var set = {};
    (days || []).forEach(function (d) { set[d] = true; });
    function has(offset) { return !!set[todayStr(offset)]; }
    var current = 0, cursor = has(0) ? 0 : (has(-1) ? -1 : null);
    if (cursor === null) return { current: 0, best: bestStreak(days) };
    while (has(cursor)) { current++; cursor--; }
    return { current: current, best: Math.max(current, bestStreak(days)) };
  }
  function bestStreak(days) {
    var sorted = (days || []).slice().sort();
    var best = 0, run = 0, prev = null;
    sorted.forEach(function (d) {
      if (prev) {
        var diff = (new Date(d + 'T12:00:00') - new Date(prev + 'T12:00:00')) / 86400000;
        run = (diff === 1) ? run + 1 : 1;
      } else run = 1;
      if (run > best) best = run;
      prev = d;
    });
    return best;
  }
  function streakMilestone(n) {
    if (n >= 30) return '30-day food detective';
    if (n >= 14) return 'Two-week truth-teller';
    if (n >= 7) return 'One full week';
    if (n >= 3) return 'Getting curious';
    return null;
  }

  /* ---------- share card v2 (canvas) ---------- */
  function loadImage(src, timeoutMs) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, timeoutMs || 4000);
      img.onload = function () { if (!done) { done = true; clearTimeout(timer); resolve(img); } };
      img.onerror = function () { if (!done) { done = true; clearTimeout(timer); resolve(null); } };
      img.src = src;
    });
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function wrapText(ctx, text, x, y, maxW, lineH, maxLines) {
    var words = String(text).split(' '), line = '', lines = 0;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y); y += lineH; line = words[i]; lines++;
        if (lines >= (maxLines || 2) - 1) { ctx.fillText(line + '…', x, y); return; }
      } else line = test;
    }
    ctx.fillText(line, x, y);
  }
  function scoreColor(score) { return score == null ? '#CBB7FF' : score >= 7 ? '#D7FE3F' : score >= 4 ? '#FACC15' : '#F87171'; }
  function drawCover(ctx, img, x, y, w, h) {
    var s = Math.max(w / img.width, h / img.height);
    var dw = img.width * s, dh = img.height * s;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); ctx.restore();
  }

  // opts: {square:boolean, photoSrc:string|null, headline:string|null}
  async function drawCardV2(data, opts) {
    opts = opts || {};
    var W = 1080, H = opts.square ? 1080 : 1350;
    var photoH = opts.square ? 520 : 620;
    var meta = data.productMeta || {};
    var ne = data.nutritionEstimate || {};
    var name = analysisName(data);
    var score = num(data.rating);
    var streak = computeStreak(allActiveDays());
    var link = referralLink('card');
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var ctx = c.getContext('2d');

    // Background
    ctx.fillStyle = '#FFF8E8'; ctx.fillRect(0, 0, W, H);

    // Photo (scanned food) or lavender fallback band
    var photo = opts.photoSrc ? await loadImage(opts.photoSrc) : null;
    if (photo) drawCover(ctx, photo, 0, 0, W, photoH);
    else { ctx.fillStyle = '#CBB7FF'; ctx.fillRect(0, 0, W, photoH); }
    // gradient for legibility at photo bottom
    var grad = ctx.createLinearGradient(0, photoH - 120, 0, photoH);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = grad; ctx.fillRect(0, photoH - 120, W, 120);

    // Score circle (overlaps photo bottom-left)
    var cy = photoH - 10, cx = 130;
    ctx.beginPath(); ctx.arc(cx, cy, 92, 0, Math.PI * 2);
    ctx.fillStyle = scoreColor(score); ctx.fill();
    ctx.lineWidth = 4; ctx.strokeStyle = '#141414'; ctx.stroke();
    ctx.fillStyle = '#141414'; ctx.textAlign = 'center';
    ctx.font = '900 76px Inter, Arial, sans-serif';
    ctx.fillText(score == null ? '?' : String(score), cx, cy + 12);
    ctx.font = '600 24px Inter, Arial, sans-serif';
    ctx.fillText('/ 10', cx, cy + 58);
    ctx.textAlign = 'left';

    // Headline (streak headline overrides food name when requested)
    var y = photoH + 90;
    ctx.fillStyle = '#141414'; ctx.font = '800 58px Inter, Arial, sans-serif';
    if (opts.headline) wrapText(ctx, opts.headline, 60, y, W - 120, 68, 2);
    else wrapText(ctx, name, 60, y, W - 120, 68, 2);
    y += 150;
    ctx.fillStyle = '#525252'; ctx.font = '500 30px Inter, Arial, sans-serif';
    var verdict = score == null ? 'Scanned with CalcuBite AI' :
      score >= 7 ? 'Higher app score — a solid pick.' :
      score >= 4 ? 'Middle app score — fine in a portion.' :
      'Lower app score — tasty, but heavy.';
    ctx.fillText(verdict, 60, y);
    if (meta.brand) { ctx.fillText(meta.brand, 60, y + 44); y += 44; }
    y += 30;

    // Macro tiles (4 across; "—" when missing, never invented)
    var tiles = [
      ['Energy', ne.calories != null ? String(ne.calories) : '—'],
      ['Protein', ne.protein != null ? num(ne.protein) + 'g' : '—'],
      ['Carbs', ne.carbs != null ? num(ne.carbs) + 'g' : '—'],
      ['Fat', ne.fat != null ? num(ne.fat) + 'g' : '—']
    ];
    var tw = (W - 120 - 3 * 20) / 4, th = 120;
    tiles.forEach(function (t, i) {
      var x = 60 + i * (tw + 20);
      ctx.fillStyle = '#FFFDF6'; ctx.strokeStyle = '#D8D4C8'; ctx.lineWidth = 2;
      roundRect(ctx, x, y, tw, th, 10); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#525252'; ctx.font = '600 22px Inter, Arial, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(t[0], x + tw / 2, y + 38);
      ctx.fillStyle = '#141414'; ctx.font = '800 34px Inter, Arial, sans-serif';
      ctx.fillText(t[1], x + tw / 2, y + 88);
      ctx.textAlign = 'left';
    });
    y += th + 36;
    ctx.fillStyle = '#525252'; ctx.font = '500 26px Inter, Arial, sans-serif';
    ctx.fillText(analysisBasis(data), 60, y);
    y += 52;

    // Streak strip (only when streak >= 2 — never show "Day 0/1")
    if (streak.current >= 2) {
      ctx.fillStyle = '#141414';
      roundRect(ctx, 60, y, W - 120, 64, 10); ctx.fill();
      ctx.fillStyle = '#D7FE3F'; ctx.font = '700 30px Inter, Arial, sans-serif';
      var ms = streakMilestone(streak.current);
      ctx.fillText('🔥 ' + streak.current + '-day scan streak' + (ms ? ' · ' + ms : '') + ' — scan yours →', 84, y + 41);
      y += 64 + 28;
    }

    // Footer: brand + URL + QR (QR fails soft to plain URL text)
    var fy = H - 130;
    ctx.fillStyle = '#141414'; ctx.fillRect(0, fy, W, 130);
    ctx.fillStyle = '#FFF8E8'; ctx.font = '800 34px Inter, Arial, sans-serif';
    ctx.fillText('CalcuBite AI', 60, fy + 52);
    ctx.font = '500 26px Inter, Arial, sans-serif';
    ctx.fillText('calcubite.vercel.app · Free, no login', 60, fy + 92);
    ctx.fillStyle = '#CBB7FF'; ctx.font = '500 22px Inter, Arial, sans-serif';
    ctx.fillText('AI estimate, not medical advice', 60, fy + 118);
    var qr = await loadImage('https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=4&data=' + encodeURIComponent(link));
    if (qr) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(W - 160, fy + 12, 106, 106); ctx.drawImage(qr, W - 154, fy + 18, 94, 94); }
    else { ctx.fillStyle = '#D7FE3F'; ctx.font = '700 24px Inter, Arial, sans-serif'; ctx.fillText('Scan me →', W - 200, fy + 66); }

    var blob = await new Promise(function (r) { c.toBlob(r, 'image/png'); });
    return { blob: blob, canvas: c, name: name, score: score, streak: streak, link: link };
  }

  async function shareCardV2(opts) {
    var data = currentAnalysis();
    if (!data) { toast('Analyze a food first'); return null; }
    // Photo: prefer the scanned image if the app kept one on the canvas/data.
    var photoSrc = (opts && opts.photoSrc) || data.photoDataUrl || null;
    var out = await drawCardV2(data, { square: !!(opts && opts.square), photoSrc: photoSrc, headline: opts && opts.headline });
    var fileName = 'calcubite-' + slug(out.name) + '-' + (out.score == null ? 'na' : out.score) + '.png';
    var file = new File([out.blob], fileName, { type: 'image/png' });
    try {
      var n = parseInt(get(SHARE_COUNT_KEY) || '0', 10) || 0;
      set(SHARE_COUNT_KEY, String(n + 1));
    } catch (e) { /* ignore */ }
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'CalcuBite analysis', text: buildShareText(null, data) });
        return out;
      } catch (e) { if (e.name === 'AbortError') return out; /* fall through to download */ }
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(out.blob);
    a.download = fileName;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    toast('Card downloaded — attach it to your X post ✓');
    return out;
  }

  // Streak milestone card: same canvas, streak headline, no food needed.
  async function shareStreakCard() {
    var streak = computeStreak(allActiveDays());
    if (streak.current < 2) { toast('Scan 2 days in a row to share your streak'); return null; }
    var data = currentAnalysis() || { rating: null, nutritionEstimate: {}, productMeta: {} };
    return shareCardV2({ headline: '🔥 ' + streak.current + '-DAY STREAK', photoSrc: null });
  }

  /* ---------- public API ---------- */
  root.cbViral = {
    APP_URL: APP_URL,
    getRefCode: getRefCode, readRefParam: readRefParam, referralLink: referralLink,
    buildShareText: buildShareText, shareTextFor: shareTextFor,
    xIntentUrl: xIntentUrl, shareToX: shareToX, copyShareText: copyShareText,
    recordScanDay: recordScanDay, computeStreak: computeStreak, bestStreak: bestStreak,
    allActiveDays: allActiveDays, streakMilestone: streakMilestone,
    drawCardV2: drawCardV2, shareCardV2: shareCardV2, shareStreakCard: shareStreakCard
  };
  if (typeof module !== 'undefined') module.exports = root.cbViral;
})(typeof window !== 'undefined' ? window : globalThis);
