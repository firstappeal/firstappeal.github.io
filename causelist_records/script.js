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

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = msg;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.style.opacity = '1');
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

const recordsTbody = document.getElementById('recordsTbody');
const timelineGrid = document.getElementById('timelineGrid');

let allScrapedLists = [];
let selectedDateStr = null; // YYYY-MM-DD

const MONTH_MAP = {
    jan:0, feb:1, mar:2, apr:3, may:4, jun:5,
    jul:6, aug:7, sep:8, oct:9, nov:10, dec:11,
    january:0, february:1, march:2, april:3, may:4, june:5,
    july:6, august:7, september:8, october:9, november:10, december:11
};

function normalizeDateStr(raw) {
    if (!raw) return null;
    const s = raw.trim();

    // Format: YYYY-MM-DD
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) {
        return `${m[1]}-${String(parseInt(m[2], 10)).padStart(2, '0')}-${String(parseInt(m[3], 10)).padStart(2, '0')}`;
    }

    // Format: DD-Mon-YYYY  e.g. "03-Sep-2026"
    m = s.match(/^(\d{1,2})[-/\s]([A-Za-z]+)[-/\s](\d{4})$/);
    if (m) {
        const day = parseInt(m[1], 10);
        const mon = MONTH_MAP[m[2].toLowerCase()];
        const yr  = parseInt(m[3], 10);
        if (mon !== undefined) {
            return `${yr}-${String(mon+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        }
    }

    // Format: DD-MM-YYYY or D/M/YYYY or DD.MM.YYYY
    m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);
    if (m) {
        const day = parseInt(m[1], 10);
        const mon = parseInt(m[2], 10) - 1;
        const yr  = parseInt(m[3], 10);
        if (mon >= 0 && mon <= 11 && day >= 1 && day <= 31) {
            return `${yr}-${String(mon+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        }
    }

    // Format: "Thursday 3rd September, 2026"
    m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)[,\s]+(\d{4})\b/);
    if (m) {
        const day = parseInt(m[1], 10);
        const mon = MONTH_MAP[m[2].toLowerCase()];
        const yr  = parseInt(m[3], 10);
        if (mon !== undefined && yr > 2000) {
            return `${yr}-${String(mon+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
        }
    }

    return null;
}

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

function renderTable() {
    let html = '';
    let hasCases = false;

    const searchInput = document.getElementById('caseSearch');
    const searchQuery = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const normSearch = searchQuery.replace(/\s+/g, '/');
    const clearDateBtn = document.getElementById('clearDateFilterBtn');
    const subtitleEl = document.getElementById('recordSubtitle');
    if (clearDateBtn) clearDateBtn.style.display = selectedDateStr ? 'inline-flex' : 'none';
    if (subtitleEl) {
        subtitleEl.textContent = selectedDateStr
            ? `Showing records for ${selectedDateStr}${searchQuery ? ` matching "${searchQuery}"` : ''}.`
            : (searchQuery
                ? `Searching across all days for "${searchQuery}".`
                : 'Detailed list of all FA cases printed in the last 30 days.');
    }

    if (searchQuery) {
        const scopeLists = selectedDateStr
            ? allScrapedLists.filter(l => l._normalizedDate === selectedDateStr)
            : [...allScrapedLists].sort((a, b) => String(b._normalizedDate || '').localeCompare(String(a._normalizedDate || '')));
        scopeLists.forEach(list => {
            (list.cases || []).forEach(c => {
                const cNoStr = String(c.case_no || '').toLowerCase();
                const cCompact = cNoStr.replace(/\s+/g, '/');
                if (cNoStr && (cNoStr.includes(searchQuery) || cCompact.includes(normSearch))) {
                    hasCases = true;
                    const da = (c.dealing_assistant || '').trim() || getDaForCase(c.case_no, c.case_year);
                    const statusUrl = typeof getCaseStatusUrl === 'function' ? getCaseStatusUrl('FA', c.case_no, c.case_year) : 'https://patnahighcourt.gov.in/';
                    html += `<tr>
                        <td>${esc(list._normalizedDate || 'N/A')}</td>
                        <td>
                            <a href="${esc(statusUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:none;font-weight:700;" title="Open official Patna High Court Case Status in new tab">
                                ${esc(c.case_no)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7em;margin-left:3px;opacity:0.85;"></i>
                            </a>
                        </td>
                        <td>${esc(c.judge || 'N/A')}</td>
                        <td>${esc(da || 'N/A')}</td>
                    </tr>`;
                }
            });
        });
        if (!hasCases) {
            html = `<tr><td colspan="4" style="text-align:center;color:#94a3b8;">No matching cases found for "${esc(searchQuery)}"${selectedDateStr ? ` on ${esc(selectedDateStr)}` : ''}.</td></tr>`;
        }
        recordsTbody.innerHTML = html;
        return;
    }

    if (!selectedDateStr) {
        recordsTbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#94a3b8;">Select a date from the timeline above to view its causelist records.</td></tr>';
        return;
    }

    const listsToRender = allScrapedLists.filter(l => l._normalizedDate === selectedDateStr);

    if (!listsToRender.length) {
        html = `<tr><td colspan="4" style="text-align:center;color:#94a3b8;">No causelist records found for this date.</td></tr>`;
    } else {
        listsToRender.forEach(list => {
            (list.cases || []).forEach(c => {
                hasCases = true;
                const da = (c.dealing_assistant || '').trim() || getDaForCase(c.case_no, c.case_year);
                const statusUrl = typeof getCaseStatusUrl === 'function' ? getCaseStatusUrl('FA', c.case_no, c.case_year) : 'https://patnahighcourt.gov.in/';
                html += `<tr>
                    <td>${esc(list._normalizedDate)}</td>
                    <td>
                        <a href="${esc(statusUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:none;font-weight:700;" title="Open official Patna High Court Case Status in new tab">
                            ${esc(c.case_no)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7em;margin-left:3px;opacity:0.85;"></i>
                        </a>
                    </td>
                    <td>${esc(c.judge || 'N/A')}</td>
                    <td>${esc(da || 'N/A')}</td>
                </tr>`;
            });
        });
        if (!hasCases) {
            html = `<tr><td colspan="4" style="text-align:center;color:#94a3b8;">No FA cases printed on this date.</td></tr>`;
        }
    }
    recordsTbody.innerHTML = html;
}

function renderTimeline() {
    const today = new Date();
    const todayDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const minDate = new Date(2026, 8, 1);

    // Include tomorrow / upcoming dates if already printed & scraped (up to +5 days ahead)
    let startDay = todayDay;
    const maxAllowedFuture = new Date(todayDay.getFullYear(), todayDay.getMonth(), todayDay.getDate() + 5);
    allScrapedLists.forEach(l => {
        if (!l._normalizedDate) return;
        const parts = l._normalizedDate.split('-').map(Number);
        if (parts.length === 3) {
            const ld = new Date(parts[0], parts[1] - 1, parts[2]);
            if (ld > startDay && ld <= maxAllowedFuture) {
                startDay = ld;
            }
        }
    });

    const bottomDay = new Date(todayDay.getFullYear(), todayDay.getMonth(), todayDay.getDate() - 29);
    const effectiveMin = bottomDay > minDate ? bottomDay : minDate;
    let timelineHtml = '';

    for (let d = new Date(startDay); d >= effectiveMin; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1)) {

        const yr  = d.getFullYear();
        const mon = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const dateStr = `${yr}-${mon}-${day}`;

        let totalCases = 0;
        let hasRecord = false;
        allScrapedLists.forEach(l => {
            if (l._normalizedDate === dateStr) {
                hasRecord = true;
                totalCases += (l.cases || []).length;
            }
        });

        const displayDate = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
        const isActive = dateStr === selectedDateStr ? 'active' : '';

        if (hasRecord) {
            if (totalCases > 0) {
                timelineHtml += `
                    <div class="timeline-item status-printed ${isActive}" data-date="${dateStr}">
                        <div class="timeline-date">${displayDate}</div>
                        <div class="timeline-desc"><strong>${totalCases}</strong> FA Cases Printed</div>
                    </div>`;
            } else {
                timelineHtml += `
                    <div class="timeline-item status-none ${isActive}" data-date="${dateStr}">
                        <div class="timeline-date">${displayDate}</div>
                        <div class="timeline-desc">No FA Cases Printed</div>
                    </div>`;
            }
        } else {
            timelineHtml += `
                <div class="timeline-item status-missing ${isActive}" data-date="${dateStr}">
                    <div class="timeline-date">${displayDate}</div>
                    <div class="timeline-desc">Causelist Not Printed</div>
                </div>`;
        }
    }
    timelineGrid.innerHTML = timelineHtml;

    document.querySelectorAll('.timeline-item').forEach(item => {
        item.addEventListener('click', (e) => {
            const clickedDate = e.currentTarget.getAttribute('data-date');
            selectedDateStr = (selectedDateStr === clickedDate) ? null : clickedDate;
            renderTimeline();
            renderTable();
        });
    });
}

async function loadRecords() {
    if (!window.PortalDB) return;
    try {
        const allLists = await window.PortalDB.getCauseLists();
        const rawScraped = allLists.filter(l => !(l.header && l.header.head_court));

        // Normalize each record's date and deduplicate — keep record with most cases per date
        const byDate = new Map();
        for (const l of rawScraped) {
            const rawDate = l.date || (l.header && l.header.date) || "";
            const norm = normalizeDateStr(rawDate);
            l._normalizedDate = norm;
            if (!norm) continue;

            if (!byDate.has(norm)) {
                byDate.set(norm, l);
            } else {
                const existing = byDate.get(norm);
                if ((l.cases || []).length > (existing.cases || []).length) {
                    byDate.set(norm, l);
                }
            }
        }

        allScrapedLists = Array.from(byDate.values());

        renderTimeline();
        renderTable();

    } catch (e) {
        console.error(e);
        recordsTbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#ef4444;">Error loading records.</td></tr>';
        timelineGrid.innerHTML = '<div style="color:#ef4444;padding:12px;">Error loading timeline.</div>';
    }
}

document.addEventListener('DOMContentLoaded', () => {
    loadRecords();
    const searchInput = document.getElementById('caseSearch');
    if (searchInput) {
        searchInput.addEventListener('input', renderTable);
    }
    const clearDateBtn = document.getElementById('clearDateFilterBtn');
    if (clearDateBtn) {
        clearDateBtn.addEventListener('click', () => {
            selectedDateStr = null;
            renderTimeline();
            renderTable();
        });
    }
});
