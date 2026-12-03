// Load custom assistants into ASSISTANTS_DB globally
try {
  const stored = localStorage.getItem("patna_custom_assistants_v1");
  if (stored) {
    const customAssistants = JSON.parse(stored);
    if (typeof ASSISTANTS_DB !== "undefined") {
      for (const [caseNo, name] of Object.entries(customAssistants)) {
        if (name === null || name === "") {
          delete ASSISTANTS_DB[caseNo];
        } else {
          ASSISTANTS_DB[caseNo] = name;
        }
      }
    }
  }
} catch (e) { console.error("Error loading custom assistants", e); }

/* ============================================================
   PATNA HIGH COURT — SECTION ANALYTICS SCRIPT
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {

  let lcrCalls    = [];
  let noticeForms = [];
  let directNotes = [];
  let causeLists  = [];
  let fileTracking= [];
  let caseRecords = [];
  let compliances = [];
  let crCount     = 0;

  /* ── Global Helpers ───────────────────────────────────────── */
  function normalizeCaseKey(caseNo, caseYear) {
    if (!caseNo) return '';
    let c = String(caseNo).replace('FA/', '').trim();
    if (c.includes('/')) {
      const parts = c.split('/');
      c = parts.length === 3 ? `${parts[1]}/${parts[2]}` : c;
    } else if (caseYear) {
      c = `${c}/${caseYear}`;
    }
    return c;
  }

  function getDaForCase(caseNo, caseYear) {
    if (typeof ASSISTANTS_DB === 'undefined') return '';
    const c = normalizeCaseKey(caseNo, caseYear);
    return ASSISTANTS_DB[c] || '';
  }

  /* ── Build DA summary from actual case records & ASSISTANTS_DB ── */
  function buildDAs() {
    const daNames = new Set();
    if (typeof ASSISTANTS_DB !== 'undefined') {
      Object.values(ASSISTANTS_DB).forEach(n => daNames.add(String(n).trim()));
    }
    caseRecords.forEach(r => {
      if (r.dealing_assistant) daNames.add(r.dealing_assistant.trim());
    });
    
    const counts = {};
    daNames.forEach(n => counts[n] = 0);
    
    caseRecords.forEach(r => {
      const da = (r.dealing_assistant || '').trim() || getDaForCase(r.case_no, r.case_year);
      if (da && counts[da] !== undefined) counts[da]++;
      else if (da) counts[da] = 1;
    });
    
    return Object.entries(counts)
      .map(([name, casesAllotted], i) => ({ rank: 0, name, casesAllotted }))
      .sort((a, b) => b.casesAllotted - a.casesAllotted)
      .map((d, i) => ({ ...d, rank: i + 1 }));
  }

  /* ── Build decade distribution from CASES_DB or caseRecords ─────────────── */
  function buildDecades() {
    const decades = {};
    
    if (caseRecords && caseRecords.length > 0) {
      caseRecords.forEach(c => {
        const yr = parseInt(c.case_year, 10);
        if (!isNaN(yr)) {
          const dec = `${Math.floor(yr / 10) * 10}s`;
          decades[dec] = (decades[dec] || 0) + 1;
        }
      });
    } else if (typeof CASES_DB !== 'undefined') {
      for (const key of Object.keys(CASES_DB)) {
        const parts = key.split('/');
        if (parts.length === 3) {
          const yr = parseInt(parts[2], 10);
          if (!isNaN(yr)) {
            const dec = `${Math.floor(yr / 10) * 10}s`;
            decades[dec] = (decades[dec] || 0) + 1;
          }
        }
      }
    }
    return decades;
  }

  /* ── Fetch all API data ───────────────────────────────────── */
  async function fetchAll() {
    try {
      if (window.PortalDB) {
        const results = await Promise.allSettled([
          window.PortalDB.getAnalytics(),
          window.PortalDB.getCaseRecords('id,case_no,case_year,appellant,respondent,lc_court,date_of_judgment,record_room_bundle_no,suit_value,dealing_assistant')
        ]);
        if (results[0].status === 'fulfilled' && results[0].value) {
          const analyticsData = results[0].value;
          lcrCalls     = analyticsData.lcr_calls      || [];
          noticeForms  = analyticsData.notice_forms   || [];
          directNotes  = analyticsData.direct_notices || [];
          causeLists   = analyticsData.cause_lists    || [];
          fileTracking = analyticsData.file_tracking  || [];
          compliances  = analyticsData.compliances    || [];
          crCount      = analyticsData.case_records_count || 0;
        } else if (results[0].status === 'rejected') {
          console.warn('getAnalytics failed:', results[0].reason);
        }
        if (results[1].status === 'fulfilled' && Array.isArray(results[1].value)) {
          caseRecords = results[1].value;
        } else if (results[1].status === 'rejected') {
          console.warn('getCaseRecords failed:', results[1].reason);
        }
      }
    } catch (e) {
      console.warn('Analytics API error:', e);
    }
    // Update last synced time
    const syncEl = document.getElementById('lastSyncedTime');
    if (syncEl) syncEl.textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    render();
  }

  /* ── Main render ──────────────────────────────────────────── */
  function render() {
    renderKPIs();
    renderCompleteness();
    renderDecades();
    renderDAs();
  }

  /* ── KPI Cards ───────────────────────────────────────────── */
  function renderKPIs() {
    const das = buildDAs();
    const totalCases = typeof CASES_DB !== 'undefined' ? Object.keys(CASES_DB).length : crCount;

    // Records with LC court filled (from case_records data_json)
    const withLC = caseRecords.filter(r => r.lc_court && r.lc_court.trim()).length;

    const totalDocs = lcrCalls.length + noticeForms.length + directNotes.length;
    const pendingCompliances = compliances.filter(c => c.status !== 'complied').length;

    setText('kpiTotalCases',          totalCases.toLocaleString('en-IN'));
    setText('kpiDAs',                 das.filter(d => !d.name.includes('/')).length);
    setText('kpiRecordsFilled',       withLC.toLocaleString('en-IN'));
    setText('kpiDocsGenerated',       totalDocs.toLocaleString('en-IN'));
    setText('kpiCompliancesPending',  pendingCompliances.toLocaleString('en-IN'));
  }

  /* ── Completeness bars ────────────────────────────────────── */
  function renderCompleteness() {
    const total = caseRecords.length || crCount || 5708;

    const metrics = [
      {
        label: 'Party Names (Appellant & Respondent)',
        icon: 'fa-users',
        color: '#22c55e',
        count: caseRecords.filter(r => r.appellant && r.respondent).length,
        note: 'From Supabase Case Records & Master Registry'
      },
      {
        label: 'Lower Court Details',
        icon: 'fa-landmark',
        color: '#3b82f6',
        count: caseRecords.filter(r => r.lc_court && r.lc_court.trim()).length,
        note: 'Filled via LCR Call auto-sync'
      },
      {
        label: 'Judgment / Decree Dates',
        icon: 'fa-calendar-check',
        color: '#a855f7',
        count: caseRecords.filter(r => r.date_of_judgment && r.date_of_judgment.trim()).length,
        note: 'Entered during LCR sync'
      },
      {
        label: 'Record Room Bundle Numbers',
        icon: 'fa-box-archive',
        color: '#f59e0b',
        count: caseRecords.filter(r => r.record_room_bundle_no && r.record_room_bundle_no.trim()).length,
        note: 'Assigned by Record Room staff'
      },
      {
        label: 'Valuation (Suit / Appeal)',
        icon: 'fa-indian-rupee-sign',
        color: '#14b8a6',
        count: caseRecords.filter(r => r.suit_value && r.suit_value.trim()).length,
        note: 'Optional financial valuation field'
      }
    ];

    const grid = document.getElementById('completenessGrid');
    if (!grid) return;

    document.getElementById('totalRecordsBadge').textContent =
      `${total.toLocaleString('en-IN')} Cases`;

    grid.innerHTML = metrics.map(m => {
      const pct = total > 0 ? Math.round((m.count / total) * 100) : 0;
      return `
        <div class="completeness-item">
          <div class="ci-header">
            <div class="ci-label">
              <i class="fa-solid ${m.icon}" style="color:${m.color};"></i>
              <strong>${m.label}</strong>
            </div>
            <div class="ci-stats">
              <span class="ci-count">${m.count.toLocaleString('en-IN')}</span>
              <span class="ci-pct" style="color:${m.color};">${pct}%</span>
            </div>
          </div>
          <div class="ci-bar-bg">
            <div class="ci-bar-fill" style="width:${pct}%;background:${m.color};"></div>
          </div>
          <div class="ci-note">${m.note}</div>
        </div>
      `;
    }).join('');
  }

  /* ── Decade chart ─────────────────────────────────────────── */
  function renderDecades() {
    const decades = buildDecades();
    const entries = Object.entries(decades).sort((a, b) => a[0].localeCompare(b[0]));
    const max = Math.max(1, ...entries.map(e => e[1]));

    const container = document.getElementById('decadeChart');
    if (!container) return;
    if (entries.length === 0) {
      container.innerHTML = '<div style="color:var(--text-muted);padding:16px;">No case decade data available.</div>';
      return;
    }

    const colors = ['#3b82f6','#22c55e','#a855f7','#f59e0b','#14b8a6','#ef4444','#f97316','#6366f1'];

    container.innerHTML = entries.map(([decade, count], i) => {
      const barH = max > 0 ? Math.round((count / max) * 100) : 0;
      const color = colors[i % colors.length];
      return `
        <div class="decade-bar-wrap">
          <div class="decade-bar-outer">
            <div class="decade-count">${count.toLocaleString('en-IN')}</div>
            <div class="decade-bar" style="height:${barH}%;background:${color};"></div>
          </div>
          <div class="decade-label">${decade}</div>
        </div>
      `;
    }).join('');
  }

  /* ── DA Table ─────────────────────────────────────────────── */
  function renderDAs() {
    const all = buildDAs();
    const query = (document.getElementById('daSearch')?.value || '').toLowerCase().trim();
    const das = query ? all.filter(d => d.name.toLowerCase().includes(query)) : all;
    const total = all.reduce((s, d) => s + d.casesAllotted, 0);

    document.getElementById('daCountBadge').textContent =
      `${das.filter(d => !d.name.includes('/')).length} Assistants`;

    const now = Date.now();
    const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
    const daStats = {};
    all.forEach(d => {
      daStats[d.name] = {
        listed7d: new Set(), printed30d: new Set(), direct7d: new Set(),
        notice7d: new Set(), lcr7d: new Set(), files7d: new Set(),
        complied: 0, pending: 0, overdue: 0
      };
    });

    function addStat(daName, key, caseKey) {
      if (daName && daStats[daName] && caseKey) daStats[daName][key].add(caseKey);
    }

    // Process Compliances per Dealing Assistant
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);

    compliances.forEach(c => {
      const da = (c.dealing_assistant || '').trim() || getDaForCase(c.case_no, c.case_year);
      if (!da) return;
      if (!daStats[da]) {
        daStats[da] = {
          listed7d: new Set(), printed30d: new Set(), direct7d: new Set(),
          notice7d: new Set(), lcr7d: new Set(), files7d: new Set(),
          complied: 0, pending: 0, overdue: 0
        };
      }

      if (c.status === 'complied') {
        daStats[da].complied++;
      } else {
        daStats[da].pending++;
        if (c.deadline) {
          const parts = c.deadline.split('-');
          const deadlineDate = parts.length === 3 ? new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10)) : new Date(c.deadline);
          if (!isNaN(deadlineDate.getTime()) && deadlineDate < todayMidnight) {
            daStats[da].overdue++;
          }
        }
      }
    });

    lcrCalls.forEach(c => {
      const caseKey = normalizeCaseKey(c.case_no, c.case_year);
      const da = (c.dealing_assistant || '').trim() || getDaForCase(c.case_no, c.case_year);
      if (!da) return;
      if (!daStats[da]) daStats[da] = { listed7d: new Set(), printed30d: new Set(), direct7d: new Set(), notice7d: new Set(), lcr7d: new Set(), files7d: new Set(), complied: 0, pending: 0, overdue: 0 };
      
      if (c.saved_at && (now - new Date(c.saved_at).getTime() <= SEVEN_DAYS)) addStat(da, 'lcr7d', caseKey);
    });

    noticeForms.forEach(c => {
      if (c.saved_at && (now - new Date(c.saved_at).getTime() <= SEVEN_DAYS)) {
        const caseKey = normalizeCaseKey(c.caseNo || c.case_no, c.case_year);
        const da = (c.dealing_assistant || '').trim() || getDaForCase(c.caseNo || c.case_no, c.case_year);
        addStat(da, 'notice7d', caseKey);
      }
    });

    directNotes.forEach(c => {
      if (c.saved_at && (now - new Date(c.saved_at).getTime() <= SEVEN_DAYS)) {
        const caseKey = normalizeCaseKey(c.caseNo || c.case_no, c.case_year);
        const da = (c.dealing_assistant || '').trim() || getDaForCase(c.caseNo || c.case_no, c.case_year);
        addStat(da, 'direct7d', caseKey);
      }
    });

    function parseClTimestamp(cl) {
      const rawDate = cl?.date || cl?.header?.date || '';
      if (rawDate) {
        const s = String(rawDate).trim();
        const months = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
        let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        m = s.match(/^(\d{1,2})[-/]([A-Za-z]+)[-/](\d{4})$/);
        if (m && months[m[2].slice(0, 3).toLowerCase()] !== undefined) {
          return new Date(Number(m[3]), months[m[2].slice(0, 3).toLowerCase()], Number(m[1])).getTime();
        }
        m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);
        if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])).getTime();
      }
      return cl?.saved_at ? new Date(cl.saved_at).getTime() : NaN;
    }

    causeLists.forEach(cl => {
      const clTime = parseClTimestamp(cl);
      if (!isNaN(clTime)) {
        const isListingForm = cl.header && cl.header.head_court;

        (cl.cases || []).forEach(c => {
          const caseKey = normalizeCaseKey(c.case_no || c.caseNo, c.case_year);
          const da = (c.dealing_assistant || '').trim() || getDaForCase(c.case_no || c.caseNo, c.case_year);
          
          if (isListingForm) {
            if (now - clTime <= SEVEN_DAYS && now - clTime >= -86400000) {
              addStat(da, 'listed7d', caseKey);
            }
          } else {
            if (now - clTime <= THIRTY_DAYS && now - clTime >= -86400000) {
              addStat(da, 'printed30d', caseKey);
            }
          }
        });
      }
    });

    fileTracking.forEach(ft => {
      // "In movement" means status is out, or it was moved recently
      if (ft.status === 'out' || (ft.timestamp && (now - new Date(ft.timestamp).getTime() <= SEVEN_DAYS))) {
        const cleanedNo = String(ft.caseNo || '').replace(/^(?:FA|MA|SA|CA)\s*\/?\s*/i, '').trim();
        const caseKey = normalizeCaseKey(cleanedNo, null);
        const da = (ft.assistant || '').trim() || getDaForCase(cleanedNo, null);
        addStat(da, 'files7d', caseKey);
      }
    });

    const tbody = document.getElementById('daTableBody');
    if (!tbody) return;
    if (das.length === 0) {
      tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;color:var(--text-muted);padding:20px;">No Dealing Assistants match your search.</td></tr>';
      return;
    }

    tbody.innerHTML = das.map(d => {
      const pct = total > 0 ? ((d.casesAllotted / total) * 100).toFixed(1) : 0;
      const barW = Math.min(parseFloat(pct) * 4, 100);
      const stat = daStats[d.name] || {
        listed7d: new Set(), printed30d: new Set(), direct7d: new Set(),
        notice7d: new Set(), lcr7d: new Set(), files7d: new Set(),
        complied: 0, pending: 0, overdue: 0
      };
      
      const listedCount = stat.listed7d.size;
      const printedCount = stat.printed30d.size;
      const directCount = stat.direct7d.size;
      const noticeCount = stat.notice7d.size;
      const lcrStatCount = stat.lcr7d.size;
      const filesCount = stat.files7d.size;
      
      const isShared = d.name.includes('/');

      return `
        <tr>
          <td style="color:var(--text-muted);font-size:0.85rem;">${d.rank}</td>
          <td>
            <strong>${esc(d.name)}</strong>
            ${isShared ? '<div style="font-size:0.74rem;color:var(--text-muted);">Jointly Allotted</div>' : ''}
          </td>
          <td><strong style="font-size:1rem;">${d.casesAllotted.toLocaleString('en-IN')}</strong></td>
          <td>
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="flex:1;background:rgba(255,255,255,0.08);border-radius:4px;height:8px;min-width:80px;">
                <div style="height:8px;border-radius:4px;background:var(--primary-blue);width:${barW}%;"></div>
              </div>
              <span style="font-size:0.8rem;color:var(--text-muted);min-width:38px;">${pct}%</span>
            </div>
          </td>
          <td>
            ${stat.complied > 0
              ? `<a href="../compliance_portal/index.html?da=${encodeURIComponent(d.name)}&status=complied" style="text-decoration:none;"><span class="badge badge-green" style="cursor:pointer;" title="View complied orders for ${esc(d.name)}">${stat.complied}</span></a>`
              : `<span class="badge" style="background:transparent;color:var(--text-muted);">-</span>`}
          </td>
          <td>
            ${stat.pending > 0
              ? `<a href="../compliance_portal/index.html?da=${encodeURIComponent(d.name)}&status=pending" style="text-decoration:none;"><span class="badge badge-orange" style="cursor:pointer;" title="View pending compliances for ${esc(d.name)}">${stat.pending}</span></a>`
              : `<span class="badge" style="background:transparent;color:var(--text-muted);">-</span>`}
          </td>
          <td>
            ${stat.overdue > 0
              ? `<a href="../compliance_portal/index.html?da=${encodeURIComponent(d.name)}&status=lapsed" style="text-decoration:none;"><span class="badge badge-red" style="cursor:pointer;" title="View overdue compliances for ${esc(d.name)}">${stat.overdue}</span></a>`
              : `<span class="badge" style="background:transparent;color:var(--text-muted);">-</span>`}
          </td>
          <td><span class="badge ${listedCount > 0 ? 'badge-blue' : ''}" style="${listedCount === 0 ? 'background:transparent;color:var(--text-muted);' : ''}">${listedCount}</span></td>
          <td><span class="badge ${printedCount > 0 ? 'badge-blue' : ''}" style="${printedCount === 0 ? 'background:transparent;color:var(--text-muted);' : ''}">${printedCount}</span></td>
          <td><span class="badge ${directCount > 0 ? 'badge-purple' : ''}" style="${directCount === 0 ? 'background:transparent;color:var(--text-muted);' : ''}">${directCount}</span></td>
          <td><span class="badge ${noticeCount > 0 ? 'badge-green' : ''}" style="${noticeCount === 0 ? 'background:transparent;color:var(--text-muted);' : ''}">${noticeCount}</span></td>
          <td><span class="badge ${filesCount > 0 ? 'badge-teal' : ''}" style="${filesCount === 0 ? 'background:transparent;color:var(--text-muted);' : ''}">${filesCount}</span></td>
        </tr>
      `;
    }).join('');
  }



  /* ── Helpers ──────────────────────────────────────────────── */
  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }
  function esc(s) {
    if (!s) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ── Event Listeners ──────────────────────────────────────── */
  document.getElementById('refreshBtn').addEventListener('click', fetchAll);
  document.getElementById('printBtn').addEventListener('click', () => window.print());
  document.getElementById('daSearch').addEventListener('input', renderDAs);

  /* ── Boot ─────────────────────────────────────────────────── */
  fetchAll();
});


