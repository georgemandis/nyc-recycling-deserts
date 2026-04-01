#!/usr/bin/env node

/**
 * Build script: parses the recycling bins CSV, geocodes addresses via Nominatim,
 * fetches DSNY collection schedules, and outputs bins.json.
 *
 * Usage: node build-data.js
 */

const fs = require("fs");
const path = require("path");

const CSV_PATH = path.join(__dirname, "Public_Recycling_Bins_20260401.csv");
const OUTPUT_PATH = path.join(__dirname, "bins.json");
const GEOCODE_CACHE_PATH = path.join(__dirname, ".geocode-cache.json");
const DSNY_CACHE_PATH = path.join(__dirname, ".dsny-cache.json");

const NOMINATIM_BASE = "https://nominatim.openstreetmap.org/search";
const DSNY_BASE =
  "https://dsnypublic.nyc.gov/dsny/api/geocoder/DSNYCollection";
const DSNY_SERVICE_ID = "CE3C8015-22F0-4906-A2C5-031D95733F16";

// Borough code to name mapping for geocoding context
const ZONE_TO_BOROUGH = {
  BKN: "Brooklyn",
  BKS: "Brooklyn",
  BX: "Bronx",
  MAN: "Manhattan",
  QE: "Queens",
  QW: "Queens",
  SI: "Staten Island",
};

function parseCSV(text) {
  const lines = text.trim().split("\n");
  const headers = parseCSVLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseCSVLine(line);
    const row = {};
    headers.forEach((h, i) => (row[h.trim()] = (values[i] || "").trim()));
    return row;
  });
}

function parseCSVLine(line) {
  const result = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function loadCache(cachePath) {
  try {
    return JSON.parse(fs.readFileSync(cachePath, "utf8"));
  } catch {
    return {};
  }
}

function saveCache(cachePath, cache) {
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Clean up addresses for geocoding
function cleanAddress(address) {
  let cleaned = address;

  // Strip everything after " - " (INSIDE BUILDING, FRONT ENTRANCE, park names, etc.)
  cleaned = cleaned.replace(/\s*-\s+.*$/, "");

  // Strip directional prefixes: N/E, N/W, S/E, S/W, W/S, N/W/C
  cleaned = cleaned.replace(/^[NSEW]\/[NSEW](?:\/[NSEW])?\s+/i, "");

  // Strip " @ ..." suffixes (e.g., "727 FULTON ST @ NE CORNER OF S ELLIOTT PL")
  cleaned = cleaned.replace(/\s*@\s+.*$/, "");

  // Strip " BET X & Y" patterns (e.g., "LAFAYETTE AVE BET WAVERLY AVE & WASHINGTON AVE")
  // Keep just the main street
  cleaned = cleaned.replace(/\s+BET\s+.*$/i, "");

  // Replace "&" in street names that aren't intersections (e.g., "ASHL& PL" → "ASHLAND PL")
  cleaned = cleaned.replace(/(\w)&\s/g, "$1AND ");

  // Strip trailing " PLAYGROUNDS", " FIELD", etc.
  cleaned = cleaned.replace(/\s+(PLAYGROUNDS?|FIELDS?|BOARDWALK)$/i, "");

  // Handle "B92ND ST/BEACH" → "Beach 92nd St" for Rockaway
  cleaned = cleaned.replace(/^B(\d+)(ST|ND|RD|TH)\s*\/BEACH/i, "Beach $1$2 Street");

  return cleaned.trim();
}

async function geocode(address, borough, cache) {
  const cacheKey = `${address}|${borough}`;
  if (cache[cacheKey]) {
    return cache[cacheKey];
  }

  const cleaned = cleanAddress(address);

  // Try several query strategies (cleaned first, then original if different)
  const queries = [
    `${cleaned}, ${borough}, New York City, NY`,
    `${cleaned}, ${borough}, NY`,
    `${cleaned}, New York City, NY`,
  ];
  if (cleaned !== address) {
    queries.push(`${address}, ${borough}, New York City, NY`);
  }

  for (const q of queries) {
    const params = new URLSearchParams({
      q,
      format: "json",
      limit: "1",
      countrycodes: "us",
    });

    const url = `${NOMINATIM_BASE}?${params}`;
    console.log(`  Geocoding: "${q}"`);

    try {
      const resp = await fetch(url, {
        headers: { "User-Agent": "RecyclingDesertsViz/1.0" },
      });
      const data = await resp.json();

      if (data.length > 0) {
        const result = {
          lat: parseFloat(data[0].lat),
          lng: parseFloat(data[0].lon),
        };
        cache[cacheKey] = result;
        await sleep(1100); // Nominatim rate limit: 1 req/sec
        return result;
      }
    } catch (err) {
      console.error(`  Geocode error for "${q}": ${err.message}`);
    }

    await sleep(1100);
  }

  console.error(`  FAILED to geocode: "${address}" (${borough})`);
  cache[cacheKey] = null;
  return null;
}

async function fetchDSNY(address, cache) {
  if (cache[address] !== undefined) {
    return cache[address];
  }

  const params = new URLSearchParams({
    address,
    idForService: DSNY_SERVICE_ID,
  });

  const url = `${DSNY_BASE}?${params}`;
  console.log(`  DSNY lookup: "${address}"`);

  try {
    const resp = await fetch(url);
    const data = await resp.json();

    if (data && data.RecyclingCollectionSchedule) {
      const result = {
        recyclingDays: data.RecyclingCollectionSchedule
          ? data.RecyclingCollectionSchedule.split(",").map((d) => d.trim())
          : null,
        organicsDays: data.OrganicsCollectionSchedule
          ? data.OrganicsCollectionSchedule.split(",").map((d) => d.trim())
          : null,
        routingTime: data.RoutingTime || null,
      };
      cache[address] = result;
      await sleep(500);
      return result;
    }
  } catch (err) {
    console.error(`  DSNY error for "${address}": ${err.message}`);
  }

  console.log(`  No DSNY data for: "${address}"`);
  cache[address] = null;
  await sleep(500);
  return null;
}

async function main() {
  console.log("Reading CSV...");
  const csvText = fs.readFileSync(CSV_PATH, "utf8");
  const rows = parseCSV(csvText);
  console.log(`  Parsed ${rows.length} rows`);

  const geocodeCache = loadCache(GEOCODE_CACHE_PATH);
  const dsnyCache = loadCache(DSNY_CACHE_PATH);

  console.log("\nGeocoding addresses...");
  const bins = [];
  let geocodeHits = 0;
  let geocodeMisses = 0;

  for (const row of rows) {
    const address = row["Site Location"];
    const zone = row["DSNY Zone"];
    const borough = ZONE_TO_BOROUGH[zone] || "New York City";

    const coords = await geocode(address, borough, geocodeCache);

    if (!coords) {
      geocodeMisses++;
      continue;
    }
    geocodeHits++;

    bins.push({
      address,
      zone,
      district: row["DSNY District"],
      siteType: row["Site type"],
      partner: row["Partner"],
      paperBins: parseInt(row["Paper Bins"]) || 0,
      mgpBins: parseInt(row["MGP Bins"]) || 0,
      lat: coords.lat,
      lng: coords.lng,
      recyclingDays: null,
      routingTime: null,
    });
  }

  saveCache(GEOCODE_CACHE_PATH, geocodeCache);
  console.log(
    `\nGeocoding complete: ${geocodeHits} success, ${geocodeMisses} failed`
  );

  console.log("\nFetching DSNY collection schedules...");
  let dsnyHits = 0;
  let dsnyMisses = 0;

  for (const bin of bins) {
    const dsnyData = await fetchDSNY(bin.address, dsnyCache);

    if (dsnyData) {
      bin.recyclingDays = dsnyData.recyclingDays;
      bin.routingTime = dsnyData.routingTime;
      dsnyHits++;
    } else {
      dsnyMisses++;
    }
  }

  saveCache(DSNY_CACHE_PATH, dsnyCache);
  console.log(`DSNY complete: ${dsnyHits} success, ${dsnyMisses} no data`);

  console.log(`\nWriting ${bins.length} bins to ${OUTPUT_PATH}...`);
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(bins, null, 2));
  console.log("Done!");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
