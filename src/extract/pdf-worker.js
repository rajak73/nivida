// Worker thread: read one PDF off the main thread so a slow or hostile file never stalls other requests.
import { parentPort, workerData } from 'node:worker_threads';
import { extractPdf, PdfError } from './pdftext.js';

try {
  const out = await extractPdf(Buffer.from(workerData.data), { maxPages: workerData.maxPages });
  parentPort.postMessage({ ok: true, out });
} catch (e) {
  parentPort.postMessage({ ok: false, pdfError: e instanceof PdfError, message: e?.message || String(e) });
}
