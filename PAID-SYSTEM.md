# CalcuBite monthly subscriptions

1 free scan, then Rs 49/month with an account. The browser and server share `plan.js`. Static prices are checked by tests. Only the server sets the order amount.

Manual renewal is ready through the app badge or expired-pass checkout. ZapUPI QR comes first with Razorpay below. Razorpay auto-debit subscriptions are NOT enabled (no subscription keys). Enabling auto-debit later requires a Razorpay Subscriptions plan, keys and integration.

Each verified payment adds 30 days from the later of server payment confirmation and current expiry. Repeat callbacks or status checks for the same order add nothing. An expired pass returns 402 and prompts renewal.

## Accounts and recovery

Run `supabase/calcubite.sql`, `supabase/scan-security.sql` and then `supabase/auth.sql` before enabling accounts. The users table has RLS and no browser policies. Only the server uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Missing storage fails closed in deployment. Without either setting, local development uses temporary memory.

POST JSON to `/api/auth`. Signup and duplicate signup return the same response. The app then logs in with the supplied credentials. Passwords use scrypt with random per-user salts. Login sets a 30-day signed HttpOnly SameSite Strict cookie using `PASS_SECRET`, Secure in deployment. Logout clears this browser’s cookie. Diary and profile remain on the device, including after logout. Signups do not verify mailbox ownership.

Recovery setup pending until `RESEND_API_KEY` and a verified sender in `AUTH_EMAIL_FROM` are configured. Forgot-password requests return setupPending without delivery config and the UI shows the support email instead of promising a link. Support/duplicate-payment refunds: bytebuildrz@gmail.com. Reset links target the production app and expire in 30 minutes. Only the digest is stored. A successful reset consumes the link and invalidates all prior account sessions. Check Resend delivery separately.

## Launch

1. In the Supabase SQL editor run [supabase/calcubite.sql](supabase/calcubite.sql) once in the target project. It creates three tables, RLS with no browser policies, a unique pending order per device and service-role-only functions for reservation, scan counting and payment settlement. Then run [supabase/scan-security.sql](supabase/scan-security.sql) once before deploying. For upgrades rerun both scripts in order before deploying the new API. Legacy passes lack payment timestamps and get 30 days from migration. Reruns preserve existing expiry dates.
2. Set Vercel server environment variables and redeploy. Use separate credentials and databases for testing and production. Never expose the service role, gateway keys, session secret or password in static files.
   - Set `SUPABASE_URL` to the project origin and `SUPABASE_SERVICE_ROLE_KEY` to its server key.
   - Generate a persistent random `PASS_SECRET` of at least 32 bytes and an independent strong `ADMIN_PASSWORD`.
   - Keep `ARENA_API_KEY` for analysis.
   - Set `ZAPUPI_KEY` and enable QR responses in the merchant dashboard if available.
   - Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and a distinct `RAZORPAY_WEBHOOK_SECRET`.
3. Register the payment callbacks below. Use the same webhook secret for Razorpay's payment_link.paid event. The ZapUPI callback is a hint. Only a matching order-status response can settle it.
   - Razorpay — https://calcubite.vercel.app/api/pay/webhook?gateway=razorpay
   - ZapUPI — https://calcubite.vercel.app/api/pay/webhook?gateway=zapupi
4. Before accepting payments, test both merchant configurations, QR availability, raw signature verification, browser redirects and duplicate delivery on Vercel. Callbacks target the production domain. Change that origin for isolated staging tests.

## Request path

- `auth.js` keeps the anonymous device ID in localStorage. `script.js` adds X-Device-Id and X-Pass-Token without changing the Gemini body. Each accepted analysis request counts before upstream execution, including chat, weekly reports and requests that later fail. Barcode and Open Food Facts lookups bypass the proxy.
- A signed HttpOnly cookie and the database enforce 1 free scan. New orders and passes use the signed-in account UUID in device_id. Only legacy device passes use a signed device and pass token. The database checks the current active ID on every paid request. A 402 prompts guests to create an account or log in before checkout. After payment the waiting tab retries its request. A full page redirect unlocks access but loses the previous in-memory photo.
- POST /api/pay/create requires login (401 with loginRequired for guests) and reserves one order for eight minutes. For early renewal, send the current status response’s expires_at as renewFrom. A stale or omitted value restores active access without creating another order. Each gateway gets at most one stored checkout on that order. ZapUPI uses a screenshot QR when supplied or a validated hosted link. Razorpay uses INR paise. A missing gateway returns 503 with setupPending.
- GET /api/pay/status?order_id=... checks the gateway and repairs missed callbacks. Both paths validate order identity and payment amount. ZapUPI may add up to 99 paise. Settlement locks the order and records the pass ID once. Revenue sums confirmed gross payments in paise. Refunds and duplicate real-world charges require manual reconciliation.
- Razorpay can require a [15-minute minimum](https://razorpay.com/docs/api/payments/payment-links). Its link uses 16 minutes. After eight minutes the UI hides checkout and the server requests cancellation on the next expired status or replacement check. Without a check the provider link may outlive the sheet. A late verified payment still grants access. Switching methods can leave two provider links, so pay only once.

## Operations

Open `/bosshere` directly. The static shell contains no records. The API requires a four-hour signed HttpOnly session. Sign out after use. Grant 30 days using an account UUID from the users table or a legacy device ID. Grant preserves an active term. Extend adds 30 days from expiry or now if expired. Subscribers show renewal dates and status. MRR is active passes × Rs 49, including grants. The account session restores access across devices. Revoke rotates the pass ID and disables it. Old paid callbacks cannot reactivate it. A remaining introductory scan still applies. The dashboard counts accepted requests, including paid requests.

For legacy passes only, treat the device ID as private. Anyone with a copy can restore that device's pass. Clearing browser storage loses access. A new ID, cleared cookies and a different IP can evade the introductory limit. Legacy passes are not automatically migrated. Apply edge rate limits to login, checkout and analysis. In-process limits are per instance. The dashboard reads all rows and is intended for small volumes.

Run `node --test tests/*.test.js` with Node 22+ and use `vercel dev` for local routing. With both Supabase settings absent, local development uses non-durable process memory. Separate function processes may disagree. Missing local PASS_SECRET generates an ephemeral key. Deployed functions fail closed on missing storage or signing configuration. Use a development Supabase project and persistent secret for cross-process tests. Provider references are documented by [ZapUPI](https://zapupi.com/docs) and [Razorpay](https://razorpay.com/docs/api/payments/payment-links/create-standard/).

## Providers and cost

Set keys only in server environments. Missing providers are skipped. With the SQL migration and existing signing and storage settings, Arena alone still works.

1. Google `gemini-3.1-flash-lite` uses generateContent with `x-goog-api-key`. Set `GEMINI_API_KEY_1` through `GEMINI_API_KEY_5` or just `GEMINI_API_KEY`. Numbered keys take priority. Each warm instance rotates keys and skips a rejected or quota-limited key for five minutes.
2. Pollinations `openai/gpt-6-luna` uses `POLLINATIONS_API_KEY` as a bearer token.
3. Arena uses `ARENA_API_KEY`. Its order is `gpt-6-luna`, `gemini-3.8-flash`, `gemini-4-hydrogen`. One attempt per service per scan, each capped at 20 seconds. After Arena fails, that instance advances to the next Arena model for the next fallback. Success resets the order. No automatic browser retries beyond submitting after checkout.

An exact image cache hit costs Rs 0 in model calls. Budget roughly Rs 0 per Gemini free-tier scan while eligible and within quota. Pollinations consumes pollen at the model's current rate. Arena is the last paid fallback. For paid usage, multiply measured image and prompt tokens and output tokens by the account rates and sum across billed attempts. No fixed rupee price is assumed. Database and hosting costs are separate.

Camera and upload photos become JPEG at up to 768 px and quality 0.72. Barcode lookup stays local plus Open Food Facts. The server checks the 1,500,000-byte request limit, one JPEG/PNG/WebP and matching file signature. Signatures do not guarantee decodability. Only the server's food prompt and image reach the model, with 300 output tokens and temperature 0.1 (Arena Luna omits temperature). Items contain names, total grams and confidence. The table supplies approximate nutrition. Unmatched items use 180 kcal per 100 g and carry `estimated:true`. No health score, ingredients or label details are invented.

The separate `/api/nutrition` route shares the same gate and billing limits for typed food, profile advice, diary reviews and meal explanations. The server selects fixed prompts. Follow-up questions select a topic locally. These tools can transmit relevant user data and do not use the image cache.

## Scan controls

- POST `/api/session` with `{deviceId}` for a ten-minute HMAC token bound to the device and IP. Send `X-Session-Token`, `X-Device-Id` and any `X-Pass-Token`. Keep `PASS_SECRET` stable. Rotating it invalidates signatures and changes the hashes. Production assumes direct [Vercel IP headers](https://vercel.com/docs/headers/request-headers). Check forwarding before adding another proxy.
- Session, scan, nutrition and checkout creation check supplied Origin and Referer against HTTPS calcubite.vercel.app and nutriscanai.vercel.app, plus local loopback in development. Missing headers are accepted. These browser checks are a speed bump. Scripts can forge headers and obtain sessions. The gate combines session binding, pass validation or atomic free eligibility, and durable limits.
- Each IP gets 30 session issuances and 60 scan attempts per hour. Paid accounts and devices each get 20 scans per hour and 100 per day. Windows start with first use. One free claim per device and per IP means shared networks can encounter checkout early. Claims count before provider calls, including failed analyses and cache hits. Historical IPs cannot be backfilled.
- For free scans set both `TURNSTILE_SITE_KEY` (public widget) and `TURNSTILE_SECRET_KEY` ([server validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)). Without the secret the challenge is disabled. Configure both production domains in Turnstile.
- The /bosshere pause button persists in calcubite_settings. `SCAN_KILL_SWITCH=1` overrides it. Both return 503 for analysis while leaving payments and admin available. The dashboard shows the latest 100 abuse events with keyed hashes. The existing orders and passes still need device IDs.
- calcubite_scans keeps totals. calcubite_scan_events stores provider, cache hit and hashed device per result. calcubite_scan_cache stores SHA-256 of decoded bytes, provider and result only. Entries expire logically after 30 days. Schedule cleanup of expired cache and counter rows using their millisecond expires fields and set retention for event logs. Keep free IP claims. No image bytes or credentials belong in logs. Apply edge throttling to protect storage from request floods.

## Verification

Run tests with `node --test --test-isolation=none tests/*.test.js`. The original paid concurrency test now uses signed sessions, distinct photo fixtures and a structured provider reply. Coverage includes 401 session rejection, 403 origin and challenge checks, 413 size, 400 image rejection, 429 hourly and daily limits, 402 network reuse, 503 pause, key cooldown, provider order, cache expiry and zero provider calls on hits. Four 60 g samosas yield 605 kcal. Both SQL scripts also ran in disposable PostgreSQL with service-role claims and counter checks. Provider calls and Turnstile were mocked. Verify credentials and the widget on deployment.
