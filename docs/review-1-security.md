# Review 1 — security and correctness (2026-11-14)

An independent reviewer read the code and wrote 22 reproduction tests (test/review-security.test.js, test/review-pdf-dos.test.js).
All 22 were confirmed as real, fixed, and the tests now guard the fixes (67/67 green).

| Id | Area | Problem | Fix |
|---|---|---|---|
| S-01 | Checks (false Go) | Uploading any attachment — even a scan, or one of two files — turned "read the attachments" into info, so Check became Go | Only when every referenced file is uploaded and readable; scans get their own "read by hand" review item |
| S-02 | Checks | Withdrawing vault consent deleted documents but left old Go verdicts | Re-check the client after a withdrawal |
| S-03 | Checks | Any office proof satisfied "presence in state X" | Compare the states named in the bid with the client's office states |
| S-04 | Metering | Different bids could be uploaded as free "versions" of a bid with no number | Bids need a GEM/… number; a corrigendum must carry the same number |
| S-05 | Plans | Archive/restore bypassed the client limit | Restore checks the plan limit |
| S-06 | Plans | Read-only firms could still write on several routes | One guard on every POST except billing, own account, export and erasure |
| S-07 | Consent | Seller WhatsApp went to the current contact phone, not the phone that consented | Send only to the consenting phone |
| S-08 | Consent | Reminders continued for documents deleted by a withdrawal | Delete their deadlines with them |
| S-09 | Vault | CSV import never imported (wrong parser shape) | Use the parser's records |
| S-10 | Billing | A tiny pro-rata invoice earned a full referral month | Reward only after a full month's plan fee is paid |
| S-11 | Consent | The firm could send the consent OTP to its own phone | Refuse the firm's own numbers |
| S-12 | Accounts | Password change kept other sessions alive | End all other sessions |
| S-13 | Accounts | Unlimited invite emails | Pending invites count toward the 25-member cap; 10 invites a day; no duplicates |
| S-14 | Uploads | A small crafted PDF froze the server for seconds | Linear line building, item cap, and PDFs read in a worker thread with a timeout (max 2 at once) |
| S-15 | Checks | A manual "met" override survived a corrigendum that changed the requirement | Overrides store a fingerprint of the requirement and lapse when it changes |
| S-16 | Privacy | Password/Aadhaar guard missed override, result and feedback notes and reminder titles | Guard applied to all of them |
| S-17 | Checks | Validity judged on the UTC date of the bid end | Use the IST date |
| S-18 | AI cost | AI ran on attachments but the result was ignored | Attachment AI results are merged into the checklist |
| S-19 | GST | Unregistered firm with no state billed IGST | Place of supply = supplier (IGST Act s.12(2)(b)); confirm with the CA |
| S-20 | Framework | Anonymous multipart bodies were parsed before auth | Auth checked before the body is parsed |
| S-21 | DPDP | Erasing a client with invoices kept a live consent that could be reused | Consents anonymised and closed; erased clients cannot be restored |
| S-22 | DPDP | Re-consenting without "vault" kept the files | Treated as a withdrawal: files deleted |

Migration `REVIEW_V3` adds `clients.erased_at` and `check_overrides.req_hash`.
