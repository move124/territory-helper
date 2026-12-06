// notes.js - the PDF wraps long notes onto several lines.
// This joins wrapped lines back together so each note is one entry.
//   "2023-12-31 Tract \"Ano ang" + "Kaharian ng Diyos\""  ->  one entry

export function noteEntries(notes) {
  const out = [];
  for (const raw of (notes || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const prev = out[out.length - 1];
    const continues =
      prev &&
      (/^[a-z(]/.test(line) || // starts lowercase
        /[,\-–(&]$/.test(prev) || // previous line ends mid-sentence
        (prev.match(/"/g) || []).length % 2 === 1); // unclosed quote
    if (continues) out[out.length - 1] = (prev.endsWith("-") ? prev : prev + " ") + line;
    else out.push(line);
  }
  return out;
}
