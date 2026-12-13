// app.js - the screens of Territory Helper
// Screens are picked from the part of the URL after "#", e.g. #/plan/N11e
// so the phone's back button works like you'd expect.

import { readPdf } from "./pdfread.js";
import { parsePages, parseAddress, isMine, compareAddresses } from "./parse.js";
import { planRoute, geocodeText } from "./route.js";
import { downloadXlsx, sheetRows, SHEET_COLUMNS } from "./sheet.js";
import { noteEntries } from "./notes.js";
import { parseCsv, toCsv, albaCsvToTerritories } from "./csv.js";
import { cleanNotes } from "./clean.js";

const $app = document.getElementById("app");

// ---------- storage ----------

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    alert("Could not save (phone storage full?): " + e.message);
  }
}
const territories = () => load("th_terrs", {});
const getTerr = (code) => territories()[code];
function putTerr(t) {
  const all = territories();
  all[t.code] = t;
  save("th_terrs", all);
}
function deleteTerr(code) {
  const all = territories();
  delete all[code];
  save("th_terrs", all);
  localStorage.removeItem("th_route_" + code);
}
const settings = () => load("th_settings", { name: "", radius: 150, loop: false });
const saveSettings = (s) => save("th_settings", { ...settings(), ...s });
const getRoute = (code) => load("th_route_" + code, null);
const saveRoute = (code, r) => save("th_route_" + code, r);

// ---------- little helpers ----------

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const go = (hash) => (location.hash = hash);
const enc = encodeURIComponent;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function googleLink(dest, origin) {
  let u = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + enc(dest);
  if (origin) u += "&origin=" + enc(origin);
  return u;
}
function appleLink(dest) {
  return "https://maps.apple.com/?dirflg=d&daddr=" + enc(dest);
}
function wazeLink(dest) {
  return "https://waze.com/ul?navigate=yes&q=" + enc(dest);
}

// what kind of address is this for the current user?
function kindOf(a, myName) {
  if (a.status === "Do Not Call") return { kind: "dnc", label: "DO NOT CALL", go: false };
  const mine = a.tags.filter((t) => isMine(t.who, myName));
  if (mine.length) return { kind: "mine", label: "YOUR " + mine.map((t) => t.type).join("/"), go: true };
  if (a.tags.length) return { kind: "other", label: a.tags.map((t) => `${t.type} of ${t.who}`).join(", "), go: false };
  return { kind: "normal", label: "", go: true };
}

function unitText(a) {
  return a.unit ? (/^\d/.test(a.unit) ? "Unit " + a.unit : a.unit) : "";
}

// ---------- screens ----------

const screens = {
  home,
  plan,
  route: routeOverview,
  stop,
  done,
  sheet,
  help,
  admin,
};

function render() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  const name = parts[0] || "home";
  const fn = screens[name] || home;
  window.scrollTo(0, 0);
  fn(...parts.slice(1));
  document.querySelectorAll("nav a").forEach((a) => {
    a.classList.toggle("here", a.getAttribute("href") === "#/" + (name === "home" ? "" : name));
  });
}
window.addEventListener("hashchange", render);

// ===== HOME: list of territories =====
function home() {
  const all = Object.values(territories()).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  $app.innerHTML = `
    <h2>My territories</h2>
    <p>Load a territory from Alba: the <b>CSV export</b> (best - exact map locations and private RV notes)
       or the printed <b>PDF</b> (Print, then <b>Save as PDF</b> in Chrome/Edge). <a href="#/help">More help</a></p>
    <p><input type="file" id="pdf" accept="application/pdf,.pdf,.csv,text/csv" multiple></p>
    <pre id="status" class="status"></pre>
    ${
      all.length
        ? `<table>
      <tr><th>Code</th><th>Name</th><th>Addresses</th><th></th></tr>
      ${all
        .map((t) => {
          const r = getRoute(t.code);
          return `<tr>
          <td><b>${esc(t.code)}</b></td>
          <td>${esc(t.name)}</td>
          <td>${t.addresses.length}</td>
          <td class="btns">
            ${r ? `<button data-go="#/stop/${enc(t.code)}/${r.idx || 0}">Continue route (stop ${(r.idx || 0) + 1}/${r.stops.length})</button>` : ""}
            <button data-go="#/plan/${enc(t.code)}">Plan route</button>
            <button data-xlsx="${esc(t.code)}">Spreadsheet</button>
            <button data-del="${esc(t.code)}">Delete</button>
          </td></tr>`;
        })
        .join("")}
    </table>`
        : `<p><i>No territories loaded yet.</i></p>`
    }
    <p><small>Territories are deleted from this device automatically ${KEEP_DAYS} days after they're loaded.</small>
       <button id="wipe" class="small">Delete everything</button></p>`;

  document.getElementById("pdf").onchange = (e) => importFiles([...e.target.files], (t) => home());
  document.getElementById("wipe").onclick = () => {
    if (!confirm("Delete ALL territories, routes and saved map locations from this device?")) return;
    for (const k of Object.keys(localStorage)) {
      if (k === "th_terrs" || k.startsWith("th_route_") || k.startsWith("th_geo")) localStorage.removeItem(k);
    }
    home();
  };
  bindButtons();
}

function bindButtons() {
  $app.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => go(b.dataset.go)));
  $app.querySelectorAll("[data-xlsx]").forEach((b) => (b.onclick = () => downloadXlsx(getTerr(b.dataset.xlsx))));
  $app.querySelectorAll("[data-del]").forEach(
    (b) =>
      (b.onclick = () => {
        if (confirm(`Delete territory ${b.dataset.del} from this device?`)) {
          deleteTerr(b.dataset.del);
          render();
        }
      })
  );
}

// read PDFs, save them, report back
async function importFiles(files, after) {
  // the screen may re-draw while we work, so always look up the current #status box
  let text = "";
  const log = (s) => {
    text += s + "\n";
    const box = document.getElementById("status");
    if (box) box.textContent = text;
  };
  for (const f of files) {
    log(`--- ${f.name} ---`);
    try {
      let terrs;
      if (/\.csv$/i.test(f.name) || f.type === "text/csv") {
        terrs = albaCsvToTerritories(await f.text());
      } else {
        const { pages, ocr } = await readPdf(f, log);
        terrs = [{ ...parsePages(pages, f.name), ocr }];
      }
      for (const t of terrs) {
        t.loaded = today();
        t.fileName = f.name;
        if (getTerr(t.code) && !confirm(`${t.code} is already loaded. Replace it with this file?`)) {
          log(`Skipped ${t.code}.`);
          continue;
        }
        putTerr(t);
        localStorage.removeItem("th_route_" + t.code);
        log(`OK: ${t.code} ${t.name} - ${t.addresses.length} addresses.`);
        if (t.ocr) log("(Read with text recognition - double check names and addresses.)");
        for (const w of t.warnings) log("WARNING: " + w);
        after && after(t);
      }
      log("");
    } catch (e) {
      console.error(e);
      log("ERROR: " + e.message);
    }
  }
}

// ===== PLAN: choose addresses + start point =====
function plan(code) {
  const t = getTerr(code);
  if (!t) return go("#/");
  const s = settings();
  const old = getRoute(code);

  $app.innerHTML = `
    <h2>Plan route: ${esc(t.code)} ${esc(t.name)}</h2>
    ${t.notes ? `<p>Territory notes: ${esc(t.notes)}</p>` : ""}
    ${old ? `<p class="warn">You already have a route for this territory. Making a new one will replace it.
       <button data-go="#/stop/${enc(code)}/${old.idx || 0}">Continue old route instead</button></p>` : ""}
    <fieldset>
      <legend>1. Your name</legend>
      <input id="myname" value="${esc(s.name)}" placeholder="e.g. Lorna Gamboa" size="25">
      <small>Used to find your RVs / Bible studies (notes like "RV Lorna Gamboa").</small>
    </fieldset>

    <fieldset>
      <legend>2. Starting point</legend>
      <label><input type="radio" name="start" value="gps" checked> My current location</label><br>
      <label><input type="radio" name="start" value="addr"> This address:</label>
      <input id="startaddr" value="${esc(s.startAddr || "")}" placeholder="e.g. 1393 Wilson Ave, Toronto" size="30"><br>
      <label><input type="checkbox" id="loop" ${s.loop ? "checked" : ""}> Come back to the starting point at the end</label><br>
      <label>Park and walk if places are within <input id="radius" type="number" min="0" max="1000" step="25" value="${s.radius}" style="width:5em"> metres</label>
    </fieldset>

    <fieldset>
      <legend>3. Which addresses?</legend>
      <p><button id="all">Select all</button> <button id="none">Select none</button> <span id="count"></span></p>
      <div class="scroll"><table id="addrs"></table></div>
      <p><small>Other people's RVs/BSs and Do Not Calls are unticked automatically. You can still tick them if you want.</small></p>
    </fieldset>

    <p><button id="make" class="big">Make route</button></p>
    <pre id="status" class="status"></pre>`;

  const sorted = t.addresses.slice().sort(compareAddresses);
  let checked = {};
  const fillTable = () => {
    const name = document.getElementById("myname").value;
    checked = {};
    document.getElementById("addrs").innerHTML =
      `<tr><th>Go?</th><th>Address</th><th>Name</th><th>Info</th><th></th></tr>` +
      sorted
        .map((a) => {
          const k = kindOf(a, name);
          checked[a.albaId] = k.go;
          return `<tr class="${k.kind}">
            <td><input type="checkbox" data-id="${a.albaId}" ${k.go ? "checked" : ""}></td>
            <td>${esc([unitText(a), a.number + " " + a.street].filter(Boolean).join(", "))}</td>
            <td>${esc(a.name)}</td>
            <td>${esc(k.label)}${a.status === "New" ? " (New)" : ""}</td>
            <td><button class="small" data-edit="${a.albaId}" title="Fix this address">edit</button></td>
          </tr>`;
        })
        .join("");
    bindTable();
  };
  const updateCount = () => {
    const n = Object.values(checked).filter(Boolean).length;
    document.getElementById("count").textContent = `${n} of ${t.addresses.length} selected`;
  };
  const bindTable = () => {
    document.querySelectorAll("#addrs input[type=checkbox]").forEach((cb) => {
      cb.onchange = () => {
        checked[cb.dataset.id] = cb.checked;
        updateCount();
      };
    });
    document.querySelectorAll("#addrs [data-edit]").forEach((b) => {
      b.onclick = () => {
        const a = t.addresses.find((x) => x.albaId === b.dataset.edit);
        const txt = prompt("Fix the address (unit, number street, city, province):", a.address);
        if (txt == null) return;
        Object.assign(a, reparse(txt));
        putTerr(t);
        fillTable();
      };
    });
    updateCount();
  };
  fillTable();

  document.getElementById("myname").onchange = () => {
    saveSettings({ name: document.getElementById("myname").value.trim() });
    fillTable();
  };
  document.getElementById("all").onclick = () => setAll(true);
  document.getElementById("none").onclick = () => setAll(false);
  function setAll(v) {
    document.querySelectorAll("#addrs input[type=checkbox]").forEach((cb) => {
      cb.checked = v;
      checked[cb.dataset.id] = v;
    });
    updateCount();
  }
  document.getElementById("startaddr").onfocus = () => (document.querySelector("input[value=addr]").checked = true);
  bindButtons();

  document.getElementById("make").onclick = async () => {
    const btn = document.getElementById("make");
    const status = document.getElementById("status");
    const log = (x) => (status.textContent = x);
    const loop = document.getElementById("loop").checked;
    const radius = Math.max(0, parseInt(document.getElementById("radius").value, 10) || 0);
    const startAddr = document.getElementById("startaddr").value.trim();
    saveSettings({ name: document.getElementById("myname").value.trim(), loop, radius, startAddr });

    const chosen = t.addresses.filter((a) => checked[a.albaId]);
    if (!chosen.length) return alert("No addresses selected.");

    btn.disabled = true;
    try {
      let start;
      if (document.querySelector("input[name=start]:checked").value === "gps") {
        log("Getting your location...");
        start = await getLocation();
      } else {
        if (!startAddr) throw new Error("Type a starting address first.");
        log("Finding the starting address...");
        const g = await geocodeText(startAddr);
        if (!g) throw new Error("Could not find that starting address. Try adding the city.");
        start = { ...g, label: startAddr };
      }
      const r = await planRoute(chosen, start, { radius, loop, onStatus: log });
      saveRoute(code, { ...r, start, loop, created: today(), idx: 0, marks: {} });
      go("#/route/" + enc(code));
    } catch (e) {
      console.error(e);
      log("ERROR: " + e.message);
    } finally {
      btn.disabled = false;
    }
  };
}

// user fixed an address by hand - split it up again
function reparse(txt) {
  const p = parseAddress(txt);
  return { address: txt, unit: p.unit, number: p.number, street: p.street, city: p.city, province: p.province, postal: p.postal };
}

function getLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This device can't share its location. Type an address instead."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, label: `${p.coords.latitude.toFixed(5)},${p.coords.longitude.toFixed(5)}` }),
      (e) => reject(new Error("Couldn't get your location (" + e.message + "). Allow location, or type an address instead.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

// ===== ROUTE OVERVIEW =====
function routeOverview(code) {
  const t = getTerr(code);
  const r = getRoute(code);
  if (!t || !r) return go("#/");
  const byId = Object.fromEntries(t.addresses.map((a) => [a.albaId, a]));
  const nAddr = r.stops.reduce((s, st) => s + st.buildings.reduce((x, b) => x + b.ids.length, 0), 0);

  // Google Maps link with the first stops as waypoints (Google allows ~9)
  const dests = r.stops.filter((s) => !s.notFound).map((s) => s.buildings[0].label);
  const max = 10;
  const first = dests.slice(0, max);
  let gUrl = "";
  if (first.length) {
    gUrl = "https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=" + enc(`${r.start.lat},${r.start.lon}`);
    gUrl += "&destination=" + enc(first[first.length - 1]);
    if (first.length > 1) gUrl += "&waypoints=" + enc(first.slice(0, -1).join("|"));
  }

  $app.innerHTML = `
    <h2>Route for ${esc(t.code)} ${esc(t.name)}</h2>
    <p>${r.stops.length} stops, ${nAddr} addresses. About <b>${r.totalMin} min</b> of driving
      ${r.roads ? "" : "(rough guess - couldn't reach the road service)"}.
      Made ${esc(r.created)}.</p>
    ${r.notFound ? `<p class="warn">${r.notFound} building(s) couldn't be found on the map. They are at the end of the list - use "edit" on the plan page to fix the address, then make the route again.</p>` : ""}
    <p><button class="big" data-go="#/stop/${enc(code)}/${r.idx || 0}">${r.idx ? "Continue at stop " + (r.idx + 1) : "Start (stop 1)"} &#9654;</button></p>
    <ol class="stops">
      ${r.stops
        .map((s, i) => {
          const n = s.buildings.reduce((x, b) => x + b.ids.length, 0);
          return `<li><a href="#/stop/${enc(code)}/${i}">${esc(s.buildings[0].label)}</a>
            ${s.buildings.length > 1 ? ` + ${s.buildings.length - 1} more place(s) on foot` : ""}
            - ${n} address${n > 1 ? "es" : ""}
            ${s.driveMin != null ? `<small>(${s.driveMin} min drive)</small>` : `<small>(not found on map)</small>`}
            ${s.buildings.some((b) => b.ids.some((id) => byId[id] && kindOf(byId[id], settings().name).kind === "mine")) ? " <b>[YOUR RV/BS]</b>" : ""}
          </li>`;
        })
        .join("")}
    </ol>
    ${gUrl ? `<p><a href="${gUrl}" target="_blank" rel="noopener">Open the first ${first.length} stops in Google Maps</a>
      <small>(Google only allows about 10 stops in one link, so the stop-by-stop screen is better.)</small></p>` : ""}
    <p><button data-go="#/plan/${enc(code)}">Make a new route</button> <button data-go="#/">Back to territories</button></p>`;
  bindButtons();
}

// ===== ONE STOP =====
function stop(code, idxStr) {
  const t = getTerr(code);
  const r = getRoute(code);
  if (!t || !r) return go("#/");
  let idx = Math.max(0, Math.min(r.stops.length - 1, parseInt(idxStr, 10) || 0));
  r.idx = idx;
  saveRoute(code, r);
  const s = r.stops[idx];
  const byId = Object.fromEntries(t.addresses.map((a) => [a.albaId, a]));
  const myName = settings().name;
  const dest = s.buildings[0].label;
  const prevStop = idx > 0 ? r.stops[idx - 1] : null;
  const origin = prevStop ? prevStop.buildings[prevStop.buildings.length - 1].label : null;

  const card = (a) => {
    const k = kindOf(a, myName);
    const mark = r.marks[a.albaId] || "";
    const notes = noteEntries(a.notes);
    const shown = notes.slice(0, 4);
    const rest = notes.slice(4);
    return `<div class="card ${k.kind}">
      <div><b>${esc(a.letter)}.</b> ${unitText(a) ? `<b class="unit">${esc(unitText(a))}</b> - ` : ""}<b>${esc(a.name || "(no name)")}</b>
        ${k.label ? ` <span class="tag">${esc(k.label)}</span>` : ""}</div>
      <div>${esc(a.language)}${a.status !== "Valid" ? " - " + esc(a.status) : ""}${a.contacted ? ` - last contacted ${esc(a.contacted)}` : ""}</div>
      ${a.phone ? `<div>Phone: ${a.phone.split(", ").map((p) => `<a href="tel:${esc(p.replace(/[^\d+]/g, ""))}">${esc(p)}</a>`).join(", ")}</div>` : ""}
      ${shown.length ? `<ul class="notes">${shown.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
      ${rest.length ? `<details><summary>${rest.length} older note(s)</summary><ul class="notes">${rest.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>` : ""}
      <div class="marks">
        ${["NH", "Done", "Not interested"].map((m) => `<button data-mark="${a.albaId}" data-val="${m}" class="${mark === m ? "on" : ""}">${m}</button>`).join(" ")}
        ${mark ? `<button data-mark="${a.albaId}" data-val="">clear</button>` : ""}
      </div>
    </div>`;
  };

  $app.innerHTML = `
    <div class="stophead">
      <h2>Stop ${idx + 1} of ${r.stops.length}</h2>
      <a href="#/route/${enc(code)}">list</a>
    </div>
    <p class="dest">${s.notFound ? "Couldn't find this on the map:" : s.buildings.length > 1 ? "Park near:" : "Go to:"}<br><b>${esc(dest)}</b>
      ${s.driveMin != null ? `<br><small>about ${s.driveMin} min drive</small>` : ""}</p>
    <p class="mapbtns">
      <a class="button" href="${googleLink(dest)}" target="_blank" rel="noopener">Google Maps</a>
      <a class="button" href="${appleLink(dest)}" target="_blank" rel="noopener">Apple Maps</a>
      <a class="button" href="${wazeLink(dest)}" target="_blank" rel="noopener">Waze</a>
    </p>
    ${s.buildings
      .map(
        (b, bi) => `
      <h3>${bi > 0 ? `Then walk ${b.walkM} m to: ` : ""}${esc(b.label)}
        ${b.approx && !s.notFound ? `<small class="warn">(map location is approximate)</small>` : ""}</h3>
      ${b.ids.map((id) => (byId[id] ? card(byId[id]) : "")).join("")}`
      )
      .join("")}
    <div class="navbtns">
      <button id="back" ${idx === 0 ? "disabled" : ""}>&#9664; Back</button>
      ${
        idx < r.stops.length - 1
          ? `<button id="next" class="big">Next &#9654;</button>`
          : `<button id="finish" class="big">Finish &#10003;</button>`
      }
    </div>`;

  $app.querySelectorAll("[data-mark]").forEach(
    (b) =>
      (b.onclick = () => {
        const rr = getRoute(code);
        if (b.dataset.val) rr.marks[b.dataset.mark] = b.dataset.val;
        else delete rr.marks[b.dataset.mark];
        saveRoute(code, rr);
        const y = window.scrollY;
        stop(code, idx);
        window.scrollTo(0, y);
      })
  );
  const back = document.getElementById("back");
  if (back) back.onclick = () => go(`#/stop/${enc(code)}/${idx - 1}`);
  const next = document.getElementById("next");
  if (next) next.onclick = () => go(`#/stop/${enc(code)}/${idx + 1}`);
  const fin = document.getElementById("finish");
  if (fin) fin.onclick = () => go(`#/done/${enc(code)}`);
}

// ===== DONE: summary to copy into Alba =====
function done(code) {
  const t = getTerr(code);
  const r = getRoute(code);
  if (!t || !r) return go("#/");
  const byId = Object.fromEntries(t.addresses.map((a) => [a.albaId, a]));
  const visited = r.stops.flatMap((s) => s.buildings.flatMap((b) => b.ids)).map((id) => byId[id]).filter(Boolean);
  const lines = visited.map((a) => {
    const m = r.marks[a.albaId];
    return { a, m };
  });
  const text = lines
    .filter((l) => l.m)
    .map((l) => `${l.a.letter}. ${[l.a.unit, l.a.number + " " + l.a.street].filter(Boolean).join(", ")} (${l.a.name || "no name"}): ${r.created} ${l.m}`)
    .join("\n");

  $app.innerHTML = `
    <h2>Finished ${esc(t.code)}</h2>
    <table>
      <tr><th>ID</th><th>Address</th><th>Name</th><th>Result</th></tr>
      ${lines
        .map(
          (l) => `<tr><td>${esc(l.a.letter)}</td><td>${esc([unitText(l.a), l.a.number + " " + l.a.street].filter(Boolean).join(", "))}</td>
          <td>${esc(l.a.name)}</td><td>${esc(l.m || "-")}</td></tr>`
        )
        .join("")}
    </table>
    <p>Text for updating the notes in Alba:</p>
    <textarea id="summary" rows="8" style="width:100%">${esc(text || "(nothing marked)")}</textarea>
    <p><button id="copy">Copy</button>
       <button data-go="#/stop/${enc(code)}/${r.stops.length - 1}">&#9664; Back to last stop</button>
       <button id="clear">Clear this route</button>
       <button data-go="#/">Territories</button></p>`;
  document.getElementById("copy").onclick = async () => {
    const ta = document.getElementById("summary");
    try {
      await navigator.clipboard.writeText(ta.value);
    } catch {
      ta.select();
      document.execCommand("copy");
    }
    alert("Copied.");
  };
  document.getElementById("clear").onclick = () => {
    if (confirm("Delete this route and its NH/Done marks?")) {
      localStorage.removeItem("th_route_" + code);
      go("#/");
    }
  };
  bindButtons();
}

// ===== SPREADSHEET =====
function sheet(code) {
  const all = Object.values(territories()).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const t = code ? getTerr(code) : null;
  $app.innerHTML = `
    <h2>PDF to spreadsheet</h2>
    <p>Pick a territory PDF or Alba CSV export. You get an Excel file (.xlsx), one territory per sheet, sorted by address.</p>
    <p><input type="file" id="pdf" accept="application/pdf,.pdf,.csv,text/csv" multiple></p>
    <pre id="status" class="status"></pre>
    ${
      all.length
        ? `<p>Or use one that's already loaded:
      <select id="pick"><option value="">-- choose --</option>${all.map((x) => `<option ${t && t.code === x.code ? "selected" : ""}>${esc(x.code)}</option>`).join("")}</select></p>`
        : ""
    }
    <div id="preview"></div>`;
  const show = (terr) => {
    const rows = sheetRows(terr);
    document.getElementById("preview").innerHTML = `
      <h3>${esc(terr.code)} ${esc(terr.name)} (${rows.length} rows)</h3>
      <p><button id="dl" class="big">Download ${esc(terr.code)}.xlsx</button></p>
      <div class="scroll"><table class="sheet"><tr>${SHEET_COLUMNS.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
    document.getElementById("dl").onclick = () => downloadXlsx(terr);
  };
  if (t) show(t);
  const pick = document.getElementById("pick");
  if (pick) pick.onchange = () => pick.value && go("#/sheet/" + enc(pick.value));
  document.getElementById("pdf").onchange = (e) => importFiles([...e.target.files], (terr) => show(terr));
}

// ===== ADMIN (password) =====
// shortcut: the password check runs in the browser, so it only keeps casual users out.
// The real protection is that only Alba admins can export the CSV this page needs.
const ADMIN_HASH = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"; // sha-256 of the password

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let adminData = null; // { fileName, header, records, edits: {Address_ID: text} }

function admin() {
  if (sessionStorage.getItem("th_admin") !== "1") {
    $app.innerHTML = `
      <h2>Admin</h2>
      <p>Enter the admin password.</p>
      <form id="login"><input type="password" id="pw" autocomplete="current-password" inputmode="numeric">
        <button>Unlock</button></form>
      <p id="pwmsg" class="warn"></p>`;
    document.getElementById("pw").focus();
    document.getElementById("login").onsubmit = async (e) => {
      e.preventDefault();
      if ((await sha256(document.getElementById("pw").value)) === ADMIN_HASH) {
        sessionStorage.setItem("th_admin", "1");
        admin();
      } else document.getElementById("pwmsg").textContent = "Wrong password.";
    };
    return;
  }

  const opts = load("th_clean_opts", { keepRv: true, keep411: false, show: "changed" });
  $app.innerHTML = `
    <div class="stophead"><h2>Admin: clean up notes</h2><button id="lock" class="small">Lock</button></div>
    <p>In Alba, export the territory's addresses as CSV and load the file here. Each note is shortened to the
       <b>newest entry</b>. Only the Notes column changes. Everything else stays exactly as exported.</p>
    <p><input type="file" id="csv" accept=".csv,text/csv"></p>
    <fieldset><legend>Rules</legend>
      <label><input type="checkbox" id="keepRv" ${opts.keepRv ? "checked" : ""}> Keep "RV name" / "BS name"</label><br>
      <label><input type="checkbox" id="keep411" ${opts.keep411 ? "checked" : ""}> Keep "Canada411"</label><br>
      <small>Do Not Call addresses and notes with no dates are never changed.</small>
    </fieldset>
    <div id="result"></div>`;

  document.getElementById("lock").onclick = () => {
    sessionStorage.removeItem("th_admin");
    adminData = null;
    admin();
  };
  for (const id of ["keepRv", "keep411"]) {
    document.getElementById(id).onchange = (e) => {
      opts[id] = e.target.checked;
      save("th_clean_opts", opts);
      showResult();
    };
  }
  document.getElementById("csv").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const { header, records } = parseCsv(await f.text());
    if (!header.includes("Notes") || !header.includes("Address_ID")) {
      document.getElementById("result").innerHTML = `<p class="warn">This doesn't look like an Alba address export (no Notes / Address_ID columns).</p>`;
      return;
    }
    adminData = { fileName: f.name, header, records, edits: {} };
    showResult();
  };
  showResult();

  function cleaned(r) {
    const c = cleanNotes(r.Notes, { keepRv: opts.keepRv, keep411: opts.keep411, status: r.Status });
    if (r.Address_ID in adminData.edits) return { ...c, notes: adminData.edits[r.Address_ID], edited: true };
    return c;
  }

  function showResult() {
    const box = document.getElementById("result");
    if (!adminData) return (box.innerHTML = "");
    const rows = adminData.records.map((r) => ({ r, c: cleaned(r) }));
    const changed = rows.filter((x) => x.c.notes !== x.r.Notes);
    const check = rows.filter((x) => x.c.flags.length);
    const list = opts.show === "check" ? check : opts.show === "all" ? rows : changed;
    box.innerHTML = `
      <p><b>${esc(adminData.fileName)}</b>: ${rows.length} addresses, <b>${changed.length}</b> notes shortened,
         <b>${check.length}</b> to check by hand.</p>
      <p>Show:
        <select id="show">
          <option value="changed" ${opts.show === "changed" ? "selected" : ""}>Changed (${changed.length})</option>
          <option value="check" ${opts.show === "check" ? "selected" : ""}>Needs checking (${check.length})</option>
          <option value="all" ${opts.show === "all" ? "selected" : ""}>All (${rows.length})</option>
        </select>
        <button id="dl" class="big">Download cleaned CSV</button></p>
      <div class="scroll"><table>
        <tr><th>Address</th><th>Old notes</th><th>New notes (you can edit)</th></tr>
        ${list
          .map(
            ({ r, c }) => `<tr>
          <td><b>${esc([r.Suite, r.Address].filter(Boolean).join(", "))}</b><br>${esc(r.Name)}<br><small>${esc(r.Status)}</small></td>
          <td><small>${esc(r.Notes)}</small></td>
          <td><textarea data-id="${esc(r.Address_ID)}" rows="3">${esc(c.notes)}</textarea>
            ${c.flags.map((f) => `<div class="warn"><small>&#9888; ${esc(f)}</small></div>`).join("")}
            ${c.edited ? `<small>edited by hand <button class="small" data-undo="${esc(r.Address_ID)}">undo</button></small>` : ""}</td>
        </tr>`
          )
          .join("")}
      </table></div>
      <p><small>Tip: try importing one territory into Alba first to make sure it updates the existing addresses.</small></p>`;

    document.getElementById("show").onchange = (e) => {
      opts.show = e.target.value;
      save("th_clean_opts", opts);
      showResult();
    };
    box.querySelectorAll("textarea[data-id]").forEach((t) => {
      t.onchange = () => {
        adminData.edits[t.dataset.id] = t.value.trim();
        showResult();
      };
    });
    box.querySelectorAll("[data-undo]").forEach((b) => {
      b.onclick = () => {
        delete adminData.edits[b.dataset.undo];
        showResult();
      };
    });
    document.getElementById("dl").onclick = () => {
      const out = adminData.records.map((r) => ({ ...r, Notes: cleaned(r).notes }));
      const blob = new Blob([toCsv(adminData.header, out)], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = adminData.fileName.replace(/\.csv$/i, "") + "-cleaned.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
  }
}

// ===== HELP =====
function help() {
  $app.innerHTML = document.getElementById("help-text").innerHTML;
}

// ---------- start ----------
// names and phone numbers shouldn't sit on a phone forever
const KEEP_DAYS = 30;
function deleteExpired() {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  for (const t of Object.values(territories())) if (!t.loaded || t.loaded < cutoff) deleteTerr(t.code);
}
deleteExpired();
render();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
