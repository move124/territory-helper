// csv.js - read and write CSV files (handles quotes, commas and line breaks inside fields)

import { parseAddress, findTags, normalizeStatus, compareAddresses } from "./parse.js";
import { splitEntries } from "./clean.js";

export function parseCsv(text) {
  text = text.replace(/^﻿/, ""); // Alba's export starts with a BOM
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift() || [];
  const records = rows
    .filter((r) => r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
  return { header, records };
}

export function toCsv(header, records) {
  const cell = (v) => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [header.map(cell).join(",")];
  for (const r of records) lines.push(header.map((h) => cell(r[h])).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n"; // BOM so Excel keeps accents (ñ, é)
}

// ---------- Alba address export -> territories (same shape parse.js makes from a PDF) ----------

function letters(n) {
  let s = "";
  for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function phone(p) {
  const d = String(p || "").replace(/\D/g, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(p || "");
}

// one territory per Territory_ID in the file
export function albaCsvToTerritories(text) {
  const { header, records } = parseCsv(text);
  if (!header.includes("Address_ID") || !header.includes("Address")) {
    throw new Error("This CSV doesn't look like an Alba address export (no Address_ID / Address columns).");
  }
  const byTerr = new Map();
  for (const r of records) {
    const code = r.Territory_ID || "Territory";
    if (!byTerr.has(code)) byTerr.set(code, []);
    const a = parseAddress(r.Address || "");
    // Alba sometimes has the house number typed in Suite ("16" + "Damask Ave")
    const numInSuite = !a.number && /^\d+[A-Za-z]?$/.test((r.Suite || "").trim());
    const tags = findTags(splitEntries([r.Notes, r.Notes_private].filter(Boolean).join(" / ")).join("\n"));
    const lat = parseFloat(r.Latitude);
    const lon = parseFloat(r.Longitude);
    byTerr.get(code).push({
      albaId: r.Address_ID,
      status: normalizeStatus(r.Status || ""),
      language: r.Language || "",
      name: r.Name || "",
      phone: phone(r.Telephone),
      contacted: r.Contacted || "",
      address: [r.Suite, r.Address, r.City, r.Province, r.Postal_code].filter(Boolean).join(", "),
      unit: numInSuite ? "" : r.Suite || a.unit,
      number: numInSuite ? r.Suite.trim() : a.number,
      street: a.street,
      city: r.City || "",
      province: r.Province || "",
      postal: r.Postal_code || "",
      notes: splitEntries(r.Notes || "").join("\n"),
      // private notes are where many RVs are written, so read RV/BS names from both (once each)
      tags: tags.filter((t, i) => tags.findIndex((x) => x.type === t.type && x.who.toLowerCase() === t.who.toLowerCase()) === i),
      lat: isFinite(lat) ? lat : null,
      lon: isFinite(lon) ? lon : null,
    });
  }
  return [...byTerr].map(([code, addresses]) => {
    addresses.sort(compareAddresses).forEach((a, i) => (a.letter = letters(i)));
    return { code, name: "", info: "", notes: "", expected: null, addresses, warnings: [] };
  });
}
