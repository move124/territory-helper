// parse.js
// Turns the text of an Alba "Print territory" PDF into a list of addresses.
// It works on "items": pieces of text with a position on the page.
//   item = { str, x, y, h }   (x,y in PDF points, y measured from the TOP of the page)
// Both the normal PDF reader and the OCR reader produce items like this,
// so the same code works for both.

const COLS = ["id", "status", "language", "name", "address", "notes"];

// ---------- helpers ----------

function clean(s) {
  return s.replace(/\s+/g, " ").trim();
}

// group items into lines (same y), then sort each line left -> right
function toLines(items) {
  const sorted = items.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    const tol = Math.max(2.5, (it.h || 7) * 0.45);
    if (last && Math.abs(it.y - last.y) <= tol) {
      last.items.push(it);
    } else {
      lines.push({ y: it.y, items: [it] });
    }
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    l.text = clean(l.items.map((i) => i.str).join(" "));
  }
  return lines.filter((l) => l.text);
}

// find the table header line on a page and return column x positions
function findHeader(items) {
  const lines = toLines(items);
  for (const l of lines) {
    const up = l.text.toUpperCase();
    if (up.includes("STATUS") && up.includes("ADDRESS") && up.includes("NOTES")) {
      const xOf = (word) => {
        const it = l.items.find((i) => i.str.toUpperCase().replace(/[^A-Z]/g, "").startsWith(word));
        return it ? it.x : null;
      };
      const cols = {
        id: Math.min(...l.items.map((i) => i.x)),
        status: xOf("STATUS"),
        language: xOf("LANGUAGE"),
        name: xOf("NAME"),
        address: xOf("ADDRESS"),
        notes: xOf("NOTES"),
      };
      if (cols.status == null || cols.address == null || cols.notes == null) continue;
      // fill in any column OCR missed by guessing from its neighbours
      if (cols.language == null) cols.language = cols.status + (cols.name ?? cols.address - cols.status) * 0.3;
      if (cols.name == null) cols.name = (cols.language + cols.address) / 2;
      return { y: l.y, cols };
    }
  }
  return null;
}

function colOf(x, cols) {
  let found = "id";
  for (const c of COLS) {
    if (cols[c] != null && x >= cols[c] - 3) found = c;
  }
  return found;
}

// ---------- address helpers (also used for sorting / grouping) ----------

const STREET_TYPES = {
  av: "Ave", ave: "Ave", avenue: "Ave",
  st: "St", street: "St",
  rd: "Rd", road: "Rd",
  dr: "Dr", drive: "Dr",
  blvd: "Blvd", boulevard: "Blvd",
  cres: "Cres", crescent: "Cres", cr: "Cres",
  crt: "Crt", ct: "Crt", court: "Crt",
  pl: "Pl", place: "Pl",
  ln: "Lane", lane: "Lane",
  cir: "Circle", circle: "Circle",
  gdns: "Gdns", gardens: "Gdns",
  pkwy: "Pkwy", parkway: "Pkwy",
  terr: "Terr", ter: "Terr", terrace: "Terr",
  sq: "Sq", square: "Sq",
  trl: "Trail", trail: "Trail",
  way: "Way", hts: "Hts", heights: "Hts", gate: "Gate", grv: "Grove", grove: "Grove",
};

// "1393 Wilson Av" -> "1393 Wilson Ave"
function tidyStreet(street) {
  const words = clean(street).split(" ");
  const out = words.map((w, i) => {
    const key = w.toLowerCase().replace(/\.$/, "");
    if (i > 0 && STREET_TYPES[key]) return STREET_TYPES[key];
    return w;
  });
  return out.join(" ");
}

const POSTAL = /^[A-Za-z]\d[A-Za-z]\s?\d[A-Za-z]\d$/;

// "110, 1393 Wilson Av, North York, ONTARIO, M3M 1H6"
//  -> { unit:"110", number:"1393", street:"Wilson Ave", city:"North York", province:"ONTARIO", postal:"M3M 1H6" }
export function parseAddress(raw) {
  const res = { raw, unit: "", number: "", street: "", city: "", province: "", postal: "" };
  let parts = raw.split(",").map(clean).filter(Boolean);
  if (parts.length && POSTAL.test(parts[parts.length - 1])) {
    res.postal = parts.pop().toUpperCase().replace(/^(...)\s?(...)$/, "$1 $2");
  }
  // first part is a unit if it doesn't look like "123 Some Street"
  if (parts.length > 1 && !/^\d+[A-Za-z]?\s+\D/.test(parts[0]) && /^\d+[A-Za-z]?\s+\D/.test(parts[1])) {
    res.unit = parts.shift().replace(/^(unit|apt|suite|#)\s*/i, "");
  }
  let streetPart = parts.shift() || "";
  // "1393 Wilson Ave Apt 110" or "1393 Wilson Ave #110"
  const aptMatch = streetPart.match(/^(.*?)\s+(?:apt\.?|unit|suite|#)\s*(\S+)$/i);
  if (aptMatch && !res.unit) {
    streetPart = aptMatch[1];
    res.unit = aptMatch[2];
  }
  // "12-345 Main St" style (unit-number)
  const dash = streetPart.match(/^(\w+)\s*-\s*(\d+[A-Za-z]?)\s+(.*)$/);
  if (dash && !res.unit) {
    res.unit = dash[1];
    streetPart = dash[2] + " " + dash[3];
  }
  const m = streetPart.match(/^(\d+[A-Za-z]?)\s+(.*)$/);
  if (m) {
    res.number = m[1];
    res.street = tidyStreet(m[2]);
  } else {
    res.street = tidyStreet(streetPart);
  }
  res.city = parts.shift() || "";
  res.province = parts.shift() || "";
  if (res.unit === "?") res.unit = "?";
  return res;
}

// "1393 Wilson Ave, North York, ONTARIO" (no unit) - used for maps links
export function buildingAddress(a) {
  const first = [a.number, a.street].filter(Boolean).join(" ");
  return [first, a.city, a.province].filter(Boolean).join(", ");
}

// same building = same key
export function buildingKey(a) {
  // city left out on purpose: Alba mixes "Toronto" and "North York" for the same building
  return (a.number + " " + a.street).toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

function numPart(s) {
  const m = String(s || "").match(/\d+/);
  return m ? parseInt(m[0], 10) : -1;
}

// sort by street name, then building number, then unit
export function compareAddresses(a, b) {
  const s = a.street.toLowerCase().localeCompare(b.street.toLowerCase());
  if (s) return s;
  const n = numPart(a.number) - numPart(b.number);
  if (n) return n;
  const c = a.city.toLowerCase().localeCompare(b.city.toLowerCase());
  if (c) return c;
  const u = numPart(a.unit) - numPart(b.unit);
  if (u) return u;
  return String(a.unit).localeCompare(String(b.unit));
}

// ---------- RV / BS ----------

const FILLER = new Set(["by", "sister", "brother", "sis", "bro"]);
function nameTokens(s) {
  return s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w && !FILLER.has(w));
}

// "RV Alma Montero", "RV - Cecilia Rosario", "RV by Ruth Austria", "R.V. BY SISTER ARCILLA", "BS Lorna Gamboa"
export const RV_RE = /\b(R\.?\s?V\.?|B\.?\s?S\.?)(?:\s*(?:by|-|:))?\s+((?:sister|brother|sis\.?|bro\.?)\s+)?([A-Z][\w.'-]*(?:\s+(?!through\b|by\b)[A-Z][\w.'-]*){0,3})/i;

// finds RV / BS mentions anywhere in the notes (one per line)
export function findTags(notes) {
  const tags = [];
  for (const line of (notes || "").split("\n")) {
    const m = line.match(RV_RE);
    if (m) {
      tags.push({ type: /^b/i.test(m[1]) ? "BS" : "RV", who: clean(m[3]) });
      continue;
    }
    // "Alma RV" style (name first)
    const m2 = line.match(/^\s*([A-Za-z][A-Za-z.\s]{1,40}?)\s*[-:]?\s+(RV|BS)\s*$/i);
    if (m2 && m2[1].trim().split(/\s+/).length <= 4) {
      tags.push({ type: m2[2].toUpperCase(), who: clean(m2[1]) });
    }
  }
  return tags;
}

// does the RV/BS name in the notes belong to the person using the app?
// "Ruth A." matches "Ruth Austria", "Alma" matches "Alma Montero", "Alma" (typed) matches "Alma Montero".
// The first names must match, then every word of the shorter name must match a word of the longer one.
export function isMine(who, myName) {
  const mine = nameTokens(myName);
  const theirs = nameTokens(who);
  if (!mine.length || !theirs.length) return false;
  const same = (a, b) => a === b || (a.length === 1 && b[0] === a) || (b.length === 1 && a[0] === b) ||
    (a.length > 2 && b.startsWith(a)) || (b.length > 2 && a.startsWith(b));
  if (!same(mine[0], theirs[0])) return false;
  const [short, long] = mine.length <= theirs.length ? [mine, theirs] : [theirs, mine];
  return short.every((t) => long.some((x) => same(t, x)));
}

// ---------- main parser ----------

// pages = [ { items:[...], width, height } ]
export function parsePages(pages, filename = "") {
  const terr = {
    code: "",
    name: "",
    info: "",
    notes: "",
    expected: null,
    addresses: [],
    warnings: [],
  };

  // territory code + name from the title line on page 1 (biggest text above the table)
  const p1 = pages[0];
  const p1Header = p1 && findHeader(p1.items);
  if (p1) {
    const lines = toLines(p1.items.filter((i) => !p1Header || i.y < p1Header.y));
    for (const l of lines) {
      const t = l.text;
      let m;
      if (!terr.expected && (m = t.match(/(\d+)\s+address(es)?\b/i))) {
        terr.expected = parseInt(m[1], 10);
        terr.info = t;
      }
      if ((m = t.match(/^Notes:\s*(.*)$/i))) terr.notes = m[1];
      if (!terr.code && (m = t.match(/Print\s*-\s*(\S+)\s*\|\s*Alba/i))) terr.code = m[1];
    }
    // title: line with the largest text, below the map
    const big = lines.filter((l) => l.items.some((i) => (i.h || 0) >= 10) && !/Print\s*-/.test(l.text));
    const title = big.find((l) => /^[A-Z]{1,4}\d+[A-Za-z]?\b/.test(l.text)) || null;
    if (title) {
      const m = title.text.match(/^([A-Z]{1,4}\d+[A-Za-z]?)\W*(.*)$/);
      if (m) {
        if (!terr.code) terr.code = m[1];
        terr.name = clean(m[2].replace(/^[^A-Za-z]+/, "").replace(/(\s+(\S{1,2}|[^A-Za-z\s]+\S*))+$/, ""));
      }
    }
    // OCR fallback: any line that has "E28" like token followed by words, just before "N addresses"
    if (!terr.code) {
      for (const l of lines) {
        const m = l.text.match(/\b([A-Z]{1,4}\d{1,3}[a-z]?)\b\W+([A-Z][A-Za-z].*)$/);
        if (m && !/address/i.test(l.text)) {
          terr.code = m[1];
          terr.name = clean(m[2]).replace(/(\s+(\S{1,2}|[^A-Za-z\s]+\S*))+$/, "");
          break;
        }
      }
    }
  }
  if (!terr.code) {
    const m = filename.match(/([A-Z]{1,4}\d+[A-Za-z]?)/);
    if (m) terr.code = m[1];
  }
  if (!terr.code) terr.code = "Territory";

  // collect rows from every page
  let cols = null;
  const rows = [];
  let current = null;
  for (const page of pages) {
    // "In the Area" = other congregations' addresses nearby. Not ours, so stop there.
    const areaLine = toLines(page.items).find((l) => /^in the area$/i.test(l.text) || /\bCONGREGATION\b/.test(l.text));
    const header = findHeader(page.items.filter((i) => !areaLine || i.y < areaLine.y - 1));
    if (header) cols = header.cols;
    if (!cols) continue;
    const startY = header ? header.y + 3 : 0;
    const footerY = Math.min((page.height || 792) - 24, areaLine ? areaLine.y - 1 : Infinity);
    const body = page.items.filter(
      (i) => i.y > startY && i.y < footerY && !/^https?:\/\//.test(i.str) && !/^\d+\/\d+$/.test(i.str.trim())
    );
    // a row starts at the Alba number (5-9 digits) in the ID column
    const anchors = body
      .filter((i) => colOf(i.x, cols) === "id" && /^\d{5,9}$/.test(i.str.trim()))
      .sort((a, b) => a.y - b.y);
    const items = body.slice().sort((a, b) => a.y - b.y);
    let ai = 0;
    for (const it of items) {
      // start a new row when we reach the next anchor (allow text a bit above it)
      while (ai < anchors.length && it.y >= anchors[ai].y - 4) {
        current = { albaId: anchors[ai].str.trim(), y: anchors[ai].y, cells: { id: [], status: [], language: [], name: [], address: [], notes: [] } };
        rows.push(current);
        ai++;
      }
      if (!current) continue; // text before the first row
      if (it === anchors[ai - 1]) continue;
      current.cells[colOf(it.x, cols)].push(it);
    }
    if (areaLine) break;
  }

  const letters = (n) => {
    // A..Z, AA..AZ, BA..
    let s = "";
    n++;
    while (n > 0) {
      const r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };

  rows.forEach((row, idx) => {
    const lines = {};
    for (const c of COLS) lines[c] = toLines(row.cells[c]).map((l) => l.text);

    // Alba letters always go A, B, C ... so only trust a letter that fits the order
    const idText = lines.id.join(" ");
    const lm = idText.match(/\b([A-Z]{1,2})\b/);
    const expected = letters(idx);
    const letter = lm && lm[1] === expected ? lm[1] : expected;

    const status = clean(lines.status.join(" "));
    const language = clean(lines.language.join(" "));

    const phones = [];
    const names = [];
    let contacted = "";
    for (const l of lines.name) {
      const cm = l.match(/Contacted\s+(.*)$/i);
      if (cm) {
        contacted = clean(cm[1]);
        continue;
      }
      const pm = l.match(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/g);
      if (pm) {
        phones.push(...pm.map(clean));
        const rest = clean(l.replace(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/g, ""));
        if (rest && /[A-Za-z]/.test(rest)) names.push(rest);
        continue;
      }
      if (/^[✓v/]\s*$/.test(l)) continue;
      names.push(l);
    }
    let name = clean(names.join(" ").replace(/,\s*$/, ""));
    name = name.replace(/\s+,/g, ",");

    // address lines: join, but don't put a space before commas
    const addrRaw = clean(lines.address.join(" ")).replace(/\s+,/g, ",").replace(/,(?=\S)/g, ", ");
    const addr = parseAddress(addrRaw);

    const notes = lines.notes.join("\n");
    const tags = findTags(notes);

    terr.addresses.push({
      letter,
      albaId: row.albaId,
      status: normalizeStatus(status),
      language,
      name,
      phone: phones.join(", "),
      contacted,
      address: addrRaw,
      unit: addr.unit,
      number: addr.number,
      street: addr.street,
      city: addr.city,
      province: addr.province,
      postal: addr.postal,
      notes,
      tags,
    });
  });

  if (terr.expected && terr.expected !== terr.addresses.length) {
    terr.warnings.push(`The PDF says ${terr.expected} addresses but ${terr.addresses.length} were found. Please check the list.`);
  }
  if (!terr.addresses.length) {
    terr.warnings.push("No addresses were found in this PDF. Is it an Alba territory print-out?");
  }
  return terr;
}

export function normalizeStatus(s) {
  const t = s.toLowerCase();
  if (t.includes("not") && t.includes("call")) return "Do Not Call";
  if (t.includes("valid")) return "Valid";
  if (t.includes("new")) return "New";
  return s;
}
