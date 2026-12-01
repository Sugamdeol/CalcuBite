# CalcuBite

**Know what's really in your food.** Look up a packaged food, estimate a
home-cooked meal, and log the portion you ate — with calories and macros in
one daily food diary.

🌐 **Live:** [calcubite.vercel.app](https://calcubite.vercel.app)

Free. No account, no ads, no paywall. Open the app and start with your next
meal. Try a sample with no photo: `/app.html?demo=dal`.

## What it does

- **AI meal photo analysis** — snap your plate and get an estimated
  breakdown: calories, protein, carbs, fat, plus a health rating and
  ingredient notes. Meal-photo mode is the default.
- **Barcode scanner** — scan a packaged food and look it up in
  [Open Food Facts](https://world.openfoodfacts.org). Shows
  community-contributed nutrition data and Nutri-Score / NOVA grades where
  available. Compare it with the label on your pack.
- **Label mode** — photograph a packaged food's nutrition label and get the
  numbers read back with an explanation.
- **Text and voice search** — type "2 chapatis and dal", search packaged
  products by name, or use one-tap voice search.
- **Conversational follow-ups** — ask questions about a food you just
  scanned, in plain language.
- **Personal food diary** — log meals to breakfast, lunch, dinner or snacks,
  adjust the portion, and watch daily calories and macros add up.
- **Daily goals** — set a profile and get estimated calorie and macro
  targets as a starting point.
- **Weekly AI report** — a 7-day trend chart plus an AI-written summary of
  your eating patterns, shareable as a card.
- **Shareable result cards** — a 1080x1350 card with your food photo,
  score and macros, a link and QR back to the app, plus one-tap X share
  and local scan streaks (`viral.js`).
- **Installable PWA** — add it to your home screen. Your saved diary is
  on your device; the app shell is cached by a service worker.

## Screenshots

Take these from the live app at 390 px wide, light and dark mode.
Do not use generated mockups. (Screenshots not yet added.)

## How it works

1. **Barcode** — the barcode is decoded on your device (ZXing) and looked
   up in Open Food Facts. No account, no key.
2. **Photo or label** — the image is sent to a small serverless function
   (`api/gemini.js`), which calls Gemini models through Arena with the key
   kept on the server. The key is never in the client code. The proxy enforces
   server-side JSON mode, clamps tokens/temperature, caps bodies at
   4 MB, and has a best-effort per-IP limit.
3. **Diary** — everything you log is stored on your device
   (localStorage). There is no cloud sync at launch and no login.

AI results are labelled as AI estimates; Open Food Facts results are
labelled as community data. The app never presents one as the other, and it
never invents numbers for missing data — missing values stay missing.

## Tech stack

- **Vanilla JavaScript** · HTML · CSS (no framework, no build step)
- **AI:** GPT-6 Luna via Arena through the Vercel serverless function `api/gemini.js`
  (models tried in order: `gpt-6-luna`, `gemini-3.8-flash`, `gemini-4-hydrogen`; 42-second overall deadline)
- **Food database:** [Open Food Facts](https://world.openfoodfacts.org)
  (free, no key)
- **Barcode:** ZXing (`vendor/zxing.min.js`)
- **Charts:** Chart.js (CDN)
- **Storage:** local-only on device (localStorage). No account, no
  cloud sync, no tracking SDKs.
- **PWA:** `manifest.json` + service worker (`sw.js`), TWA asset links in
  `.well-known/assetlinks.json`
- **Hosting:** Vercel

## Getting started

```bash
git clone https://github.com/Sugamdeol/CalcuBite.git
cd CalcuBite
```

### Run it locally (database search only)

```bash
python -m http.server 8080
```

Open `http://localhost:8080`. Barcode lookup, text/voice search, diary,
goals and the weekly chart all work. **AI photo and label analysis will not
work on a plain static server** — it needs the serverless function below.

### Run the full app (with AI)

Deploy to Vercel, or run `vercel dev`, with the environment variable:

```
ARENA_API_KEY=<your Arena API key>
```

Without `ARENA_API_KEY` the AI endpoint answers 503 and the app falls back to
food-database search. The key stays on the server; never put it in client
JavaScript.

### Install as an app

Open the live site in Chrome or Safari and use "Add to Home Screen" /
"Install app". The manifest is `manifest.json`; icons are
`app-icon-192.png` and `app-icon-512.png`.

## Project layout

```
CalcuBite/
├── index.html          # Landing page
├── app.html            # The app
├── script.js           # Photo / label analysis, chat, results
├── off.js              # Barcode + Open Food Facts + voice search
├── diary.js            # Food diary, goals, weekly report, share card
├── viral.js            # Share card v2, X share, streaks, referral
├── auth.js             # Anonymous device identity, local profile
├── core.js             # Shared helpers (escaping, storage, toasts)
├── presentation.js     # Result cards and charts
├── onboarding.js       # First-run profile setup (deferred to first result)
├── workspace.js        # App workspace / navigation
├── api/gemini.js       # Vercel serverless Arena proxy (ARENA_API_KEY)
├── sw.js               # Service worker
├── manifest.json       # PWA manifest
├── vendor/zxing.min.js # Barcode decoding
└── tests/              # Node tests (node --test tests/*.test.js)
```

## Tests

```bash
node --test tests/*.test.js
```

## Privacy

- No account, no email, no tracking SDKs, no ads.
- Your diary, profile, goals and history live on your device only.
  Cloud sync is off at launch. There is no login and nothing that
  identifies you.
- Food photos sent for AI analysis go to Gemini models via Arena through
  the serverless function. Barcode lookups go to Open Food Facts.
- To erase everything on this device, clear the site's storage in your
  browser (or run `cbDeleteAllLocalData()` in the console — it wipes the
  local CalcuBite keys and reloads).

## Disclaimer

CalcuBite gives **estimates, not medical advice**. AI nutrition values are
approximations based on a photo or description, portion sizes are
approximations, and Open Food Facts data is contributed by its community —
check the label on your pack. If you have a medical condition, are pregnant,
or need a diet for a health reason, talk to a doctor or a registered
dietitian. Do not use CalcuBite to diagnose, treat, or manage any illness.

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes (keep copy honest: no invented stats, no fake
   screenshots, label every AI estimate as an estimate)
4. Submit a pull request

## License

This project is licensed under the [MIT License](LICENSE).

---

Built by [Sugam Deol](https://github.com/SugamDeol) · Product data from
[Open Food Facts](https://world.openfoodfacts.org)
