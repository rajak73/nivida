# Clean held-out accuracy (fresh set, run once before any tuning)

> 40 public GeM bids downloaded after all rule-writing, labelled by two independent AI reviewers from the text alone. This file is the untouched first run. Later rule changes made using these misses turn this set into a development set too; a new fresh set is needed for the next clean number.


Run on 2026-11-14 against 40 held-out public GeM bids (not used while writing the parser), labelled independently by reading the text.

## Summary

| Measure | Result |
|---|---|
| Bid-table fields correct | 635 / 652 = **97.4%** |
| ATC requirements surfaced (understood, or flagged on that page to read) | 146 / 182 = **80.2%** |
| ATC requirements understood (right document type) | 145 / 182 = 79.7% |
| Mandatory ATC requirements missed entirely | 35 / 164 |
| ATC items Nivida listed that the labeller did not (review these) | 12 |

## Fields

| Field | Correct |
|---|---|
| bid_number | 40 / 40 (100.0%) |
| bid_end | 40 / 40 (100.0%) |
| bid_open | 40 / 40 (100.0%) |
| turnover_min_rupees | 40 / 40 (100.0%) |
| oem_turnover_min_rupees | 40 / 40 (100.0%) |
| experience_years | 40 / 40 (100.0%) |
| past_performance_percent | 40 / 40 (100.0%) |
| mse_relaxation | 39 / 40 (97.5%) |
| startup_relaxation | 40 / 40 (100.0%) |
| emd_required | 39 / 40 (97.5%) |
| emd_amount_rupees | 40 / 40 (100.0%) |
| epbg_percent | 40 / 40 (100.0%) |
| mii_compliance | 32 / 40 (80.0%) |
| mse_purchase_preference | 39 / 40 (97.5%) |
| docs_required | 40 / 40 (100.0%) |
| payment_days_after_crac | 12 / 12 (100.0%) |
| has_attachments | 34 / 40 (85.0%) |

## Field disagreements

- 9508064 · mse_relaxation: Nivida null vs label "yes"
- 9508064 · emd_required: Nivida null vs label true
- 10013474 · mii_compliance: Nivida null vs label true
- 9310929 · mii_compliance: Nivida null vs label true
- 9774277 · mii_compliance: Nivida null vs label true
- 9822658 · mii_compliance: Nivida null vs label true
- 9845625 · mii_compliance: Nivida null vs label true
- 9893065 · mii_compliance: Nivida null vs label false
- 9994931 · mii_compliance: Nivida null vs label true
- 9995685 · mii_compliance: Nivida null vs label true
- 9994931 · mse_purchase_preference: Nivida null vs label true
- 10151610 · has_attachments: Nivida false vs label true
- 10155993 · has_attachments: Nivida false vs label true
- 9493047 · has_attachments: Nivida false vs label true
- 9691452 · has_attachments: Nivida false vs label true
- 9845972 · has_attachments: Nivida false vs label true
- 9995685 · has_attachments: Nivida false vs label true

## Requirements not surfaced

- 10062645 p.28 · pan_card: "The bidder should be re gistered with the income tax,"
- 10062645 p.28 · gst_certificate: "Goods and Services Tax. (b) Clearance"
- 10062645 p.28 · gst_returns: "GST/Service Tax Return for the last three fina"
- 10062645 p.28 · technical_proposal: "hotograph of item being supplied in PDF along with bid document s."
- 10155993 p.6 · incorporation_certificate: "Registration of firm"
- 10155993 p.6 · pan_card: "Aadhar &PAN"
- 10155993 p.6 · ca_turnover_certificate: "Turnover of the firms."
- 9327107 p.5 · emd_instrument: "Cover-I of bid shall contain earnest money & Tender Cost in original"
- 9327107 p.6 · price_breakup: "8. Financial bid containing price only shall have to be upload as cover-2 of Tender Part-2 in the Pdf/Excel format."
- 9327107 p.9 · undertaking: "the tenderer hereby agrees to the condition that the proposal in"
- 9345526 p.6 · emd_instrument: "Bidders must submit Earnest Money Deposit (EMD) 3% of Total Bid Value or valid ex"
- 9443609 p.7 · technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 9450370 p.5 · boq_compliance: "i) Bidder shall submit point wise confirmation of specification as well as special conditions along with the of"
- 9450370 p.7 · undertaking: "Bidder must submit the attached declaration for"
- 9463275 p.6 · office_proof: "Bidder/OEM must have a Functional Service Centre"
- 9463275 p.6 · gst_certificate: "Bidder Must be uploaded All Documents Gst, Pan, turnover details with latest submission."
- 9463275 p.6 · pan_card: "Bidder Must be uploaded All Documents Gst, Pan, turnover details with latest submission."
- 9463275 p.6 · technical_proposal: "Bidder should upload led document: LM79, LM80, NABL, BIS, ISO, TDS, PWD AAA Certificate."
- 9463275 p.6 · action_sample: "submit a set of product as a sample with tds and diagr"
- 9508064 p.18 · emd_instrument: "Bidders can also submit the EMD with Fixed Deposit Receipt made out or pledged in the name of A/C"
- 9701428 p.16 · office_proof: "Bidder should have local service center in J&K at District Jammu"
- 9701428 p.16 · undertaking: "L2 support will be provided by the OEM"
- 9723010 p.7 · shops_establishment: "Office establishment certificate"
- 9723010 p.7 · emd_instrument: "Bidders other than MSME will submit the EMD for an amount"
- 9723010 p.8 · itr: "Audited balance sheet and IT return of last 3 years."
- 9738663 p.4 · fssai_license: "Valid FSSAI Licence"
- 9774277 p.7 · drug_license: "Availability of valid Medical"
- 9774277 p.10 · boq_compliance: "Bidder must submit technical compliance report along with bid document"
- 9845972 p.5 · action_physical: "Submission of the original stamp"
- 9845972 p.5 · office_proof: "Bidder must have functional service center in Consignee state"
- 9870605 p.5 · mii_declaration: "REGARDING MINIMUM LOCAL"
- 9870605 p.5 · bid_security_declaration: "4.BID SECURITY"
- 9870605 p.5 · bank_details: "5.VENDOR DETAILS"
- 9870605 p.6 · boq_compliance: "FIRM SHOULD SUBMIT COMPLIANCE TO TECHNICAL COMPLIANCE REPORT DOCUMENT"
- 9931774 p.17 · action_sample: "1x qty required for check suitability and quality before opening of the bid."
- 9995685 p.8 · boq_compliance: "6. WCOR compliance certificate"

## Extra items (Nivida listed, label did not)

- 9345526 · doc:esic_registration: "PAYMENT OF SALARIES AND WAGES: Service Provider is required to pay Salaries / wages of contracted staff deployed at buyer location first i.e. on their own and t"
- 9345526 · doc:nsic_certificate: "(Rent Agreement Not Consider as Office Registration Certificate.) Bidders must submit Earnest Money Deposit (EMD) 3% of Total Bid Value or valid ex emption docu"
- 9443609 · doc:bis_license: "The bidder is required to upload, along with the bid, all relevant certificates such as BIS licence, type test certificate, approval certificates and other cert"
- 9445453 · doc:esic_registration: "PAYMENT OF SALARIES AND WAGES: Service Provider is required to pay Salaries / wages of contracted staff deployed at buyer location first i.e. on their own and t"
- 9450370 · doc:itr: "Non-compliance to the requirements of SA8000 may lead to rejection of the offer. v) TDS under section 194Q: a) Finance Act 2021 has brought amendments in existi"
- 9450370 · doc:gst_returns: "(Payment of GST subject to the reflection of invoice in GSTR-2A/annexure -2 of NALCO) vii) In case of order placement, vendor shall comply to “ EHS (Environment"
- 9633256 · doc:esic_registration: "PAYMENT OF SALARIES AND WAGES: Service Provider is required to pay Salaries / wages of contracted staff deployed at buyer location first i.e. on their own and t"
- 9696371 · doc:esic_registration: "PAYMENT OF SALARIES AND WAGES: Service Provider is required to pay Salaries / wages of contracted staff deployed at buyer location first i.e. on their own and t"
- 9723010 · doc:test_report: "To be eligible for award of contract, Bidder / OEM must posse ss following Certificates / Test Reports on the date of bid opening ( to be uploaded with bid): (i"
- 9774277 · doc:nsic_certificate: "If the agency is registered under MSME or NSIC, then EMD exemption certificate needs to be enclosed."
- 9893065 · doc:test_report: "Test Certificate is not required."
- 9893065 · doc:escalation_matrix: "Responses will be provided in accordance wi th the defined escalation matrix."
