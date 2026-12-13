// route.js
// 1. find where each building is (geocoding with OpenStreetMap / Nominatim)
// 2. group buildings that are close together ("park and walk")
// 3. put the groups in a good driving order (nearest neighbour + 2-opt)

import { buildingKey, buildingAddress } from "./parse.js";

// ---------- small helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// straight-line distance in metres
export function distM(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- geocoding ----------

const GEO_KEY = "th_geo_v2";
function geoCache() {
  try {
    return JSON.parse(localStorage.getItem(GEO_KEY)) || {};
  } catch {
    return {};
  }
}
function saveGeo(cache) {
  try {
    localStorage.setItem(GEO_KEY, JSON.stringify(cache));
  } catch {
    /* storage full - not a big deal */
  }
}

let lastRequest = 0;
async function nominatim(q) {
  // Nominatim rules: max 1 request per second
  const wait = 1100 - (Date.now() - lastRequest);
  if (wait > 0) await sleep(wait);
  lastRequest = Date.now();
  const url = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(q);
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Map lookup failed (" + res.status + ")");
  const json = await res.json();
  if (!json.length) return null;
  return { lat: parseFloat(json[0].lat), lon: parseFloat(json[0].lon) };
}

// look up a free-text address (used for "start from this address")
export async function geocodeText(text) {
  const cache = geoCache();
  const k = "q:" + text.toLowerCase().trim();
  if (cache[k]) return cache[k];
  const r = await nominatim(text);
  if (r) {
    cache[k] = r;
    saveGeo(cache);
  }
  return r;
}

// look up one building. returns {lat, lon, approx} or null
export async function geocodeBuilding(a) {
  const cache = geoCache();
  const k = buildingKey(a);
  if (cache[k]) return cache[k];

  const street = [a.number, a.street].filter(Boolean).join(" ");
  const tries = [];
  if (a.number && a.street) {
    tries.push({ q: `${street}, ${a.city}, ${a.province}`, approx: false });
    tries.push({ q: `${street}, Toronto, ${a.province}`, approx: false });
    tries.push({ q: `${street}, ${a.province}`, approx: false });
  }
  if (a.postal) tries.push({ q: `${a.postal}, Canada`, approx: true });
  if (a.street) tries.push({ q: `${a.street}, ${a.city}, ${a.province}`, approx: true });

  const seen = new Set();
  for (const t of tries) {
    if (seen.has(t.q)) continue;
    seen.add(t.q);
    const r = await nominatim(t.q);
    if (r) {
      const out = { ...r, approx: t.approx };
      cache[k] = out;
      saveGeo(cache);
      return out;
    }
  }
  return null;
}

// manual fix: user types a better address for a building
export async function fixBuilding(a, text) {
  const r = await geocodeText(text);
  if (r) {
    const cache = geoCache();
    cache[buildingKey(a)] = { ...r, approx: false };
    saveGeo(cache);
  }
  return r;
}

// ---------- driving times ----------

// returns matrix of seconds between points. Tries OSRM (real roads), else straight line.
export async function travelMatrix(points) {
  if (points.length > 1 && points.length <= 90) {
    try {
      const coords = points.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        if (json.code === "Ok" && json.durations) {
          const m = json.durations.map((row, i) => row.map((v, j) => (v == null ? straightSeconds(points[i], points[j]) : v)));
          return { matrix: m, roads: true };
        }
      }
    } catch {
      /* fall through */
    }
  }
  return { matrix: points.map((a) => points.map((b) => straightSeconds(a, b))), roads: false };
}

// guess driving time from straight line distance (city: ~1.4x longer road, ~30 km/h)
function straightSeconds(a, b) {
  return (distM(a, b) * 1.4) / (30000 / 3600);
}

// ---------- grouping ----------

// buildings: [{lat, lon, ...}] -> array of groups (arrays of buildings)
// picks the building with the most neighbours first, so groups form around busy spots
export function groupNearby(buildings, radius) {
  const left = buildings.slice();
  const groups = [];
  while (left.length) {
    let best = 0;
    let bestCount = -1;
    left.forEach((b, i) => {
      const n = left.filter((o) => distM(b, o) <= radius).length;
      if (n > bestCount) {
        bestCount = n;
        best = i;
      }
    });
    const seed = left[best];
    const group = left.filter((o) => distM(seed, o) <= radius);
    groups.push(group);
    for (const g of group) left.splice(left.indexOf(g), 1);
  }
  return groups;
}

// ---------- ordering ----------

// order nodes 1..n-1 starting from node 0, using matrix m.
// if loop is true, also come back to node 0 at the end.
export function bestOrder(m, loop) {
  const n = m.length;
  if (n <= 2) return n === 2 ? [1] : [];
  // nearest neighbour
  const order = [];
  const used = new Array(n).fill(false);
  used[0] = true;
  let cur = 0;
  for (let k = 1; k < n; k++) {
    let best = -1;
    for (let j = 1; j < n; j++) if (!used[j] && (best < 0 || m[cur][j] < m[cur][best])) best = j;
    used[best] = true;
    order.push(best);
    cur = best;
  }
  // 2-opt: keep reversing pieces of the route while it gets shorter
  const path = [0, ...order];
  const cost = (p) => {
    let c = 0;
    for (let i = 0; i < p.length - 1; i++) c += m[p[i]][p[i + 1]];
    if (loop) c += m[p[p.length - 1]][0];
    return c;
  };
  let improved = true;
  let best = cost(path);
  let rounds = 0;
  while (improved && rounds < 200) {
    improved = false;
    rounds++;
    for (let i = 1; i < path.length - 1; i++) {
      for (let j = i + 1; j < path.length; j++) {
        const cand = path.slice(0, i).concat(path.slice(i, j + 1).reverse(), path.slice(j + 1));
        const c = cost(cand);
        if (c + 0.01 < best) {
          path.splice(0, path.length, ...cand);
          best = c;
          improved = true;
        }
      }
    }
  }
  return path.slice(1);
}

// order buildings inside a group for walking, starting with the one closest to "from"
function walkOrder(group, from) {
  const left = group.slice();
  const out = [];
  let cur = from;
  while (left.length) {
    let bi = 0;
    left.forEach((b, i) => {
      if (distM(cur, b) < distM(cur, left[bi])) bi = i;
    });
    cur = left[bi];
    out.push(left.splice(bi, 1)[0]);
  }
  return out;
}

const unitNum = (u) => {
  const m = String(u || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : 99999;
};

// ---------- main ----------

// addresses: the chosen addresses. start: {lat, lon, label}
// options: { radius, loop, onStatus }
export async function planRoute(addresses, start, options) {
  const { radius = 150, loop = false, onStatus = () => {} } = options || {};

  // 1. one entry per building
  const byKey = new Map();
  for (const a of addresses) {
    const k = buildingKey(a);
    if (!byKey.has(k)) byKey.set(k, { key: k, label: buildingAddress(a), sample: a, ids: [] });
    byKey.get(k).ids.push(a);
  }
  const buildings = [...byKey.values()];

  // 2. find them on the map
  const found = [];
  const notFound = [];
  let i = 0;
  for (const b of buildings) {
    i++;
    onStatus(`Finding addresses on the map: ${i} of ${buildings.length} (${b.label})`);
    let g = null;
    try {
      // CSV exports already have Alba's map location
      g = b.sample.lat != null ? { lat: b.sample.lat, lon: b.sample.lon } : await geocodeBuilding(b.sample);
    } catch (e) {
      onStatus("Map lookup error: " + e.message);
    }
    if (g) found.push({ ...b, lat: g.lat, lon: g.lon, approx: !!g.approx });
    else notFound.push(b);
  }

  // 3. group close buildings
  const groups = groupNearby(found, radius);
  const centers = groups.map((g) => ({
    lat: g.reduce((s, b) => s + b.lat, 0) / g.length,
    lon: g.reduce((s, b) => s + b.lon, 0) / g.length,
  }));

  // 4. driving order
  onStatus("Working out the best order...");
  const pts = [start, ...centers];
  const { matrix, roads } = await travelMatrix(pts);
  const order = bestOrder(matrix, loop);

  // 5. build the stops
  const stops = [];
  let prev = start;
  let prevIdx = 0;
  for (const gi of order) {
    const group = groups[gi - 1];
    const walk = walkOrder(group, prev);
    for (const b of walk) b.ids.sort((x, y) => unitNum(x.unit) - unitNum(y.unit) || String(x.unit).localeCompare(String(y.unit)));
    stops.push({
      driveMin: Math.round(matrix[prevIdx][gi] / 60),
      buildings: walk.map((b, k) => ({
        label: b.label,
        lat: b.lat,
        lon: b.lon,
        approx: b.approx,
        walkM: k === 0 ? 0 : Math.round(distM(walk[k - 1], b)),
        ids: b.ids.map((a) => a.albaId),
      })),
    });
    prev = walk[walk.length - 1];
    prevIdx = gi;
  }
  // buildings we couldn't find go at the end, one stop each
  for (const b of notFound) {
    stops.push({
      driveMin: null,
      notFound: true,
      buildings: [{ label: b.label, lat: null, lon: null, approx: true, walkM: 0, ids: b.ids.map((a) => a.albaId) }],
    });
  }
  const totalMin = stops.reduce((s, st) => s + (st.driveMin || 0), 0) + (loop && order.length ? Math.round(matrix[prevIdx][0] / 60) : 0);
  return { stops, roads, totalMin, notFound: notFound.length };
}
