// clean.js - shortens messy Alba notes down to the most recent entry.
// All the rules are in cleanNotes() so they're easy to change once the guidelines are confirmed.
//
// Starting rules:
//  1. Split the notes into entries (at " / ", line breaks, and before every date).
//  2. Keep only the entry with the newest date.
//  3. Keep "RV <name>" / "BS <name>" (optional) so the route planner still finds RVs.
//  4. Keep "Canada411" (optional).
//  5. Do Not Call addresses and notes with no dates are left alone and marked for checking.

import { RV_RE, isMine } from "./parse.js";

// dates like 2026-10-31, 2026/03/26, 2026.03.26, 7/5/25, 06/06/2026
const DATE = /\b(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,3})|(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2}))\b/g;

function toIso(m) {
  let y, mo, d;
  if (m[1]) [y, mo, d] = [m[1], m[2], m[3]];
  else [mo, d, y] = [m[4], m[5], m[6].length === 2 ? "20" + m[6] : m[6]]; // shortcut: assumes M/D/Y, which is what the exports use
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0").slice(0, 2)}`;
}

const CANADA411 = /\bcanada\s?4?11\b/gi;
// Memorial (MI) and convention (RC) invitation codes: MI26, mi2026, RC 2025, 2025RC
const CAMPAIGN = /\b(?:(mi|rc)\s?(20\d\d|\d\d)|(20\d\d)\s?(rc|mi))\b/gi;
// campaign codes that carry a year: MI26, mi2026, RC26, RC 2025, 2025RC, wp21.2
const CODE_YEAR = /\b(?:(?:mi|rc|wp|kt)\s?(20\d\d|\d\d)|(20\d\d)\s?(?:rc|mi))\b/gi;

function tidy(s) {
  return s.replace(/\s+/g, " ").replace(/^[\s,;:/-]+|[\s,;:/-]+$/g, "").trim();
}

// split notes into entries
export function splitEntries(notes) {
  const pieces = notes.split(/\s+\/\s+|\s*\n\s*|\s+\/$|^\/\s+/).map(tidy).filter(Boolean);
  const out = [];
  for (const p of pieces) {
    // cut before every date (except one at the very start)
    const starts = [...p.matchAll(DATE)].map((m) => m.index).filter((i) => i > 0);
    let last = 0;
    for (const s of [...starts, p.length]) {
      const part = tidy(p.slice(last, s));
      if (part) out.push(part);
      last = s;
    }
  }
  // "2025-07-12 / NH RC2025": a date on its own belongs with the next piece
  const merged = [];
  for (let i = 0; i < out.length; i++) {
    const onlyDate = new RegExp("^" + DATE.source + "$").test(out[i]);
    if (onlyDate && out[i + 1] && !new RegExp("^" + DATE.source).test(out[i + 1])) {
      merged.push(out[i] + " " + out[i + 1]);
      i++;
    } else merged.push(out[i]);
  }
  return merged;
}

function dateOf(entry) {
  const m = [...entry.matchAll(DATE)][0];
  return m && m.index === 0 ? toIso(m) : null;
}

// returns { notes, changed, flags: [reasons to check by hand] }
export function cleanNotes(notes, opts = {}) {
  const { keepRv = true, keep411 = false, status = "" } = opts;
  const original = notes || "";
  const flags = [];
  if (!original.trim()) return { notes: original, changed: false, flags };
  if (/not\s*call/i.test(status)) {
    return { notes: original, changed: false, flags: ["Do Not Call - left as is"] };
  }

  const entries = splitEntries(original);
  const dated = entries.map((e) => ({ e, d: dateOf(e) })).filter((x) => x.d);
  if (!dated.length) {
    return { notes: original, changed: false, flags: ["No dates - left as is"] };
  }
  dated.sort((a, b) => b.d.localeCompare(a.d));
  let newest = dated[0].e;

  // "MI26" / "RC2025" are often added with no date. Guess when: Memorial invitations start in March,
  // convention invitations in June. If that's newer than every dated entry, it's the most recent thing.
  let guess = null;
  for (const e of entries) {
    for (const m of e.matchAll(CAMPAIGN)) {
      const y = parseInt(m[2] || m[3], 10);
      const year = y < 100 ? 2000 + y : y;
      const kind = (m[1] || m[4]).toUpperCase();
      const d = `${year}-${kind === "MI" ? "03" : "06"}-01`;
      if (d > dated[0].d && (!guess || d > guess.d)) {
        guess = { d, code: tidy(m[0]), kind, year, text: dateOf(e) ? tidy(m[0]) : e };
      }
    }
  }
  if (guess) {
    newest = guess.text;
    flags.push(`"${guess.code}" has no date - guessed ${guess.kind === "MI" ? "March" : "June"} ${guess.year}, newer than ${dated[0].d}`);
  }

  const extras = [];
  const rv = original.match(RV_RE);
  if (keepRv && rv) {
    const type = /^b/i.test(rv[1]) ? "BS" : "RV";
    extras.push(`${type} ${tidy(rv[3])}`);
    flags.push(`Check RV/BS name: "${tidy(rv[0])}"`);
  }
  if (keep411 && CANADA411.test(original)) extras.push("Canada411");

  // take RV / Canada411 text out of the kept entry (it's added back separately, or dropped)
  newest = tidy(newest.replace(RV_RE, "").replace(CANADA411, ""));

  // other codes with a year (wp, kt) can't be dated: just point them out if their year is newer
  const keptYear = parseInt((guess ? guess.d : dated[0].d).slice(0, 4), 10);
  const elsewhere = entries.filter((x) => x !== dated[0].e).join(" ");
  const newer = new Set();
  for (const m of elsewhere.matchAll(CODE_YEAR)) {
    const y = parseInt(m[1] || m[2], 10);
    if ((y < 100 ? 2000 + y : y) > keptYear) newer.add(tidy(m[0]));
  }
  if (newer.size) flags.push(`${[...newer].map((c) => `"${c}"`).join(", ")} may be newer than the kept entry`);

  const result = [...extras, newest].join(" / ");
  return { notes: result, changed: result !== original, flags };
}

// --- self-check (runs in node: node js/clean.js) ---
if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("clean.js")) {
  const assert = (await import("node:assert")).strict;
  assert.equal(cleanNotes("2026-10-31 NH / MI26, 2025-07-12 NH 2025RC").notes, "2026-10-31 NH");
  assert.equal(cleanNotes("2025-07-12 / NH RC2025 / 2025-12-13 NH").notes, "2025-12-13 NH");
  assert.equal(cleanNotes("RV by Ruth Austria  / 2026-11-07 NH").notes, "RV Ruth Austria / 2026-11-07 NH");
  assert.equal(cleanNotes("RV by Ruth Austria  / 2026-11-07 NH", { keepRv: false }).notes, "2026-11-07 NH");
  assert.equal(cleanNotes("Canada411 / 2026-10-31 NH", { keep411: true }).notes, "Canada411 / 2026-10-31 NH");
  assert.equal(cleanNotes("2026-07-25 RC26, Canada411 2025-12-13 NH").notes, "2026-07-25 RC26");
  assert.equal(cleanNotes("Request - Do not call", { status: "Do not call" }).changed, false);
  assert.equal(cleanNotes("Please find name").changed, false);
  // undated campaign code newer than every date wins
  assert.equal(cleanNotes("2025-04-05 NH 2023-08-11 visited MI26").notes, "MI26");
  assert.equal(cleanNotes("2025-03-16 NH, left mi25 / Side door MI26").notes, "Side door MI26");
  assert.equal(cleanNotes("MI26, 2025-12-13 NH / 2025-07-12 RC25").notes, "MI26");
  assert.ok(cleanNotes("MI26, 2025-12-13 NH").flags.some((f) => f.includes("guessed March 2026")));
  // ...but not when a dated entry is newer than the guess
  assert.equal(cleanNotes("2026-10-31 (C) T-sfr-TG / 2025-07-12 RC 2025 MI26").notes, "2026-10-31 (C) T-sfr-TG");
  assert.equal(cleanNotes("2026-07-25 RC26, 2025-07-12 NH 2025RC MI26").notes, "2026-07-25 RC26");
  assert.equal(cleanNotes("RV Diocena Alay-ay 2025-04-05 NH, left mi25 2021-03-17 mi21 mi26").notes, "RV Diocena Alay-ay / mi26");
  assert.equal(cleanNotes("7/5/25 RC 25 / 2025-03-29 MI25").notes, "7/5/25 RC 25");
  // whose RV is it?
  assert.ok(isMine("Ruth A.", "Ruth Austria"));
  assert.ok(isMine("Alma", "Alma Montero"));
  assert.ok(isMine("Alma Montero", "alma"));
  assert.ok(isMine("Lorna Gamboa", "Lorna Gamboa"));
  assert.ok(!isMine("Remy Delos Reyes", "Lorna Gamboa"));
  assert.ok(!isMine("Ruth Austria", "Rose Doromal"));
  assert.ok(!isMine("Ruth Austria", "Ruth Bautista"));
  console.log("clean.js self-check OK");
}
