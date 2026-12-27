import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import * as worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
import { toLines } from './parse.js';
globalThis.pdfjsWorker ??= worker; // runs in the page, so the app stays a single file

export async function pdfLines(buf) {
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, isEvalSupported: false, verbosity: 0 }), doc = await task.promise;
  const items = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p), vp = page.getViewport({ scale: 1 }), tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!it.str?.trim()) continue;
      const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
      items.push({ t: it.str, x0: x, x1: x + it.width, y, h: it.height || Math.hypot(it.transform[2], it.transform[3]) || 8, page: p });
    }
  }
  await task.destroy();
  return toLines(items);
}
