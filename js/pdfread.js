// pdfread.js
// Reads a PDF file and returns pages of positioned text ("items") for parse.js.
// If the PDF has no real text (e.g. made with "Microsoft Print to PDF"),
// it falls back to OCR (text recognition) with Tesseract.

import * as pdfjs from "../lib/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../lib/pdf.worker.min.mjs", import.meta.url).href;

// onStatus(text) is called with progress messages
export async function readPdf(file, onStatus = () => {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  onStatus(`Reading ${doc.numPages} page(s)...`);

  const pages = [];
  let textCount = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((i) => i.str && i.str.trim())
      .map((i) => ({ str: i.str, x: i.transform[4], y: vp.height - i.transform[5], h: i.height }));
    textCount += items.length;
    pages.push({ width: vp.width, height: vp.height, items });
  }

  // a real Alba print has hundreds of text pieces; a "picture" PDF has none
  if (textCount >= 20) return { pages, ocr: false };

  onStatus("This PDF has no text in it (probably saved with 'Microsoft Print to PDF'). Using text recognition instead - this takes a bit...");
  const ocrPages = await ocrDocument(doc, onStatus);
  return { pages: ocrPages, ocr: true };
}

let tesseractLoaded = null;
function loadTesseract() {
  if (!tesseractLoaded) {
    tesseractLoaded = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL("../lib/tesseract/tesseract.min.js", import.meta.url).href;
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => reject(new Error("Could not load the text recognition library."));
      document.head.appendChild(s);
    });
  }
  return tesseractLoaded;
}

async function ocrDocument(doc, onStatus) {
  const Tesseract = await loadTesseract();
  const base = new URL("../lib/tesseract/", import.meta.url).href;
  onStatus("Loading text recognition...");
  const worker = await Tesseract.createWorker("eng", 1, {
    workerPath: base + "worker.min.js",
    corePath: base,
    langPath: base.replace(/\/$/, ""),
    gzip: true,
    workerBlobURL: false,
  });
  // sparse text mode: finds words anywhere on the page (good for tables)
  await worker.setParameters({ tessedit_pageseg_mode: "11" });

  const SCALE = 300 / 72; // render at 300 dpi
  const pages = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      onStatus(`Text recognition: page ${p} of ${doc.numPages}...`);
      const page = await doc.getPage(p);
      const vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const { data } = await worker.recognize(canvas, {}, { blocks: true, text: false });
      const items = [];
      for (const b of data.blocks || [])
        for (const para of b.paragraphs)
          for (const line of para.lines)
            for (const w of line.words) {
              if (!w.text.trim()) continue;
              items.push({
                str: w.text,
                x: w.bbox.x0 / SCALE,
                y: w.bbox.y1 / SCALE,
                h: (w.bbox.y1 - w.bbox.y0) / SCALE,
              });
            }
      pages.push({ width: vp1.width, height: vp1.height, items });
      canvas.width = canvas.height = 0; // free memory (phones)
    }
  } finally {
    await worker.terminate();
  }
  return pages;
}
