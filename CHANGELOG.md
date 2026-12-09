# Changelog

All notable changes to BAC Weather. The version shown in the app (footer and Settings) comes from `version.js`.

## 1.8.1 — 2026-12-09
- Chart legends and tooltips: every swatch is now a clean, solid rounded square in the series colour. Dashed lines (gusts, 10-year averages) and shaded areas used to draw as blotchy boxes.
- Fixed: the 16-Day charts went blank when the forecast's last day had no data (missing values now show as a gap).
- Fixed: weather icons on charts could fail to appear, and an error was logged, when switching tabs quickly while icons were still loading.

## 1.8.0 — 2026-12-08
- The Now and Hourly tabs are combined into one quick-check Now screen: current conditions and spray status, then an hour-by-hour strip for the next 48 hours (swipe sideways), a 7-day list and a days 8–14 list.
- Hour strip: time, weather icon, temperature, chance of rain and amount, wind, and a coloured spray-rating bar. Day list: weather icon, chance of rain and amount, wind and gusts, and a low-to-high temperature bar. Tap any hour or day for full details.
- Each section has a List / Graph switch, remembered on the device. Graph shows the charts (the old Hourly tab's charts, with 48 h / 7 days / 15 days).
- The bottom bar drops from 8 tabs to 7.

## 1.7.1 — 2026-12-04
- New app icon: "Bohn Ag" inside a cloud outline, white on black. The small brand tile in the header uses the same cloud.

## 1.7.0 — 2026-12-03
- New weather icons: one consistent drawn set (sun, moon, cloud, rain, snow, storm and more) replaces emoji in the Now card, charts and day details, so they look the same on every phone and computer.
- Cleaner, more polished look: brand tile in the header matching the app icon, larger location name with a dropdown arrow, soft card shadows, tinted current-conditions card (day or night), small-caps labels on stat tiles, a spray-status card coloured by its rating, alert chips with a warning icon, and a pill behind the active tab.
- Fixed: data tables (Season and Crop tabs) were missing their styling because of a stray CSS rule.

## 1.6.0 — 2026-12-03
- New "Hail risk" map layer: the app scans every radar frame from the last 3 hours and marks the most intense storm cores (50+, 100+ and 200+ mm/h, roughly 50, 55 and 60 dBZ) as hail possible, likely, or large hail likely. It rescans when you pan or zoom.
- Saved fields under a storm core are remembered on the phone for 14 days, so you can see which fields to scout after the radar window has passed. A field is only checked while it's in view on the map.
- This is an estimate from rain-rate radar, not a hail measurement: very heavy rain can show up the same way.

## 1.5.0 — 2026-12-03
- New Map tab: radar (rain and snow, last 3 hours, animated), daily rain totals for the past 30 days, satellite cloud (visible by day, infrared at night), and lightning. Data from Environment Canada; street map or satellite imagery underneath, with your saved fields marked.
- Hail paths are not available: no free hail-swath data is published for Canada.
- The Agronomy tab is labelled "Crop" so all 8 tabs fit on a phone.

## 1.4.0 — 2026-12-03
- Canadian defaults: °C, km/h and mm, and canola as the default crop (GDD base 5 °C, cap 35 °C). Existing installs switch over once; you can still pick US units in Settings.
- Spray limits, spray messages, the planner grid and growing degree days now all follow the unit setting. Limits are stored in metric (wind 5–16 km/h, gusts under 32 km/h, 4–29 °C).
- Crop list adds barley/oats and peas/lentils.

## 1.3.0 — 2026-12-03
- The section menu moved to a tab bar fixed at the bottom of the screen, with an icon for each section. It stays on top while you scroll and is slightly see-through.

## 1.2.0 — 2026-12-03
- Branding: a small "Bohn Ag Consulting · Weather" line at the top of every screen. Full app name is now "Bohn Ag Consulting Weather"; the home-screen label stays "BAC Weather".

## 1.1.1 — 2026-12-03
- Updates now reach phones right away: the app checks for a new version every time it is brought to the front, and skips the 10-minute browser cache for its own files.

## 1.1.0 — 2026-12-03
- Version number now tracked and shown in the app footer and Settings, with a "new version ready" reload prompt.
- Cleaner, chart-first layout:
  - Now: the 24 hour-cards are replaced by a 24-hour temperature chart with weather icons, a spray-rating strip and a rain-chance chart. Fewer, combined stat tiles. Alerts are compact chips.
  - Spray: the spray-window list is replaced by a "spray hours per day" chart.
  - 16-Day: the 16-row day list is replaced by the highs/lows chart with weather icons; tap any chart to open that day.
  - Agronomy: the crop-risk list and leaf-wetness chart are replaced by a compact 16-day risk calendar (frost, heat, heavy rain, high wind, leaf wetness).
  - Season: the month-by-month table is folded away; the odds of warmer/wetter now show in the chart tooltips.

## 1.0.0 — 2026-12-03
- First release: current conditions, spray planner (wind, gusts, Delta T, inversion, rain-free window), hourly and 16-day forecasts, 6-month seasonal outlook, growing degree days, soil temperature and moisture, offline support, installable on phone.
