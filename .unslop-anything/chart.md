# Chart

Stack: plain HTML/CSS/vanilla JS, no framework, no build step. Vercel serverless proxy (api/gemini.js), PWA (manifest + service worker).
Platforms: web, mobile-first. Users are mostly on Android phones, one-handed, arriving from X.
Visits: on

## Top tasks
1. Scan a food photo and understand the result in seconds (app.html, scan workspace)
2. Log it to the diary (Add to Diary, today strip)
3. Share it (share card, Post on X)

## Users and context
Indian users, mostly Android phones, one-handed, often mid-meal. First run must pay off before any form; returning users want today's totals and the scan button, nothing else in the way.

## Brand
- Color: cream paper #FFF8E8, white #FFFDF6, lime #D7FE3F, lavender #CBB7FF, magenta #E854B6, ink #171717, soft green #E6F3EA (ascent.css). Dark theme is a real palette (#1F201B / #292A25), not an inversion.
- Type: Inter 400–900, plus Courier New mono for eyebrows and the rotated stamp.
- Keep: the Ascent look — hard 2px ink borders, hard offset shadows, lime rail, magenta primary buttons, lavender highlights, mono tracked-caps eyebrows, rotated stamp. It is the product's identity, not a template default.
- Logo: 6233209994745069536_120.jpg. OG image: og-image.jpg 1200x630.
- Canonical domain: https://nutriscanai.vercel.app

## Accepted
- tracked-caps-label: mono tracked-caps eyebrows ("YOUR DAILY WORKSPACE", "01 / SCAN · SNAP · SEARCH") and the rotated stamp are the Ascent brand, not default section labels.
- icon-tile: landing feature icons are hard lime/lavender squares with 2px ink borders per the Ascent brand, not tinted default squares.
- gradient-text (style.css): verified dead in the live screens — the only h1 in the app computes to ink with no background (ascent.css overrides it), and .hero-content / .section-header / .auth-logo selectors have no matching markup. Do not re-flag.
- invented-stat 70%: the landing preview ring is labelled EXAMPLE and shows a mock day, not a claim. Do not re-flag unless the EXAMPLE tag is removed.
- AI estimates are labelled as estimates and Open Food Facts data as community data. That honesty is the brand; keep it.

## Off limits
- Frequently used controls: scan buttons, mode toggle, rail/bottom nav, Add to Diary, Share / Post on X. Do not move, remove, or redefine them.
- Navigation structure, business logic, data flow, analytics. No new dependencies.
- "Unlimited" scans is NOT accepted: Gemini quota caps scans in practice, so no user-facing copy may claim unlimited. Flag it wherever it appears.
