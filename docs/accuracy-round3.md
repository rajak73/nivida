# Clean held-out accuracy — round 3 (30 bids, run once before any tuning)

Run on 2026-11-14 against 30 public GeM bids labelled independently by reading the text (/Users/rajakumar/nivida-corpus/fresh2). Whether this set is clean or a development set is recorded in docs/accuracy-history.md.

## Summary

| Measure | Result |
|---|---|
| Bid-table fields correct | 474 / 491 = **96.5%** |
| ATC requirements surfaced (understood, or flagged on that page to read) | 151 / 170 = **88.8%** |
| ATC requirements understood (right document type) | 147 / 170 = 86.5% |
| Mandatory ATC requirements missed entirely | 18 / 158 |
| ATC items Nivida listed that the labeller did not (review these) | 19 |

## Fields

| Field | Correct |
|---|---|
| bid_number | 30 / 30 (100.0%) |
| bid_end | 30 / 30 (100.0%) |
| bid_open | 30 / 30 (100.0%) |
| turnover_min_rupees | 30 / 30 (100.0%) |
| oem_turnover_min_rupees | 30 / 30 (100.0%) |
| experience_years | 30 / 30 (100.0%) |
| past_performance_percent | 30 / 30 (100.0%) |
| mse_relaxation | 30 / 30 (100.0%) |
| startup_relaxation | 30 / 30 (100.0%) |
| emd_required | 28 / 30 (93.3%) |
| emd_amount_rupees | 30 / 30 (100.0%) |
| epbg_percent | 30 / 30 (100.0%) |
| mii_compliance | 18 / 30 (60.0%) |
| mse_purchase_preference | 30 / 30 (100.0%) |
| docs_required | 30 / 30 (100.0%) |
| payment_days_after_crac | 11 / 11 (100.0%) |
| has_attachments | 27 / 30 (90.0%) |

## Field disagreements

- 9698035 · emd_required: Nivida null vs label true
- 9790852 · emd_required: Nivida null vs label true
- 10049792 · mii_compliance: Nivida null vs label true
- 9495655 · mii_compliance: Nivida null vs label true
- 9496786 · mii_compliance: Nivida null vs label true
- 9513318 · mii_compliance: Nivida null vs label true
- 9580718 · mii_compliance: Nivida null vs label true
- 9693224 · mii_compliance: Nivida null vs label true
- 9698035 · mii_compliance: Nivida null vs label true
- 9752731 · mii_compliance: Nivida null vs label true
- 9790852 · mii_compliance: Nivida null vs label true
- 9832788 · mii_compliance: Nivida null vs label true
- 9848112 · mii_compliance: Nivida null vs label true
- 9957560 · mii_compliance: Nivida null vs label true
- 9495655 · has_attachments: Nivida false vs label true
- 9496786 · has_attachments: Nivida false vs label true
- 9957560 · has_attachments: Nivida false vs label true

## Requirements not surfaced

- 9475991 p.7 · action_physical: "Original BG to be submitted"
- 9475991 p.7 · power_of_attorney: "Attachment 2: Authority to Sign the bid"
- 9475991 p.7 · technical_proposal: "Attachment 5: Equipment Machinery deploy"
- 9475991 p.7 · undertaking: "Attachment 6: General Declaration of Bidder"
- 9475991 p.7 · bank_details: "Attachment 7: Electronic Fund Transfer (EFT)"
- 9475991 p.7 · epf_registration: "Attachment 8: Details of PF, ESI, PAN and GST"
- 9475991 p.7 · esic_registration: "Attachment 8: Details of PF, ESI, PAN and GST"
- 9475991 p.7 · pan_card: "Attachment 8: Details of PF, ESI, PAN and GST"
- 9475991 p.7 · gst_certificate: "Attachment 8: Details of PF, ESI, PAN and GST"
- 9475991 p.8 · boq_compliance: "Attachment 10: Technical Compliance"
- 9475991 p.10 · non_blacklisting: "Bidder has not been Banned Blacklisted as on date of submission"
- 9496786 p.7 · boq_compliance: "Firm will comply all the points of Annexure OFC/20260328"
- 9513318 p.8 · technical_proposal: "The requisite documents i.e. offered Specification"
- 9518217 p.11 · mii_declaration: "Declaration of Local Content as per Annexure-I"
- 9580718 p.6 · undertaking: "Confirmation to commercial terms, ATC & GTC"
- 9698035 p.68 · action_sample: "NOTIFIED FOR SAMPLE DEMONSTARTION"
- 9832788 p.3 · mii_declaration: "All bidders must upload a certificate from the"
- 9860299 p.8 · undertaking: "Bidder to accept all ATC point with ink sign and stamp"
- 9959913 p.7 · undertaking: "A duly signed sealed copy of compliance Statement should be submitted along with BID documents"

## Extra items (Nivida listed, label did not)

- 9495655 · prepare:technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 9495655 · doc:power_of_attorney: "The bidder shall submit an undertaking from the authorized signatory of bidder having the Power of Attorney along with the bid stating the bidder meets the mand"
- 9495655 · doc:udyam_certificate: "Procurement under this bid is reserved for purchase from Micro and Small Enterprises whose credentials are validated online through Udyog Aadhaar/URC for that p"
- 9496786 · prepare:technical_proposal: "(ii) Participating firms shall produce the documentary evidence (Authorization certificate) in support of OE M /OEM authorized dealer along with technical bid."
- 9496786 · doc:work_order: "For example, if the bidder has submitted a supply order without its acceptance/ performance certific ate, the certificate can be asked for and considered."
- 9496786 · doc:test_report: "Acceptance of Goods - Material on arrival at Buyer’s premises will be inspected by Inspection Depa rtment (QC/QA) as per appropriate Quality Assurance Plan /use"
- 9496786 · doc:gst_returns: "To claim the GST component from factory s upplier must clear its mismatch if any in invoice filed in the GSTR-1 and submit a copy of GSTR- 3 filling Acknowledge"
- 9513318 · prepare:emd_instrument: "Earnest Money Deposit (EMD) : As per Chapter XV Tendering of AVNL Procurement Manual 2024 Para 16 Bid Security (also known as Earn est Money Deposit) is to be o"
- 9518217 · prepare:technical_proposal: "Data Sheet of the product(s) offered in the bid, are to be uploaded along with the bid documents."
- 9518217 · action:presentation: "90% payment of the total contract shall be made after receipt of stores in good order a nd condition, successful installation and demonstration, thereafter cert"
- 9539300 · doc:esic_registration: "PAYMENT OF SALARIES AND WAGES: Service Provider is required to pay Salaries / wages of contracted staff deployed at buyer location first i.e. on their own and t"
- 9580718 · doc:itr: "In compliance to income tax act, u/s 206ab & 206cca company will check the filing of income tax return for each of the two previous financial years for which du"
- 9790852 · action:sample: "Buyer shall, as per contract specifications framework, either approve the advance sample or will provide complete list of modification required in the sample wi"
- 9848112 · doc:test_report: "1)Any one of the following documentary evidence shall be submitted by MSE registered units: a) District Industries Centers (DIC) b) Khadi and Village Industries"
- 9848112 · doc:nsic_certificate: "1)Any one of the following documentary evidence shall be submitted by MSE registered units: a) District Industries Centers (DIC) b) Khadi and Village Industries"
- 9928099 · action:sample: "After approval of the proof, sample/ packing to be submitted within 7 days."
- 9957560 · doc:office_proof: "In case of foreign bidder, certificate from the statutory auditor or cost auditor of their own office or subsidiary in India giving the percentage of local cont"
- 9957560 · doc:power_of_attorney: "The bidder shall submit an undertaking from the authorized signatory of bidder having the Power of Attorney along with the bid stating the bidder meets the mand"
- 9959913 · doc:test_report: "The firm has to supply the item along with NABL Certificate, PIR, Warranty/ Guarantee certificate and t est piece/button with each consignment."
