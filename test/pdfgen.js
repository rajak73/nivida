// Small PDFs made for the tests, so no bid has to be downloaded from anywhere.
// Everything in them is made up: the bid numbers use the year 2099 and the buyers do not exist.
//
// makePdf(pages) writes a plain PDF 1.4 file:
//   { text: [[x, y, 'words', size?]], links: [{ rect: [x1, y1, x2, y2], url }], image: true }
// `image: true` adds a grey picture and is used, with no text, for a page that looks like a scan.
// gemBid(options) lays text out the way a GeM bid document does (label column, value column, numbered
// buyer terms), which is what the reader in src/extract/gem.js goes by.

const esc = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`);

export function makePdf(pages) {
  const objects = [];
  const add = (body) => objects.push(body) && objects.length; // returns the object number
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // 2: the page tree, filled in below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const image = add(Buffer.concat([Buffer.from('<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n'), Buffer.from([0x99]), Buffer.from('\nendstream')]));
  const kids = [];
  for (const p of pages) {
    const ops = [];
    if (p.image) ops.push('q 420 0 0 560 88 140 cm /Im1 Do Q');
    for (const [x, y, words, size = 9] of p.text || []) ops.push(`BT /F1 ${size} Tf ${x} ${y} Td (${esc(words)}) Tj ET`);
    const stream = ops.join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
    const annots = (p.links || []).map((l) => add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(' ')}] /Border [0 0 0] /A << /S /URI /URI (${esc(l.url)}) >> >>`));
    kids.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 ${image} 0 R >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''} >>`,
      ),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let at = parts[0].length;
  objects.forEach((body, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body), Buffer.from('\nendobj\n')]);
    offsets.push(at);
    at += b.length;
    parts.push(b);
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

/** A page of ordinary sentences, one per line, starting near the top. */
export function textPage(lines, { x = 72, top = 770, step = 16, size = 10 } = {}) {
  return { text: lines.map((l, i) => [x, top - i * step, l, size]) };
}

/** A page with a picture and no text at all: what a scanned page looks like to the reader. */
export const scanPage = () => ({ image: true });

/** A made-up attached file (buyer's ATC, specification, scope of work): numbered points, one page each list. */
export function attachedFile(pagesOfLines) {
  return makePdf(pagesOfLines.map((lines) => (lines === 'scan' ? scanPage() : textPage(lines))));
}

const ROW = 21;

/**
 * A made-up GeM bid document.
 *   number, dated, end, open        the bid number and its dates ("dd-mm-yyyy hh:mm:ss")
 *   turnover, years, emd             table values; leave emd empty for "no EMD"
 *   atc                              buyer's terms: [[heading, body line, body line...], ...]
 *   atcFile                          true adds the row "Buyer uploaded ATC document Click here to view the file" with a link
 *   specFile                         true adds the row "Specification Document | View File" with a link
 *   scopeFile                        a file name such as '1700000001.pdf' adds a "Scope of work" line that names it, with a link
 *   extraText                        more lines for the last page (for example a corrigendum reference)
 */
export function gemBid({
  number = 'GEM/2099/B/1000001',
  dated = '01-01-2099',
  end = '20-01-2099 15:00:00',
  open = '20-01-2099 15:30:00',
  turnover = '10 Lakh (s)',
  years = '3 Year (s)',
  emd = '25000',
  item = 'Office Chair (test item)',
  docs = 'Experience Criteria,Bidder Turnover,Certificate (Requested in ATC)',
  atc = [['Certificates', 'ISO 9001: The bidder must upload a valid ISO 9001 certificate along with the bid.']],
  atcFile = false,
  specFile = false,
  scopeFile = null,
  extraText = [],
} = {}) {
  const p1 = { text: [], links: [] };
  let y = 763;
  p1.text.push([346, y, `Bid Number: ${number}`], [432, 747, `Dated: ${dated}`], [226, 697, 'Bid Document', 12], [245, 659, 'Bid Details', 11]);
  y = 636;
  const row = (label, value) => {
    p1.text.push([45, y, label, 8]);
    if (value !== null) p1.text.push([276, y, value, 8]);
    y -= ROW;
  };
  row('Bid End Date/Time', end);
  row('Bid Opening Date/Time', open);
  row('Bid Offer Validity (From End Date)', '90 (Days)');
  row('Ministry/State Name', 'Ministry Of Testing');
  row('Department Name', 'Department Of Examples');
  row('Organisation Name', 'Example Test Organisation');
  row('Total Quantity', '10');
  row('Item Category', item);
  row('BOQ Title', item);
  if (turnover) row('Minimum Average Annual Turnover of the bidder', turnover);
  if (years) row('Years of Past Experience Required', years);
  row('MSE Exemption for Years of Experience and Turnover', 'No');
  row('Startup Exemption for Years of Experience and Turnover', 'No');
  row('Document required from seller', docs);
  if (emd) {
    row('EMD Detail', null);
    row('Advisory Bank', 'Example Bank');
    row('EMD Amount', emd);
  }
  if (scopeFile) {
    p1.text.push([41, y, `Scope of work and job description of the service to be provided by the bidder:${scopeFile}`, 8]);
    p1.links.push({ rect: [330, y - 2, 420, y + 9], url: `https://files.example.invalid/biddoc/${scopeFile}` });
    y -= ROW;
  }

  const p2 = { text: [], links: [] };
  y = 770;
  if (specFile) {
    p2.text.push([180, y, 'Office Chair Technical Specifications', 10]);
    y -= ROW;
    p2.text.push([47, y, 'Specification Document', 9], [417, y, 'View File', 9]);
    p2.links.push({ rect: [417, y - 2, 458, y + 9], url: 'https://files.example.invalid/BoqDocument/chair_specs_2099.pdf' });
    y -= ROW * 2;
  }
  p2.text.push([150, y, 'Buyer Added Bid Specific Terms and Conditions', 11]);
  y -= ROW;
  atc.forEach(([heading, ...body], i) => {
    p2.text.push([56, y, `${i + 1}.`, 9], [72, y, heading, 9]);
    y -= 14;
    for (const line of body) {
      p2.text.push([72, y, line, 9]);
      y -= 12;
    }
    y -= 9;
  });
  if (atcFile) {
    p2.text.push([56, y, `${atc.length + 1}.`, 9], [72, y, 'Generic', 9]);
    y -= 14;
    p2.text.push([72, y, 'Buyer uploaded ATC document Click here to view the file', 9]);
    p2.links.push({ rect: [215, y - 2, 331, y + 9], url: 'https://files.example.invalid/sla/ATCDocument_2099.pdf' });
    y -= ROW;
  }
  for (const line of extraText) {
    p2.text.push([72, y, line, 9]);
    y -= 12;
  }
  y -= 12;
  p2.text.push([260, y, 'Disclaimer', 11]);
  p2.text.push([72, y - 16, 'The additional terms and conditions have been incorporated by the Buyer after approval of the Competent Authority.', 8]);
  return makePdf([p1, p2]);
}
