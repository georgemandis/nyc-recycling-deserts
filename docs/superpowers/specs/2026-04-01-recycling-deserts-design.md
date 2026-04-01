# Recycling Deserts Heatmap — Design Spec

## Overview

An interactive heatmap visualization of NYC's public recycling bin locations that reveals "recycling hotspots" and "recycling deserts." The heatmap uses a diverging blue↔red color scale and incorporates DSNY collection schedules so the visualization changes based on the current day/time. Users can scrub through the week to watch recycling access ebb and flow across the city.

## Data Pipeline (Build Step)

**`build-data.js`** — a standalone Node script (no npm dependencies, uses built-in `fetch`) that produces `bins.json`.

### Steps

1. **Parse CSV** — Read `Public_Recycling_Bins_20260401.csv` (127 rows). Extract: address, DSNY zone, DSNY district, site type, partner, paper bin count, MGP bin count.

2. **Geocode** — For each unique address, call Nominatim `/search` endpoint with "New York City" appended for context. Respect 1 req/sec rate limit. Cache results so re-runs don't re-fetch (write a `.geocode-cache.json` alongside).

3. **Fetch DSNY schedules** — For each geocoded address, call `https://dsnypublic.nyc.gov/dsny/api/geocoder/DSNYCollection?address={encoded}&idForService=CE3C8015-22F0-4906-A2C5-031D95733F16`. Extract `RecyclingCollectionSchedule`, `OrganicsCollectionSchedule`, and `RoutingTime`. Addresses that fail (parks, zoos, etc.) get `recyclingDays: null`.

4. **Output `bins.json`** — Array of objects:

```json
[
  {
    "address": "BROOKLYN BRIDGE PARK - PIER 1",
    "zone": "BKN",
    "district": "BKN02",
    "siteType": "PARK",
    "partner": "BROOKLYN BRIDGE PARK",
    "paperBins": 1,
    "mgpBins": 1,
    "lat": 40.7024,
    "lng": -73.9967,
    "recyclingDays": ["Saturday"],
    "routingTime": {
      "residential": "8:00 AM - 9:00 AM and 6:00 PM - 7:00 PM",
      "commercial": "11:00 AM - 11:59 AM and 3:00 PM - 3:59 PM"
    }
  }
]
```

Bins that fail geocoding are logged to stderr and skipped. Bins that fail DSNY lookup get `recyclingDays: null` and `routingTime: null` — treated as "always at baseline intensity" in the frontend.

## Frontend (`index.html`)

A single HTML file with inline CSS and JS. No framework, no bundler. Loads Leaflet from CDN.

### Map Setup

- **Leaflet** with CartoDB Dark Matter tile layer (dark theme, good contrast for heatmap)
- Centered on NYC (~40.7128, -74.0060), zoom ~11
- Standard pan/zoom controls

### Canvas Overlay — Heatmap Rendering

A transparent `<canvas>` element synced to Leaflet's viewport (repositioned on pan/zoom events).

**Render loop (on each frame / scrubber change / pan / zoom):**

1. Sample a grid of points across the visible map area (~100×100, adapts to zoom level — coarser when zoomed out, finer when zoomed in)
2. For each grid point:
   - Compute distance to every bin (127 bins is small enough for brute force; optionally use spatial sorting for scrubber animation performance)
   - Find the nearest bins and compute an **accessibility score** using inverse-distance weighting
   - Each bin's contribution is modulated by its **activity score** at the current scrubber time:
     - `1.0` — recycling day AND within routing hours
     - `0.3` — recycling day but outside routing hours
     - `0.1` — not a recycling day
   - Bins with `recyclingDays: null` stay at a constant `0.5` (always-on public bins)
   - Bin count (paper + MGP) acts as a weight multiplier
3. Map the accessibility score to the diverging color scale: **blue** (low/desert) → **white** (neutral) → **red** (hotspot)
4. Paint each grid cell as a semi-transparent rectangle
5. Apply slight gaussian blur for smooth gradients

### Controls (Top-Right Panel)

Overlaid on the map with a semi-transparent dark background and backdrop blur.

**Layer toggles (on/off switches):**
- **Base Map** — shows/hides the Leaflet tile layer
- **Hotspots** — shows/hides the red (high accessibility) portion of the heatmap
- **Deserts** — shows/hides the blue (low accessibility) portion of the heatmap

Each toggle is independent. Turning off both hotspots and deserts hides the canvas entirely. Turning off the base map shows the heatmap floating on black.

**Time display:**
- Current day + time the heatmap reflects (e.g., "Wednesday 2:00 PM")
- Summary line: "Recycling active in N districts"

**Weekly scrubber:**
- Horizontal slider spanning Monday 00:00 → Sunday 23:59
- Day-of-week labels below (Mon, Tue, Wed, Thu, Fri, Sat, Sun)
- Hour granularity (168 positions total)
- On load, snaps to the current real day/time

**Play button:**
- Animates through the entire week automatically
- Scrubber thumb moves, time display updates, heatmap re-renders each frame

### Legend (Bottom-Left)

- Label: "Recycling Access"
- Diverging color bar: blue (Desert) → white → red (Hotspot)

## Color Palette

- **Desert (low access):** `#4dabf7` → `#8ec5fc` → white
- **Hotspot (high access):** white → `#ffb3b3` → `#ff6b6b`
- **Control panel background:** `rgba(20, 20, 35, 0.92)` with backdrop blur
- **Accent:** `#4ecdc4` (teal, for active states and highlights)

## Project Structure

```
creative-coding-recycling-deserts/
├── Public_Recycling_Bins_20260401.csv   # source data
├── build-data.js                        # Node: geocode + DSNY → bins.json
├── bins.json                            # generated (gitignored)
├── index.html                           # the visualization
├── .geocode-cache.json                  # geocode cache (gitignored)
└── .gitignore
```

## External Dependencies

**Frontend (CDN):**
- Leaflet (~40KB)
- CartoDB Dark Matter tiles (free, no API key)

**Build step (Node 18+):**
- Built-in `fs`, `path`
- Built-in `fetch`
- Simple inline CSV parser (no npm packages)

## Key Design Decisions

1. **Pre-geocode + pre-fetch DSNY data** — no runtime API calls. The visualization works offline after the build step.
2. **Custom canvas overlay instead of heatmap plugin** — gives full control over the diverging color scale and time-modulated rendering.
3. **Single HTML file frontend** — no build tooling, no framework. Maximum simplicity.
4. **Activity score modulation** — bins don't disappear on non-collection days, they just dim. This keeps the spatial picture stable while showing temporal variation.
5. **Grid-based sampling** — rather than rendering individual bin markers, we compute an accessibility score for every point on the map. This produces the smooth "desert" regions between bins.
