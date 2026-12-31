# Nivida — the bid desk for government-tender consultants

**Nivida** (निविदा, "tender") lets a GeM / government-tender consultant run their whole practice in one place:

- **Client vault** — each seller's GST, Udyam, ISO, OEM authorisations, turnover and experience, with expiry alerts and CSV import. Sellers give consent by **OTP on their own phone** (DPDP Act); withdrawing vault consent deletes their files.
- **One bid upload checks every client** — Nivida reads the GeM bid PDF (both the 2024 and 2026 layouts), including the buyer-added terms (ATC), and gives each client **Go / Check / No-go** with a "missing" list. **Every item is cited to its page and clause.** Clients whose product categories match the bid are offered first, and each client page lists the open bids that match.
- **What we read and did not read** — every checklist and client note starts with this block: each uploaded file with its page count, each other buyer file the main bid PDF links to or names (ATC file, specification, scope of work, BOQ, any "View File" link) marked *uploaded* or *not uploaded, not read*, and each page that is a scan or image and was not read. There is no OCR. While a buyer's ATC file is missing or has unread pages, the special-terms section stays at Check and cannot be marked Go (`src/extract/coverage.js`).
- **Bid pack** — one bid is one main bid PDF plus any number of the buyer's other files (ATC, specification, scope of work, BOQ) and corrigenda, uploaded together or added later. There is one checklist per pack, **every line cites file name and page**, and a pack counts once against any quota however many files or corrigenda it has. The upload screen shows the size limits (`PACK_MAX_FILES`, `PACK_MAX_TOTAL_MB`, `MAX_UPLOAD_MB`).
- **Corrigenda** — upload the amended bid: see exactly what changed; every client is re-checked. A corrigendum that came as a separate notice is kept as a file of the pack with a line to read it; it never replaces the bid document.
- **Deadlines** — bid end/opening, pre-bid, the 4-day ATC objection window, hard-copy delivery, the 48-hour window after a technical rejection, document expiry, contract dates; reminders by email (and WhatsApp for people who opted in).
- **Client notes under the consultant's own name** in English, Hindi and Gujarati, printable and shareable on WhatsApp. A note shows only the consultant's firm name and phone; the product name is nowhere on it (`test/note.test.js` searches every output for it).
- **After winning** — contracts, CRAC, invoice, the buyer's payment deadline, ageing, and a GeM-incident / CPGRAMS complaint draft.
- **Billing your clients** — GST invoices with your own UPI QR (money goes straight to you).
- **Plans and metering**, admin console, extraction-feedback queue.

What it never does: ask for or store portal passwords/OTPs, scrape the portal, or claim to replace reading the official document.

### Parts that are switched off by default

The client list (client vault, per-client checks, client reports), contracts and invoices are **off** unless their switch is set: `FEATURE_CLIENT_LIST=1`, `FEATURE_CONTRACTS=1`, `FEATURE_INVOICES=1` (contracts and invoices also need the client list). Their code and stored data are untouched while they are off; their pages answer "not found" and their menu entries are hidden.

With the client list off, a bid needs only a free-text label such as "Client A". The bid page shows **one checklist for the bid**: every line cites its page and starts at **Check**, and the user marks it Go or No-go after checking. Corrigendum compare and the deadline list work the same way, with no client record.

## Quick start (local demo)

```bash
export PATH=$HOME/.nvm/versions/node/v22.23.1/bin:$PATH   # Node 22.13+
npm ci
npm run demo        # seeds data/demo.db with a demo firm, 4 sellers and 4 real public GeM bids
# open http://localhost:3000/login  —  demo@nivida.test / nivida-demo-2026
```

The demo starts with the default switches, so it shows the label checklist. To see the client list, contracts and invoices with the seeded sellers: `FEATURE_CLIENT_LIST=1 FEATURE_CONTRACTS=1 FEATURE_INVOICES=1 npm run demo`.

## Tests and accuracy

```bash
npm test            # in-process HTTP + unit tests (no ports, no network). test/env.js turns the three switches on for the
                    # older tests; tests of the default product import test/env-trial.js first
npm run backtest    # reader accuracy against independently labelled public bids; pass the corpus folder
                    # (default ~/nivida-corpus/holdout, kept outside this repository)
```

`docs/accuracy.md` has the latest back-test report (read its first note: which numbers are held-out and which are development scores).

`docs/accuracy-statement.md` sets out, in the documents' own words, what the published figure was and was not measured on, and where the documents do not agree. A person must settle the accuracy line from it before any figure is shown to anyone.

## Layout

| Path | What |
|---|---|
| `src/extract/` | PDF text (pdf.js geometry), GeM parser, requirement rules, generic attachment reader, corrigendum diff, optional AI pass |
| `src/services/` | accounts, clients, consent, vault, bids, checks, deadlines, outbox, plans, billing, awards, client billing, jobs |
| `src/routes/`, `src/app.js` | HTTP routes |
| `src/views/` | server-rendered HTML (strict CSP: no inline scripts or styles) |
| `src/content/` | offer v2: the new landing page and first-message text in English, Hindi and Hindi in Roman letters (off until `OFFER_V2=1`; see GO-LIVE.md section 8) |
| `src/web/` | tiny framework: router, sessions, CSRF, flash, i18n |
| `scripts/` | seed, backtest, backup, release, preflight, create-admin, offer (placeholder check and first-message text) |
| `deploy/` | systemd unit, Caddy template, env example, one-command setup and update |
| `GO-LIVE.md` | the founder's launch guide |

Stack: Node 22, `node:sqlite`, server-rendered HTML. Runtime dependencies: `pdfjs-dist` (PDF text) and `@anthropic-ai/sdk` (only used when `AI_ATC_ENABLED=1`).
