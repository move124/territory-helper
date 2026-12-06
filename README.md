# Territory Helper

A simple web app for working Alba territories.

1. **Route planner** – load a territory PDF from Alba, pick a starting point, and get the best driving order.
   Buildings close together become one "park and walk" stop. Your own RVs / Bible studies are found
   from the notes (e.g. `RV Lorna Gamboa`); other people's are skipped. Each stop opens in Google Maps,
   Apple Maps or Waze, with Back / Next buttons and NH / Done marks.
2. **PDF → Spreadsheet** – turns a territory PDF into an Excel file sorted by address.

Everything runs in the browser. No server, no accounts. Territory data is saved only on the device.
Street addresses (no names/phones) are sent to OpenStreetMap Nominatim to find them on the map, and map
points to the public OSRM server for driving times.

PDFs saved with Chrome's "Save as PDF" are read directly. PDFs from "Microsoft Print to PDF" are read
with text recognition (Tesseract), which is slower and may make small mistakes.

## Files
- `index.html`, `style.css` – the page
- `js/parse.js` – reads the Alba table out of the PDF text
- `js/pdfread.js` – gets text out of the PDF (pdf.js), or OCR (tesseract.js) if there is none
- `js/route.js` – map lookup, grouping and route order
- `js/sheet.js`, `js/notes.js` – spreadsheet export
- `js/app.js` – the screens
- `lib/` – pdf.js, SheetJS, tesseract.js (see their LICENSE files)

## Running it locally
Any static web server, e.g. `python3 -m http.server`, then open http://localhost:8000.
When you change files, bump `VERSION` in `sw.js` so installed phones pick up the update.
