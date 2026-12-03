# BAC Weather (Bohn Ag Consulting Weather)

Personal farm weather app for spraying and agronomy. It runs in any browser and can be installed to a phone or computer home screen (it's a PWA). No build step and nothing to install.

## Run it on this computer

Double-click **Start BAC Weather.cmd**. It opens http://localhost:8766/.

## Screens

- **Now**: current conditions, Delta T, inversion risk, rain last 7 days and next 24 h, ET₀, soil temperature, weather alerts (frost, heavy rain, storms, heat), and a 24-hour strip with a spray rating for each hour.
- **Spray**: whether to spray now, the best spray windows, a 7-day × 24-hour spray planner (tap any hour for the full breakdown), plus Delta T, wind and inversion charts.
- **Hourly**: temperature/dew point, wind/gusts, chance of rain, rain amount, humidity and cloud cover for 48 hours, 7 days or 15 days.
- **16-Day**: daily forecast, highs/lows against the 10-year average, daily rain, water balance (rain vs ET₀) and peak wind.
- **Season**: 6-month outlook from the ECMWF seasonal ensemble: weekly temperature range, and month-by-month temperature and rain compared with normal.
- **Agronomy**: growing degree days since planting (observed + forecast vs 10-year average), soil temperature and moisture by depth, rain vs ET₀, leaf-wetness hours (disease risk), and frost/heat/heavy-rain risks.
- **Settings**: saved fields (search, GPS or coordinates), units, theme, crop and planting date, and all the spray limits.

## How the spray rating works

Each hour gets **Good**, **Marginal** or **Poor**, whichever of these checks is worst (defaults; change them in Settings):

| Check | Good | Marginal | Poor |
|---|---|---|---|
| Wind (10 m) | 5–16 km/h | 3–5 or 16–24 km/h | < 3 or > 24 km/h |
| Gusts | < 24 km/h | 24–32 km/h | > 32 km/h |
| Delta T | 2–8 °C | < 2 or 8–10 °C | > 10 °C |
| Temperature | 4–29 °C | < 4 or 29–35 °C | > 35 °C |
| Inversion (80 m temp − 2 m temp, wind, sky) | low | moderate | high |
| Rain in the next 2 h (rain-free window) | < 30 % | 30–50 % | ≥ 50 %, or raining |

These are model estimates. Always check conditions in the field and follow the product label.

## Data

All weather data comes from [Open-Meteo](https://open-meteo.com/) (free, no API key, CC BY 4.0): forecast, historical archive (for 10-year normals and season-to-date GDD), and seasonal ensemble. The last forecast is saved on the device so the app still opens with no signal.

## Files

- `index.html`, `css/app.css`: layout and styling
- `js/app.js`: screens and charts
- `js/ag.js`: spray rating, Delta T, inversion, GDD and normals calculations
- `js/api.js`: Open-Meteo requests and offline cache
- `js/charts.js`: Chart.js setup
- `sw.js`, `manifest.webmanifest`, `icons/`: install and offline support
