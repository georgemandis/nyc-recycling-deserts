# NYC Recycling Deserts

An interactive heatmap visualization of public recycling bin accessibility across New York City. It reveals **recycling hotspots** (areas well-served by bins with active collection) and **recycling deserts** (areas far from any public recycling infrastructure) using a diverging blue-to-red color scale that shifts based on the current day and time.

![Recycling Deserts Heatmap](https://img.shields.io/badge/status-experimental-yellow)

## How It Works

The visualization combines two data sources into a single pre-built JSON file, then renders an interactive canvas-based heatmap on top of a Leaflet map.

### Data Pipeline

A Node.js build script (`build-data.js`) runs once to produce `bins.json`:

1. **Parses** the NYC public recycling bins CSV (sourced from NYC Open Data)
2. **Geocodes** each bin address using the Nominatim API to get lat/lng coordinates
3. **Fetches collection schedules** from the DSNY API to determine which days/times recycling pickup is active at each location
4. **Outputs** a single `bins.json` file with coordinates, bin counts, and schedule data

The build script caches geocoding and DSNY results (`.geocode-cache.json`, `.dsny-cache.json`) so re-runs don't repeat API calls.

### Heatmap Rendering

The frontend (`index.html`) loads the pre-built JSON and renders a custom canvas overlay:

- A grid of sample points is computed across the visible map area
- For each point, **proximity** to nearby bins determines base intensity
- **Activity score** modulates the color based on whether recycling collection is happening at the current scrubber time:
  - `1.0` — recycling day AND within routing hours (peak)
  - `0.3` — recycling day but outside routing hours
  - `0.1` — not a recycling day
  - `0.5` — no schedule data (always-on public bins)
- The score maps to a diverging color scale: **blue** (desert) → **white** (neutral) → **red** (hotspot)

### Interactivity

- **Layer toggles** — independently show/hide the base map, hotspot layer, and desert layer
- **Time scrubber** — drag through the entire week (Mon–Sun) at 15-minute intervals to watch the heatmap shift as collection schedules activate and deactivate
- **Play button** — animates through the week automatically
- **Live time** — on load, the scrubber defaults to the current real day/time

## Data Sources & APIs

### NYC Public Recycling Bins CSV
- **Source:** [NYC Open Data — Public Recycling Bins](https://data.cityofnewyork.us/Environment/Public-Recycling-Bins/sxx4-xhzg)
- **Contents:** 126 bin locations across all 5 boroughs with DSNY zone/district, site type, partner organization, and bin counts (paper + metal/glass/plastic)

### DSNY Collection API
- **Endpoint:** `https://dsnypublic.nyc.gov/dsny/api/geocoder/DSNYCollection`
- **Provides:** Recycling collection schedule (days of week), organics collection schedule, residential/commercial routing time windows, and formatted address data
- **Usage:** Called with a street address and a fixed service ID parameter. Returns collection schedules for that location's sanitation district.

### Nominatim (OpenStreetMap Geocoding)
- **Endpoint:** `https://nominatim.openstreetmap.org/search`
- **Provides:** Latitude/longitude coordinates for street addresses
- **Usage:** Geocodes the bin locations from the CSV (which have addresses but no coordinates). Rate-limited to 1 request/second per Nominatim's usage policy.

### CartoDB Dark Matter Tiles
- **Endpoint:** `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png`
- **Provides:** Dark-themed map tiles used as the base layer. Free, no API key required.

## Setup

Requires Node.js 18+ (for built-in `fetch`).

```bash
# 1. Build the data (geocodes addresses + fetches DSNY schedules)
#    This takes a few minutes due to Nominatim rate limiting.
#    Results are cached, so subsequent runs are fast.
node build-data.js

# 2. Serve locally (any static file server works)
python3 -m http.server 8080

# 3. Open http://localhost:8080
```

## Limitations

- **~30% of bin addresses fail geocoding** — many CSV entries use informal location descriptions ("ARCHWAY ON ADAMS ST SIDE", "PUTNAM TRIANGLE") that Nominatim can't resolve. The build script cleans up common patterns (directional prefixes, building suffixes) but some remain unresolvable.
- **Most bins lack DSNY schedule data** — the DSNY API is designed for residential/commercial addresses, not parks and public spaces. Bins without schedule data are shown at a constant baseline intensity.
- **The heatmap is not a complete picture** — this only shows *public* recycling bins from the DSNY dataset, not residential curbside recycling, private recycling programs, or drop-off centers.
