/* ============================================================
   PATNA HIGH COURT COMPLIANCE MASTER REPOSITORY
   Remote cloud-backed store for active time-bound court order
   compliances (Supabase primary store + remote fallback).
   ============================================================ */

const COMPLIANCES_DATA = [];

if (typeof window !== 'undefined') {
  window.COMPLIANCES_DATA = COMPLIANCES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { COMPLIANCES_DATA };
}
