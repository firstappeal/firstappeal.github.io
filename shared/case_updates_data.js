/* ============================================================
   PATNA HIGH COURT CASE UPDATES MASTER STORE
   Auto-synced repository of case updates detected by the
   daily background case status monitoring process.
   ============================================================ */

const CASE_UPDATES_DATA = [
  {
    "id": "upd_fa227_1966_ord87",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "227",
    "case_year": "1966",
    "case_key": "FA/227/1966",
    "dealing_assistant": "Ravi Singh",
    "appellant": "Bidya Singh",
    "respondent": "Shrimati Jaya Devi",
    "update_type": "order",
    "title": "New Court Order Passed (Order No. 87)",
    "order_number": "87",
    "order_date": "2026-10-28",
    "detected_at": "2026-10-28T16:00:00.000Z",
    "status": "new",
    "coram": "HONOURABLE MR. JUSTICE RAMESH CHAND MALVIYA",
    "order_url": "https://patnahighcourt.gov.in/CaseStatus/QlJIQzAxMDAwMDA5MTk2Ng==-7pK4jfWu7gI=",
    "pdf_filename": "FA_227_1966_Order_87.pdf",
    "gemini_summary": "Order passed accepting hearing on the basis of torn original record along with three sets of reconstructed paperbooks filed by respondents' counsel. Case scheduled for next hearing.",
    "has_directions": true,
    "directions": "Matter accepted to be heard on reconstructed paperbooks. List this case on 03.11.2026 for further hearing.",
    "deadline_date": "2026-11-03",
    "action_required": "Compliance / Next Listing Registration",
    "details": "Order No: 87, Order Date: 28-10-2026, Bench: Hon'ble Ramesh Chand Malviya, J. Next Listing: 03-11-2026"
  },
  {
    "id": "upd_fa227_1966_doc_lcr",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "227",
    "case_year": "1966",
    "case_key": "FA/227/1966",
    "dealing_assistant": "Ravi Singh",
    "appellant": "Bidya Singh",
    "respondent": "Shrimati Jaya Devi",
    "update_type": "document",
    "title": "New Document Received: Lower Court Record",
    "doc_type": "Lower Court Record",
    "letter_no": "01",
    "letter_date": "2026-03-02",
    "receiving_date": "2026-03-25",
    "received_from": "Sub Judge",
    "hc_ref_no": "6733",
    "detected_at": "2026-03-25T14:30:00.000Z",
    "status": "read",
    "has_directions": false,
    "directions": "",
    "deadline_date": "",
    "details": "Lower Court Record received from Sub Judge vide Letter No. 01 dated 02-Mar-2026 (HC Ref: 6733)"
  },
  {
    "id": "upd_fa227_1966_ao_vakalatnama",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "227",
    "case_year": "1966",
    "case_key": "FA/227/1966",
    "dealing_assistant": "Ravi Singh",
    "appellant": "Bidya Singh",
    "respondent": "Shrimati Jaya Devi",
    "update_type": "ao_filing",
    "title": "New AO Filing: Vakalatnama",
    "ao_number": "958990/2026",
    "ao_filing_date": "2026-08-29",
    "filed_by": "VIMLESH KUMAR",
    "advocate_name": "Saubhagya Suman",
    "document_type": "VAKALATNAMA",
    "detected_at": "2026-08-29T11:20:00.000Z",
    "status": "read",
    "has_directions": false,
    "directions": "",
    "deadline_date": "",
    "details": "AO No: 958990/2026 filed by VIMLESH KUMAR through Advocate Saubhagya Suman. Document: VAKALATNAMA"
  },
  {
    "id": "upd_fa227_1966_ao_reply_ia",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "227",
    "case_year": "1966",
    "case_key": "FA/227/1966",
    "dealing_assistant": "Ravi Singh",
    "appellant": "Bidya Singh",
    "respondent": "Shrimati Jaya Devi",
    "update_type": "ao_filing",
    "title": "New AO Filing: Reply to IA",
    "ao_number": "958930/2026",
    "ao_filing_date": "2026-08-28",
    "filed_by": "Nagendra Singh",
    "advocate_name": "Suman Kumar",
    "document_type": "Reply to IA",
    "detected_at": "2026-08-28T12:05:00.000Z",
    "status": "read",
    "has_directions": false,
    "directions": "",
    "deadline_date": "",
    "details": "AO No: 958930/2026 filed by Nagendra Singh through Advocate Suman Kumar. Document: Reply to IA"
  }
];

if (typeof window !== 'undefined') {
  window.CASE_UPDATES_DATA = CASE_UPDATES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CASE_UPDATES_DATA };
}
