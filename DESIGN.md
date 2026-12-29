---
name: CalcuBite
description: Mobile meal estimates and an on-device diary
colors:
  paper: '#f2f2f7'
  surface: '#fff'
  ink: '#151517'
  muted: '#626267'
  accent: '#106d32'
  activity: '#34c759'
  line: '#c9c9ce'
  wash: '#e5e5ea'
  raised: '#fff'
  shade: '#0007'
  button-text: '#fff'
  paper-dark: '#000'
  surface-dark: '#1c1c1e'
  ink-dark: '#fff'
  muted-dark: '#adadb5'
  accent-dark: '#46d86a'
  activity-dark: '#30d158'
  line-dark: '#49494d'
  wash-dark: '#2c2c2e'
  raised-dark: '#48484a'
  button-text-dark: '#000'
typography:
  title:
    fontFamily: -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif
    fontSize: 34px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: -0.035em
  body:
    fontFamily: -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif
    fontSize: 17px
    fontWeight: 400
    lineHeight: 1.47
    letterSpacing: 0em
  caption:
    fontFamily: -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.47
    letterSpacing: 0em
rounded:
  control: 14px
  card: 16px
  sheet: 24px
spacing:
  s1: 4px
  s2: 8px
  s3: 12px
  s4: 16px
  s6: 24px
  s8: 32px
components:
  button-primary:
    textColor: '{colors.button-text}'
    rounded: '{rounded.control}'
    padding: 8px 12px
    height: 50px
    backgroundColor: '{colors.accent}'
    width: 100%
  button-secondary:
    textColor: '{colors.accent}'
    rounded: '{rounded.control}'
    padding: 8px 12px
    height: 44px
  portion:
    width: 100%
  group:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.ink}'
    rounded: '{rounded.card}'
    padding: 16px
  segment:
    backgroundColor: '{colors.raised}'
    textColor: '{colors.ink}'
---

## Overview

CalcuBite helps people check a meal estimate before saving it. The Apple Health influence shows in the left-aligned titles, inset groups and green activity ring.

Keep the calories and serving controls in view together. A change in portion updates the numbers immediately so someone holding a phone at lunch can compare servings.

## Colors

Use the light tokens on grouped gray and the dark variants on black. In dark mode, surface groups become charcoal and selected segments use raised gray. The admin page stays light. Reserve activity green for the ring and bars. Use accent green for text, active tabs and filled actions, with white button labels in light mode and black labels in dark mode. Pair each bar with its nutrient name and value.

## Typography

Use the system sans stack and tabular numerals. The landing headline grows from 42px to 60px at 800px. Keep app titles compact and use muted captions for units, target context and sources.

## Layout

On phones, place the sample photo beside the estimate, then show the weight slider and free scan action. At 800px the landing layout expands. Scan centers a labeled example plate above the mode selector and camera action. Search has its own tab. Reserve 76px plus the bottom safe area for the fixed tab bar and keep focused controls clear of it.

## Elevation & Depth

Separate inset rows with 0.5px lines. Give only the selected segment a small shadow. The tab bar uses a 90% surface tint and 18px backdrop blur. Dim the page behind decision sheets.

## Shapes

Use 16px corners for groups, 14px for actions and 24px upper corners with a grabber for mobile sheets. Keep touch targets at least 44px and primary actions at least 50px high. Use inline stroke icons and a 3px accent focus outline with 3px offset.

## Components

- The landing example scales the [FSSAI Oil Board example](https://ebaalnidan.ncpcr.gov.in/public/viewPdf/1751980271686d18ef6ef80_reg-sugar-and-oil-board.pdf#page=5) of 362 kcal per 100 g of samosa. The protein example assumes 5 g per 100 g. The existing generated samosa image in `plate.webp` and the embedded landing example illustrate the food. Its pictured weight is unknown. The preview never saves.
- The camera shows a live feed. During analysis show one live status and Cancel. The server provides no stage timing.
- Pair the calorie ring with three aligned macro rows. Half, Full, 1.5× and the slider scale the original scan as one draft. Show item calorie shares only when supplied. Add to diary saves the reviewed draft locally.
- Diary shows daily progress and streaks. Dashboard opens on the week. Average logged days and show a chart from two logged days. Profile holds sign-in, personal targets and the pass.
- Offer one free scan per device and network, then Rs 49 for 30 days with manual renewal. Accounts carry passes. Diaries stay on the device. Place ZapUPI above Razorpay. Preserve pending payments through network failures and keep verification and support available.

## Do's and Don'ts

Show final numbers immediately. Let the ring settle once in 300ms and skip the entrance on adjustments. Respect reduced motion. Avoid simulated progress, countdowns, automatic renewal claims and promises of unlimited scans. Keep recipe and serving uncertainty visible.
