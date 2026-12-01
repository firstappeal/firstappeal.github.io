/* ============================================================
   PATNA HIGH COURT CASE UPDATES MASTER STORE
   Auto-synced repository of case updates detected by the
   daily background case status monitoring process.
   ============================================================ */

const CASE_UPDATES_META = {
  "baseline_epoch": "2026-12-01T11:00:00+05:30",
  "last_updated_at": "2026-12-01T11:25:46.465099+05:30",
  "last_updated_ist": "01 Dec 2026, 11:25 AM IST",
  "cases_scanned": 5777,
  "total_cases": 5777,
  "snapshots_count": 5777,
  "new_updates_added": 2,
  "total_updates": 2,
  "duration_seconds": 548.2,
  "status": "completed"
};

const CASE_UPDATES_DATA = [
  {
    "id": "upd_fa690_1974_jdg1",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "690",
    "case_year": "1974",
    "case_key": "FA/690/1974",
    "dealing_assistant": "Shreya Suman",
    "appellant": "ARJUN MASAT",
    "respondent": "MOST.SHOBHA and ORS",
    "update_type": "judgment",
    "title": "New Judgment Passed (1)",
    "judgment_number": "1",
    "judgment_date": "2012-01-27",
    "order_date": "2012-01-27",
    "coram": "HONOURABLE MR. JUSTICE SHAILESH KUMAR SINHA",
    "detected_at": "2026-12-01T11:25:41.100955+05:30",
    "status": "new",
    "order_url": "https://patnahighcourt.gov.in/CaseStatus/QlJIQzAxMDAwMjg1MTk3NA==-YpoQW91hmHc=",
    "pdf_filename": "FA_690_1974_Judgment_1.pdf",
    "gemini_summary": "IN THE HIGH COURT OF JUDICATURE AT PATNA CORAM: HONOURABLE MR. JUSTICE SHAILESH KUMAR SINHA ORAL JUDGMENT (Per: HONOURABLE MR. JUSTICE SHAILESH KUMAR SINHA) None appears on behalf of the appellant.",
    "has_directions": false,
    "directions": "",
    "deadline_date": "",
    "action_required": "Information",
    "details": "Judgment No: 1, Date: 2012-01-27"
  },
  {
    "id": "upd_fa42_1973_ord47",
    "case_type": "First Appeal",
    "case_code": "FA",
    "case_no": "42",
    "case_year": "1973",
    "case_key": "FA/42/1973",
    "dealing_assistant": "Neha Dhari Singh",
    "appellant": "SK.AHMAD HUSSAIN and ANR",
    "respondent": "BIBI RABJA and ORS",
    "update_type": "order",
    "title": "New Court Order Passed (Order No. 47)",
    "order_number": "47",
    "order_date": "2026-11-26",
    "coram": "HONOURABLE MR. JUSTICE KHATIM REZA",
    "detected_at": "2026-12-01T11:16:49.704097+05:30",
    "status": "new",
    "order_url": "https://patnahighcourt.gov.in/CaseStatus/QlJIQzAxMDAwMDg4MTk3Mw==-B13uzcURUcY=",
    "pdf_filename": "FA_42_1973_Order_47.pdf",
    "gemini_summary": "None appears on behalf of either of the parties. 2. The Office has reported that direct notices have been issued upon the appellants in compliance of order dated 20.08.2026. It is further reported by the office that the appellant no.1 has refused to receive the notice as per the report of the Postal Peon and so far notice of appellant no.2 is concerned, the same has been returned by the Postal Peon due to insufficien",
    "has_directions": false,
    "directions": "",
    "deadline_date": "",
    "action_required": "Review",
    "details": "Order No: 47, Date: 2026-11-26, Case: FA/42/1973"
  }
];

if (typeof window !== 'undefined') {
  window.CASE_UPDATES_META = CASE_UPDATES_META;
  window.CASE_UPDATES_DATA = CASE_UPDATES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CASE_UPDATES_META, CASE_UPDATES_DATA };
}
