// Document types a seller keeps in the vault, and per-bid documents prepared for each bid.
// Keys are stable (stored in the database); labels are shown to users.

export const DOC_TYPES = {
  gst_certificate: { label: 'GST registration certificate', group: 'Registration', expires: false },
  pan_card: { label: 'PAN card', group: 'Registration', expires: false, sensitive: true },
  udyam_certificate: { label: 'Udyam registration (MSE) certificate', group: 'Registration', expires: false },
  nsic_certificate: { label: 'NSIC registration certificate', group: 'Registration', expires: true },
  dpiit_certificate: { label: 'DPIIT startup recognition', group: 'Registration', expires: true },
  incorporation_certificate: { label: 'Incorporation certificate / partnership deed', group: 'Registration', expires: false },
  trade_licence: { label: 'Trade licence', group: 'Licences', expires: true },
  shops_establishment: { label: 'Shops & establishment registration', group: 'Licences', expires: true },
  epf_registration: { label: 'EPF registration (with recent challans)', group: 'Labour', expires: false },
  esic_registration: { label: 'ESIC registration (with recent challans)', group: 'Labour', expires: false },
  labour_licence: { label: 'Contract labour licence', group: 'Labour', expires: true },
  psara_licence: { label: 'PSARA licence (private security)', group: 'Licences', expires: true },
  fssai_license: { label: 'FSSAI licence', group: 'Licences', expires: true },
  drug_license: { label: 'Drug licence', group: 'Licences', expires: true },
  electrical_license: { label: 'Electrical contractor licence', group: 'Licences', expires: true },
  pollution_consent: { label: 'Pollution control board consent', group: 'Licences', expires: true },
  ca_turnover_certificate: { label: 'CA certificate of turnover (last 3 years)', group: 'Financial', expires: false },
  balance_sheet: { label: 'Audited balance sheets / P&L', group: 'Financial', expires: false },
  itr: { label: 'Income-tax returns (ITR)', group: 'Financial', expires: false },
  gst_returns: { label: 'Recent GST returns (GSTR-3B)', group: 'Financial', expires: false },
  networth_certificate: { label: 'Net worth certificate', group: 'Financial', expires: false },
  solvency_certificate: { label: 'Bank solvency certificate', group: 'Financial', expires: true },
  bank_details: { label: 'Cancelled cheque / bank mandate', group: 'Financial', expires: false, sensitive: true },
  experience_certificate: { label: 'Experience / completion / performance certificate', group: 'Experience', expires: false },
  work_order: { label: 'Past purchase order or contract (with invoices)', group: 'Experience', expires: false },
  oem_authorization: { label: 'OEM authorisation (MAF)', group: 'Product', expires: true },
  oem_turnover_certificate: { label: 'OEM turnover certificate', group: 'Product', expires: false },
  iso_9001: { label: 'ISO 9001 certificate', group: 'Quality', expires: true },
  iso_14001: { label: 'ISO 14001 certificate', group: 'Quality', expires: true },
  iso_45001: { label: 'ISO 45001 / OHSAS 18001 certificate', group: 'Quality', expires: true },
  iso_27001: { label: 'ISO 27001 certificate', group: 'Quality', expires: true },
  iso_20000: { label: 'ISO 20000 certificate', group: 'Quality', expires: true },
  bis_license: { label: 'BIS licence / ISI mark certificate', group: 'Quality', expires: true },
  test_report: { label: 'Test report (NABL lab) / type test certificate', group: 'Quality', expires: true },
  office_proof: { label: 'Proof of office in the required state or district', group: 'Presence', expires: true },
  escalation_matrix: { label: 'Escalation matrix (names and phone numbers)', group: 'Presence', expires: false },
  support_number: { label: 'Dedicated / toll-free support number', group: 'Presence', expires: false },
  power_of_attorney: { label: 'Power of attorney / board resolution for the signatory', group: 'Legal', expires: true },
  non_blacklisting: { label: 'Non-blacklisting / non-debarment undertaking', group: 'Legal', expires: false },
  other: { label: 'Other document', group: 'Other', expires: true },
};

export const DOC_TYPE_KEYS = Object.keys(DOC_TYPES);
export const docLabel = (k) => DOC_TYPES[k]?.label || k;

// Documents prepared for each bid (not kept in the vault): they become "prepare" items.
export const PER_BID_DOCS = {
  mii_declaration: 'Make in India local-content declaration (Class-I / Class-II)',
  boq_compliance: 'BoQ / specification compliance statement with supporting documents',
  price_breakup: 'Price break-up / financial document',
  undertaking: 'Undertakings or declarations asked in the bid',
  bid_security_declaration: 'Bid security declaration',
  emd_instrument: 'EMD payment proof (DD / BG / online transfer receipt)',
  tc_acceptance: 'Acceptance of terms and conditions',
  technical_proposal: 'Technical proposal / methodology',
};
