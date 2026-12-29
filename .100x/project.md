# CalcuBite
## Brief
YOUR SLICE (hard part, Astra): proper authentication.
## Goal
Let someone try one meal scan and buy or renew a Rs 49/month pass they can use across browsers.
## Read first
PAID-SYSTEM.md, api/_lib, tests/paid.test.js
## Rules
- Keep accounts server-side.
- Preserve provider order, guards and gateway order.
- Use compact vanilla JS.
## Riskiest unknown
Can a device header restore someone else's account pass?
## Asks
- [x] 1. Owner — signup, login, signed session, logout, limits and generic failures. Exercise API. (evidence: tests/auth.test.js signup, login, cookie and per-IP/email tests)
- [x] 2. Owner — scrypt storage, RLS migration, local fallback and deployment failure. Check schema and configuration. (evidence: supabase/auth.sql reviewed, tests/auth.test.js isolated deployed store rejected read and write, local memory exercised)
- [x] 3. Owner — authenticated checkout and paid scans, anonymous taste. Exercise payment and scan suites. (evidence: tests/paid.test.js mocked gateway, renewal, anonymous and cookie-only scan tests)
- [x] 4. Owner — reset via Resend. Test expiry and replay. (evidence: tests/auth.test.js mocked Resend, concurrent reset and expiry)
- [x] 5. Owner — admin pending, session, subscriber email and hidden route. Check dashboard and routing. (evidence: tests/paid.test.js admin session and email, tests/auth.test.js 404, .100x/browser.cjs pending UI)
- [x] 6. Owner — landing and app authentication, visible plan and logout. Inspect app and metadata. (evidence: tests/auth.test.js metadata and .100x/browser.cjs login, signup, logout, recovery form at 360px)
- [x] 7. Owner — preserve existing tests and scan protections. Run full suite. (evidence: .100x/test.log 50 passed, 0 failed)
- [x] 8. Owner — local handoff with setup instructions and evidence. Review STATE and docs. (evidence: PAID-SYSTEM.md and .100x/STATE.md)
- [x] 9. Product — block account ID impersonation. Test status from another browser. (evidence: tests/paid.test.js account ID alone returns paid false)
- [x] 10. Product — invalidate old sessions after recovery. Replay old cookie. (evidence: tests/auth.test.js cookie rejected after password reset)
- [x] 11. Product — stranger can continue from exhausted taste through signup on mobile. Luna and judge browser check. (evidence: .100x/browser.cjs at 360px with synthetic 402 reached signup then checkout, reload and logout passed. Independent judge pending)
- [x] 12. Luna — apply the Ascent direction across landing, scan, auth and checkout; keep price and account path clear; support dark mode, reduced motion, keyboard focus and 44px controls. (evidence: shared Ascent tokens restored in ascent.css; app.html/account.js and paid.js themed; index.html pricing copy corrected; bosshere.html aligned; full suite 50/50. Screenshot audit was attempted but Chromium exits with SIGTRAP in this environment, so no visual screenshot claim.)
## Scope
Web account access only. Diary and profile remain local.
## Test material
Synthetic accounts and mocked gateways in tests.
## Do not
No push, deploy, environment changes, payments or secrets in output.
## Assumptions
Juice blocked by balance -$0.49. No use. Native apps outside scope.
## Must not break
Signed scan binding, origin, quotas, payload cap, kill switch and 60 second function cap.
## Properties
- State includes device taste, account session and current pass.
- Login starts a session and logout clears the cookie.
- Only signed-in users create orders.
- Reset consumes one hash atomically and rotates session version.
- Anonymous device gets one taste subject to IP.
- A verified payment unlocks scans when storage and providers respond.
## Moment
Sign in on another device and scan with the same pass.
## Judge focus
Could a stranger use this today with nobody to help? What would they get stuck on?
Can logout or reset leave a reusable account pass behind?
## Stack and run
Vanilla JS, Vercel functions, Supabase REST. node --test --test-isolation=none tests/*.test.js
## Modifiers
Mode: cook
Grind: yes
## Pre-flight
Astra builds eight owner asks and three product checks. Luna polishes before judge.

## Round 2 (29 Dec 2026, owner: "It can be much more better bro")
- [x] R2-1 Owner — hard critique top10 vs BetterCal/HealthifyMe/MyFitnessPal public UX patterns, .100x/round2-critique.md
- [x] R2-2 Owner — bolder landing hero, real food photo, delight, no empty cream waste
- [x] R2-3 Owner — scan/result micro-interactions, item cards not bare rows, transitions
- [x] R2-4 Owner — honest Rs49/month value framing, no fake deadline/strikethrough/unlimited
- [x] R2-5 Owner — onboarding targets, diary streaks/weekly insight, better empty states
- [x] R2-6 Owner — a11y 44px/contrast/reduced-motion, 390+360 light+dark screenshots round2-*
- [x] R2-7 Product — tests 51/51, backend/auth/payment/scan chain untouched, cache >v23
- [x] R2-8 Product — push main, live calcubite.vercel.app new UI, /admin 404, /bosshere gated
Judge focus round2: Could a stranger use this today with nobody to help? Does it feel delightful vs plain? Any fake claim?

Round2 evidence: critique .100x/round2-critique.md, 52 shots round2-*, tests 51/51, judge round6 green, push c8476cb, live v24 Your plate, /admin 404, /bosshere gated password.
