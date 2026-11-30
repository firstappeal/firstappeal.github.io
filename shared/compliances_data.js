/* ============================================================
   PATNA HIGH COURT COMPLIANCE MASTER REPOSITORY
   Remote cloud-backed store for active time-bound court order
   compliances. Automatically maintained by the daily cloud workflow.
   Completed orders are pruned 15 days after completion to keep data light.
   ============================================================ */

const COMPLIANCES_DATA = [
  {
    "id": "comp_fa227_1966_ord87",
    "case_type": "First Appeal",
    "case_no": "227",
    "case_year": "1966",
    "dealing_assistant": "Suman Kumar",
    "appellant": "Bidya Singh",
    "respondent": "Shrimati Jaya Devi",
    "order_date": "2026-10-28",
    "deadline": "2026-11-03",
    "category": "Reconstructed Paperbooks",
    "priority": "High",
    "nature_of_compliance": "Compliance of High Court Order",
    "nature": "Compliance of High Court Order",
    "directions": "Matter accepted to be heard on reconstructed paperbooks. List this case on 03.11.2026 for further hearing.",
    "status": "pending",
    "created_at": "2026-10-28T16:00:00.000Z"
  }
];

if (typeof window !== 'undefined') {
  window.COMPLIANCES_DATA = COMPLIANCES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { COMPLIANCES_DATA };
}
