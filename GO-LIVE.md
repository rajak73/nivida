# Nivida — go live

Everything is built and tested. To launch you only supply accounts and details, then run four commands.

## 1. What you need (one-time, ~1–3 days of paperwork)

| Item | Why | Where |
|---|---|---|
| A domain (e.g. nividadesk.in) | your website | any registrar |
| An Ubuntu 22.04/24.04 server (2 GB RAM, 40 GB disk is plenty to start) | runs Nivida | DigitalOcean / AWS Lightsail / Hetzner / E2E (India) |
| MSG91 or 2Factor account **with a DLT-approved OTP template** | sellers confirm consent by OTP on their own phone (required by DPDP) | msg91.com → DLT registration (TRAI rules) |
| Resend account with your domain verified (or a webhook to your own mailer) | password resets, invites, reminders | resend.com |
| Company details: legal name, address, GSTIN (if registered), state code | printed on your invoices and legal pages | — |
| A grievance officer (name + email) | IT Rules 2021 and DPDP Act | can be you at the start |
| Bank account / UPI ID for customer payments | firms pay your subscription | — |
| *Optional:* Razorpay account (Payment Links + webhook) | online payment of your invoices | razorpay.com |
| *Optional:* WhatsApp Cloud API number with templates `deadline_reminder`, `document_expiry`, `bid_changed` | WhatsApp reminders (email works without it) | Meta Business Manager |
| *Optional:* Anthropic API key | AI reading of buyer-added terms (on the latest clean set the rules alone surfaced 88.8% of them, see docs/accuracy-history.md; AI reads the long tail). Only public ATC text is sent. About ₹5–6 per new bid at the default model. | console.anthropic.com |

## 2. Fill in your settings

Copy `deploy/nivida.env.example` to `nivida.env` and fill it in. Check it on your laptop:

```bash
npm run preflight -- nivida.env
```

It lists every missing or example value in plain words. Fix until it says **All required settings look right.**

## 3. Build and upload the release

```bash
npm run release
scp release/nivida-*.tar.gz ubuntu@YOUR-SERVER-IP:~/nivida.tar.gz
scp nivida.env ubuntu@YOUR-SERVER-IP:~/nivida.env
```

## 4. Set up the server (one command)

Point your domain's DNS **A record** to the server IP first. Then on the server:

```bash
rm -rf ~/nivida-release && mkdir ~/nivida-release && tar -xzf ~/nivida.tar.gz -C ~/nivida-release && cd ~/nivida-release
sudo bash deploy/setup.sh ~/nivida.env
```

It installs Node 22 and Caddy (automatic HTTPS), checks your settings again, starts Nivida as a service, sets up the nightly backup, and prints your **admin password once** — save it. Safe to run again.

## 5. Launch-day checks (30 minutes)

1. Open `https://your-domain/login`, log in as admin → `/admin` shows the overview.
2. In a private window, **sign up a test firm** (your own email). You get the 30-day trial.
3. Add a client with **your own mobile number**, click *Send consent link*, open the link on your phone, get the **SMS OTP**, confirm. (This proves SMS works.)
4. Add two documents (one with an expiry date), upload a real GeM bid PDF, click **Check all clients**, open the client and the **report** (try Hindi and Gujarati).
5. Use *Forgot password* to confirm email works.
6. Choose a plan on `/billing`; pay the invoice (or mark it paid in `/admin/invoices`). If Razorpay is on, pay ₹1-level test with a test plan price first.
7. On the server: `sudo -u nivida NIVIDA_DATA_DIR=/opt/nivida/data node /opt/nivida/scripts/backup.js` — it prints the backup file and *integrity ok*.

## 6. Running it

- **Logs:** `journalctl -u nivida -f`
- **Backups:** nightly at 02:30 IST in `/opt/nivida/data/backups` (database + files, newest 14). **Copy them off the server** daily (e.g. `rclone sync /opt/nivida/data/backups remote:nivida-backups`).
- **Restore:** `sudo systemctl stop nivida`, copy a backup `.db` over `/opt/nivida/data/nivida.db`, untar the matching `-files.tar.gz` into `/opt/nivida/data/files`, `sudo chown -R nivida:nivida /opt/nivida/data`, `sudo systemctl start nivida`.
- **Updates:** `npm run release` on your laptop, upload, unpack to `~/nivida-release`, then `sudo bash deploy/update.sh` (backs up first, rolls back automatically if the new version fails).
- **Accuracy:** `npm run backtest` re-runs the reader against the labelled public bids (see `docs/accuracy.md`). Read `/admin/feedback` weekly — every "missed requirement" report is a rule to add.

## 7. Things only you can do (legal and commercial)

- [ ] Have a lawyer read `/terms` and `/privacy` (drafted for the DPDP Act 2023, IT Rules 2021 and the Competition Act warning on same-bid conflicts).
- [ ] Ask your CA to confirm the SAC code (`OPERATOR_SAC`, default 998314) and GST treatment of the subscription; register for GST when required.
- [ ] Check the current GeM General Terms for the buyer's payment window after CRAC (Nivida uses the bid's own "Payment Timelines" when stated, else `DEFAULT_PAYMENT_DAYS=10`).
- [ ] Do not use "GeM" or the GeM logo in your brand, ads or domain (the panel's legal reviewer flagged this). Nivida describes itself as independent.
- [ ] **Accuracy gate before charging** (panel rule: ≥95% of bid-specific requirements surfaced on ≥50 unseen bids; latest clean result 88.8%, see `docs/accuracy-history.md`):
  1. set `AI_ATC_ENABLED=1` and an Anthropic API key, so a second reader checks every bid's ATC;
  2. with one consultant, compare Nivida's checklist against their own reading for ~10 real bids;
  3. clean round 4: GeM no longer serves bid PDFs to scripts, so download ~55 recent bids by hand into `~/nivida-corpus/fresh3/raw/` and follow the steps in `docs/accuracy-history.md`.
- [ ] First customers: call 10 GeM consultants who file bids for 10+ clients (they list themselves on Google, IndiaMART and Justdial). Offer the 30-day trial and onboarding help. The panel's test for this business: **will 10 consultants pay ₹2,999/month after the trial?**

## 8. Offer v2 (the two-week test with consultants)

The new landing page and the first-message text live in `src/content/offer.js`, in three versions: English (`/?v=en`), Hindi in Devanagari (`/?v=hi`) and Hindi in Roman letters (`/?v=hi-latn`). They are **off** until you set `OFFER_V2=1`. The old landing and pricing pages stay as they are while it is off.

- Details only the team knows are placeholders in square brackets: `[FOUNDER NAME]`, `[CITY]`, `[PHONE]`, `[LEGAL NAME]`, `[GST LINE]`, `[ACCURACY LINE]`, `[TERMS LINK]`, `[AI TRAINING LINE]`. Fill them in `nivida.env` (the `OFFER_*` lines). Nothing is typed into the code.
- `npm run offer -- check nivida.env` lists every placeholder that is still empty and every promise on the page that the product does not keep yet. It exits with an error until the list is empty.
- With `OFFER_V2=1` and anything left on that list, `npm run preflight` fails, `deploy/setup.sh` stops, and the server refuses to start. If someone forces a start anyway, the page answers "not published yet" instead of showing a placeholder.
- To proofread a draft on your own laptop: `OFFER_V2=1 npm run demo`, then open `http://localhost:3000/?v=hi`. Unfilled placeholders are highlighted and the page is marked as a draft.
- `npm run offer -- first-message nivida.env` prints the first message in the three versions for you to copy by hand. The app sends nothing. Add `--draft` to read it before it is ready.

Before switching it on, a person must:

- [ ] Settle the accuracy line. Read `docs/accuracy-statement.md`, decide what may be said, then fill `OFFER_ACCURACY_LINE` in all three versions. Until then it stays empty and the page stays off.
- [ ] Read the AI provider's terms and write the true AI-training line.
- [ ] Have a Hindi speaker on the team read both Hindi versions aloud and correct them. They were written by an AI model.
- [ ] Sign the promises to consultants in the name of the founder shown on the page.
- [ ] Finish the build items the page promises (the `OFFER_DEPENDS_ON` list in `src/content/offer.js`). Each item's engineer sets its flag to built.

## 9. Parts that are switched off

Three parts of the product are off unless you turn them on in `nivida.env`:

| Setting | Part | What is hidden while it is off |
|---|---|---|
| `FEATURE_CLIENT_LIST=1` | client list | clients, their documents and consent requests, per-client checks and client reports, price memory |
| `FEATURE_CONTRACTS=1` | contracts | contracts, CRAC, buyer payment dates (needs the client list) |
| `FEATURE_INVOICES=1` | invoices | your invoices to your clients and their statements (needs the client list) |

- Nothing is deleted. Turning a switch on brings the part back with whatever data was stored.
- With the client list off, a bid needs only a label such as "Client A". No client detail is asked for anywhere between sign-up and the checklist.
- Offer v2 says "a label like Client A is enough", so `npm run offer -- check` reports a problem if `FEATURE_CLIENT_LIST` is on while `OFFER_V2=1`.
- A seller who gave consent earlier can still open their consent link and withdraw while the client list is off. Erasing a client from the consultant's side (`/clients/<id>/erase`) needs the client list switched on.

## 10. The client note

A client note (the checklist written for the consultant's own client) carries the consultant's firm name and phone from Settings, and nothing else about who made it. The product name is not in the note, its page title, its WhatsApp text or its links; `test/note.test.js` fails if it ever appears.

- "Save as PDF" is the browser's own print. The file name and the PDF title come from the page title, which is "label, bid number, firm name". The note prints on a page with no margin so that the browser has no room for its own header and footer (page address, date). **A person must print one note from Chrome on a computer and one from an Android phone and look at the PDF**: no page address, no date line, and a normal margin on every sheet. Other browsers may need "Headers and footers" switched off in the print window; the note screen says so.
- The Hindi and Gujarati wording of the note was written by an AI model. Until a native reader has corrected a language, the note screen warns the consultant. After the reading, list the language in `NOTE_LANGS_CHECKED` (for example `en,hi`).
- The foot of the note says it was prepared "with the help of software", and marks points read by an AI model as "AI". This is deliberate: the consultant's client is told plainly.
- `FEATURE_NOTE_FIRM_DETAILS=1` brings back the older extra lines (tag line, email, legal name, GSTIN). Leave it off for the two-week test.

## 11. "What we read and did not read"

Every checklist and client note starts with this block. It is built only from the files that were uploaded:

- every uploaded file with its page count;
- every place where the main bid PDF links to or names another file of the buyer ("Buyer uploaded ATC document", "Specification Document", "Scope of work", "BOQ Detail Document", any "Click here to view the file" or "View File" row, a file name such as `1700000001.pdf`), shown as *uploaded* or *not uploaded, not read*;
- every page with fewer than `COVERAGE_MIN_PAGE_CHARS` characters of text (default 100), listed as "page N of file X is a scan or image: not read". There is no OCR;
- the corrigendum line: a bid PDF cannot say whether the buyer issued a corrigendum later, and the block says so.

While a buyer's ATC file is missing or has unread pages (or the main bid PDF itself has unread pages), the special-terms section carries a locked line and stays at Check. No mark and no override clears it; uploading the file does.

The program never opens a link and never downloads a file. Links to the portal's own standard terms are counted and reported as not opened.

- [ ] **A person must re-run this on real bid packs** (main PDF with its ATC, specification and scope files, as downloaded by hand) and read the block against the bid page: are all the buyer's files found, and is each one matched to the right upload? It has been tested with small made-up PDFs and with the four bid PDFs in `test/fixtures` only.
- Files read before this check existed show "pages were not checked for scans". Uploading the same file again fills the facts in. (An engineer can do it for every stored file with `reparseAll` in `src/services/bids.js`; no script calls it yet.)

## 12. Bid packs

One bid is one pack: the main bid PDF, any number of the buyer's other files and any number of corrigenda. They can be uploaded together on "Upload a bid" or added later on the bid page ("Files in this pack").

- **One checklist per pack.** Lines read from an attached file sit in the same checklist as lines from the main bid PDF.
- **Every line cites file name and page.** The file name is the name the file was uploaded under; a second file with the same name is shown as "name (2)".
- **A pack counts once** against the plan's allowance, however many files or corrigenda it has. It is counted when its main bid PDF is first read, by bid number: the same bid number uploaded again (for example after the bid was archived) is not counted a second time.
- **How each added file is sorted.** The amended bid document of the same bid becomes a new version and opens the "what changed" page. The bid document of another bid is not added, and the page says so. Every other PDF becomes a file of the pack; what it is (ATC, specification, scope of work, BOQ, corrigendum, other) is guessed from its name and can be corrected on the bid page. A corrigendum that came as a separate notice (it names the bid but does not carry the bid details) is kept as a file with a checklist line "Read the corrigendum"; it never replaces the bid document.
- **Limits, shown on the upload screen:** each PDF up to `MAX_UPLOAD_MB` (20) and 120 pages; up to `PACK_MAX_FILES` (10) files and `PACK_MAX_TOTAL_MB` (60) in one upload. Only PDF files are read. More files can be added in a second upload.

- [ ] **Check the limits on the real server.** `deploy/Caddyfile.template` lets 61 MB through to match the 60 MB default; if you change `PACK_MAX_TOTAL_MB`, change `max_size` there too, or the limit shown on the upload screen will not be true. Upload one pack close to the limit on the real server and watch memory (the whole upload is held in memory while it is read).
- [ ] **A person must try real packs** (several files of one bid, downloaded by hand): is each file sorted correctly, and does each line name the right file and page?
- Clauses read from an attached file are often classed as contract conditions and sit behind "Show contract conditions" on the checklist. Whether they belong in the special-terms section is part of the planned work on missed items; nothing was changed here.

