// sheet.js - makes an Excel file (.xlsx) from a territory, sorted by address
// uses SheetJS (lib/xlsx.mini.min.js, loaded in index.html as window.XLSX)

import { compareAddresses } from "./parse.js";
import { noteEntries } from "./notes.js";

export const SHEET_COLUMNS = ["Address", "Unit", "City", "Postal Code", "Name", "Phone", "Status", "Language", "Last Contacted", "RV / BS", "Notes", "Map Letter", "Alba ID"];

export function sheetRows(terr) {
  const sorted = terr.addresses.slice().sort(compareAddresses);
  return sorted.map((a) => [
    [a.number, a.street].filter(Boolean).join(" "),
    a.unit,
    a.city,
    a.postal,
    a.name,
    a.phone,
    a.status,
    a.language,
    a.contacted,
    a.tags.map((t) => `${t.type} ${t.who}`).join(", "),
    noteEntries(a.notes).join(" | "),
    a.letter,
    a.albaId,
  ]);
}

export function downloadXlsx(terr) {
  const XLSX = window.XLSX;
  const rows = sheetRows(terr);
  const ws = XLSX.utils.aoa_to_sheet([SHEET_COLUMNS, ...rows]);
  ws["!cols"] = [28, 8, 14, 10, 28, 16, 11, 12, 14, 24, 80, 7, 10].map((w) => ({ wch: w }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: SHEET_COLUMNS.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  const sheetName = (terr.code || "Territory").replace(/[\\/?*[\]:]/g, "").slice(0, 31);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const fileName = `${terr.code}${terr.name ? " - " + terr.name : ""}.xlsx`.replace(/[\\/:*?"<>|]/g, "");
  XLSX.writeFile(wb, fileName);
}
