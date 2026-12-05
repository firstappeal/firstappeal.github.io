/* ============================================================
   PATNA HIGH COURT CASE UPDATES MASTER STORE
   Auto-synced repository of case updates detected by the
   daily background case status monitoring process.
   ============================================================ */

const CASE_UPDATES_META = {
  "baseline_epoch": "2026-12-05T11:40:00+05:30",
  "baseline_mode": "rolling",
  "rolling_baseline_at": "2026-12-05T11:40:50.865022+05:30",
  "min_date": "2026-12-05",
  "last_updated_at": "",
  "last_updated_ist": "Recapturing baseline snapshots…",
  "cases_scanned": 0,
  "total_cases": 5777,
  "snapshots_count": 0,
  "new_updates_added": 0,
  "total_updates": 0,
  "duration_seconds": 0,
  "status": "reset"
};

const CASE_UPDATES_DATA = [];

if (typeof window !== 'undefined') {
  window.CASE_UPDATES_META = CASE_UPDATES_META;
  window.CASE_UPDATES_DATA = CASE_UPDATES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CASE_UPDATES_META, CASE_UPDATES_DATA };
}
