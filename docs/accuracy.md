# Nivida accuracy back-test — holdout set (development score; see accuracy-history.md)

Run on 2026-11-14 against 51 public GeM bids labelled independently by reading the text (/Users/rajakumar/nivida-corpus/holdout). Whether this set is clean or a development set is recorded in docs/accuracy-history.md.

## Summary

| Measure | Result |
|---|---|
| Bid-table fields correct | 810 / 824 = **98.3%** |
| ATC requirements surfaced (understood, or flagged on that page to read) | 139 / 141 = **98.6%** |
| ATC requirements understood (right document type) | 137 / 141 = 97.2% |
| Mandatory ATC requirements missed entirely | 1 / 99 |
| ATC items Nivida listed that the labeller did not (review these) | 13 |

## Fields

| Field | Correct |
|---|---|
| bid_number | 51 / 51 (100.0%) |
| bid_end | 51 / 51 (100.0%) |
| bid_open | 51 / 51 (100.0%) |
| turnover_min_rupees | 51 / 51 (100.0%) |
| oem_turnover_min_rupees | 51 / 51 (100.0%) |
| experience_years | 51 / 51 (100.0%) |
| past_performance_percent | 51 / 51 (100.0%) |
| mse_relaxation | 51 / 51 (100.0%) |
| startup_relaxation | 51 / 51 (100.0%) |
| emd_required | 50 / 51 (98.0%) |
| emd_amount_rupees | 51 / 51 (100.0%) |
| epbg_percent | 51 / 51 (100.0%) |
| mii_compliance | 42 / 51 (82.4%) |
| mse_purchase_preference | 51 / 51 (100.0%) |
| docs_required | 51 / 51 (100.0%) |
| payment_days_after_crac | 8 / 8 (100.0%) |
| has_attachments | 47 / 51 (92.2%) |

## Field disagreements

- 8852574 · emd_required: Nivida null vs label true
- 10056929 · mii_compliance: Nivida null vs label true
- 10059655 · mii_compliance: Nivida null vs label true
- 9243751 · mii_compliance: Nivida null vs label true
- 9330948 · mii_compliance: Nivida null vs label true
- 9415885 · mii_compliance: Nivida null vs label true
- 9623006 · mii_compliance: Nivida null vs label true
- 9675505 · mii_compliance: Nivida null vs label true
- 9735632 · mii_compliance: Nivida null vs label true
- 9770981 · mii_compliance: Nivida null vs label true
- 9554944 · has_attachments: Nivida false vs label true
- 9559376 · has_attachments: Nivida false vs label true
- 9569667 · has_attachments: Nivida false vs label true
- 9686741 · has_attachments: Nivida false vs label true

## Requirements not surfaced

- 9623006 p.22 · undertaking: "Submit the following declaration along with Bid With respect to Land border"
- 9735632 p.14 · dpiit_certificate: "verifiable certificate of recognition"

## Extra items (Nivida listed, label did not)

- 10002599 · prepare:technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 10059256 · prepare:technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 10111421 · prepare:technical_proposal: "The bidder must ensure full compliance and attac h product datasheets for verification."
- 9035504 · prepare:technical_proposal: "All requisite documentation including packing list, certificates, approved drawings etc are to be submitted to Buyer in advance for enabling inspection."
- 9548665 · doc:nsic_certificate: "If the agency is registered under MSME or NSIC, then EMD exemption certificate needs to be enclosed."
- 9623006 · prepare:technical_proposal: "Please do not upload any unnecessary documents along with the bid except Datasheet/Catalog, Country of origin, OEM certificate or authorized dealer certificate,"
- 9634050 · doc:test_report: "To be eligible for award of contract, Bidder / OEM must possess following Certificates / Test Reports on the date of bid opening (to be uploaded with bid): OEM "
- 9720335 · prepare:technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 9735632 · doc:test_report: "Test Certificate: TC from Govt/Govt approved Lab OR NABL accredited Lab OR Manufacturers own Lab in case of ISO certified Company."
- 9735632 · doc:non_blacklisting: "8.2 As per the declaration bidder may be debarred for a period of 3 years, for the reasons as mentioned in the declaration, from the date of issue of order for "
- 9735632 · prepare:emd_instrument: "Furth er, the tender s ets shall be provided free of cost and exemption shall be given from submission of Earnest Money Deposit (EMD) for such MSEs."
- 9735632 · doc:office_proof: "We, __________________ (name of ban k and branch) hereby further agree s that the claims if any, against this Bank Guarantee shall be enforcea ble at our Branch"
- 9784682 · doc:test_report: "To be eligible for award of contract, Bidder / OEM must possess following Certificates / Test Reports on the date of bid opening (to be uploaded with bid): Offe"
