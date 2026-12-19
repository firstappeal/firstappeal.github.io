// ── Master Judges List (Default from Patna High Court website: https://patnahighcourt.gov.in/judgel) ──
const DEFAULT_PATNA_JUDGES = (typeof window !== 'undefined' && window.PATNA_HIGH_COURT_JUDGES) ? window.PATNA_HIGH_COURT_JUDGES : [
  "Hon'ble The Acting Chief Justice Sudhir Singh",
  "Hon'ble Mr. Justice Rajeev Ranjan Prasad",
  "Hon'ble Mr. Justice Mohit Kumar Shah",
  "Hon'ble Mr. Justice Bibek Chaudhuri",
  "Hon'ble Mr. Justice Nani Tagia",
  "Hon'ble Mr. Justice Sanjay Kumar Singh",
  "Hon'ble Mr. Justice Anil Kumar Sinha",
  "Hon'ble Mr. Justice Prabhat Kumar Singh",
  "Hon'ble Mr. Justice Partha Sarthy",
  "Hon'ble Mr. Justice A. Abhishek Reddy",
  "Hon'ble Mr. Justice Sandeep Kumar",
  "Hon'ble Mr. Justice Purnendu Singh",
  "Hon'ble Mr. Justice Satyavrat Verma",
  "Hon'ble Mr. Justice Rajesh Kumar Verma",
  "Hon'ble Smt. Justice Gunnu Anupama Chakravarthy",
  "Hon'ble Mr. Justice Rajiv Roy",
  "Hon'ble Mr. Justice Harish Kumar",
  "Hon'ble Mr. Justice Shailendra Singh",
  "Hon'ble Mr. Justice Arun Kumar Jha",
  "Hon'ble Mr. Justice Jitendra Kumar",
  "Hon'ble Mr. Justice Alok Kumar Pandey",
  "Hon'ble Mr. Justice Sunil Dutta Mishra",
  "Hon'ble Mr. Justice Chandra Shekhar Jha",
  "Hon'ble Mr. Justice Khatim Reza",
  "Hon'ble Mr. Justice Dr. Anshuman",
  "Hon'ble Mr. Justice Rudra Prakash Mishra",
  "Hon'ble Mr. Justice Ramesh Chand Malviya",
  "Hon'ble Mr. Justice Shashi Bhushan Prasad Singh",
  "Hon'ble Mr. Justice Ashok Kumar Pandey",
  "Hon'ble Mr. Justice Alok Kumar Sinha",
  "Hon'ble Mr. Justice Sourendra Pandey",
  "Hon'ble Justice Smt. Soni Shrivastava",
  "Hon'ble Mr. Justice Ajit Kumar",
  "Hon'ble Mr. Justice Ritesh Kumar",
  "Hon'ble Mr. Justice Praveen Kumar",
  "Hon'ble Mr. Justice Ansul",
  "Hon'ble Mr. Justice Ranjan Kumar Jha",
  "Hon'ble Mr. Justice Kumar Manish",
  "Hon'ble Mr. Justice Raj Kumar",
  "Hon'ble Mr. Justice Rana Vikram Singh",
  "Hon'ble Mr. Justice Vikash Kumar",
  "Hon'ble Mr. Justice Girijish Kumar",
  "Hon'ble Mr. Justice Alok Kumar"
];

const STORAGE_KEY_JUDGES = 'patna_judges_v4';

function loadInitialJudges() {
  try {
    const v4 = JSON.parse(localStorage.getItem(STORAGE_KEY_JUDGES));
    if (v4 && Array.isArray(v4) && v4.length >= 20) {
      return v4;
    }
    // Check old v3: if user had customized beyond 3 placeholder judges, merge
    const v3 = JSON.parse(localStorage.getItem('patna_judges_v3') || '[]');
    if (v3 && Array.isArray(v3) && v3.length > 3) {
      const merged = Array.from(new Set([...DEFAULT_PATNA_JUDGES, ...v3]));
      localStorage.setItem(STORAGE_KEY_JUDGES, JSON.stringify(merged));
      return merged;
    }
  } catch (e) {
    console.warn('Error loading judges from localStorage:', e);
  }
  localStorage.setItem(STORAGE_KEY_JUDGES, JSON.stringify(DEFAULT_PATNA_JUDGES));
  return [...DEFAULT_PATNA_JUDGES];
}

let JUDGES = loadInitialJudges();

// ── Master Allocation Rules List (persisted in LocalStorage) ──────────
let RULES = JSON.parse(localStorage.getItem('patna_rules_v3')) || [
  { heading: 'any', operator: '<=', year: 1994, judge: "Hon'ble Mr. Justice Ramesh Chand Malviya" },
  { heading: 'any', operator: '<=', year: 2015, judge: "Hon'ble Mr. Justice Sourendra Pandey" },
  { heading: 'any', operator: 'any', year: '', judge: "Hon'ble Mr. Justice Rudra Prakash Mishra" }
];

// ── Default Sample Data from listing.odt ───────────────────────────
const DEFAULT_ROWS = [];

// ── Print Mode State ───────────────────────────────────────────────
let currentPrintMode = 'full'; // 'full' or 'short'

function escPrintHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function triggerPrintAfterSync() {
  const count = syncPrintTable();
  if (!count) {
    alert('प्रिंट करने के लिए कोई केस नहीं है। (No cases to print.)');
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.print();
    });
  });
}

async function printShort() {
  currentPrintMode = 'short';
  triggerPrintAfterSync();
}

async function printFull() {
  currentPrintMode = 'full';
  triggerPrintAfterSync();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeprint', () => {
    syncPrintTable();
  });
}

function showToast(msg) {
  let toast = document.getElementById('_autoSaveToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = '_autoSaveToast';
    Object.assign(toast.style, {
      position: 'fixed', bottom: '28px', right: '28px', zIndex: '99999',
      background: '#166534', color: '#dcfce7', padding: '10px 18px',
      borderRadius: '8px', fontFamily: 'inherit', fontSize: '0.88rem',
      fontWeight: '600', boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
      transition: 'opacity 0.4s', opacity: '0', pointerEvents: 'none'
    });
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  clearTimeout(toast._hideTimer);
  toast._hideTimer = setTimeout(() => { toast.style.opacity = '0'; }, 3000);
}

let CASE_WARNING_FLAGS = new Map();

function normalizeListingKey(raw) {
  const primary = String(raw || '').split(/\bwith\b/i)[0].trim();
  const c = primary
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^(?:F\.?A\.?|M\.?A\.?|S\.?A\.?|C\.?A\.?|C\.?R\.?|FA|MA|SA|CA|CR)(?:NO\.?)?\/?/i, '')
    .trim();
  const m = c.match(/^(\d+)\/(\d{4})/);
  return m ? `${m[1]}/${m[2]}` : c;
}

/** Resolve a case record from CASES_DB supporting FA/num/year, num/year, leading zeros, and "with" clauses. */
function lookupCaseInDB(rawCaseNo, nature = 'FA') {
  if (typeof CASES_DB === 'undefined' || !rawCaseNo) return null;
  const primary = String(rawCaseNo).split(/\bwith\b/i)[0].trim();
  if (!primary) return null;

  const upperNoSpace = primary.toUpperCase().replace(/\s+/g, '');
  const cleanNature = String(nature || 'FA').trim().toUpperCase() || 'FA';
  const normKey = normalizeListingKey(primary);
  const candidates = [upperNoSpace, `${cleanNature}/${upperNoSpace}`];
  if (normKey) {
    candidates.push(`${cleanNature}/${normKey}`, `FA/${normKey}`);
    const stripped = normKey.replace(/^0+(\d+\/\d{4})$/, '$1');
    if (stripped !== normKey) {
      candidates.push(`${cleanNature}/${stripped}`, `FA/${stripped}`);
    }
  }

  for (const key of candidates) {
    if (key && CASES_DB[key]) {
      return { key, data: CASES_DB[key] };
    }
  }

  // Case-insensitive fallback if custom entries use mixed casing
  const targetSuffix = normKey ? `/${normKey}` : '';
  for (const key of Object.keys(CASES_DB)) {
    const normDbKey = key.toUpperCase().replace(/\s+/g, '');
    if (normDbKey === upperNoSpace || (targetSuffix && normDbKey.endsWith(targetSuffix))) {
      return { key, data: CASES_DB[key] };
    }
  }
  return null;
}

/** Resolve the dealing assistant for a case number from ASSISTANTS_DB. */
function lookupAssistantInDB(rawCaseNo) {
  if (typeof ASSISTANTS_DB === 'undefined' || !rawCaseNo) return '';
  const trimmed = String(rawCaseNo).trim();
  const normKey = normalizeListingKey(trimmed);
  const stripped = normKey.replace(/^0+(\d+\/\d{4})$/, '$1');
  return ASSISTANTS_DB[trimmed] || ASSISTANTS_DB[normKey] || ASSISTANTS_DB[stripped] || '';
}

async function loadCaseWarningFlags() {
  if (!window.PortalDB) return;
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const map = new Map();
    const toFlagKey = (no, yr, fallbackKey = '') => {
      const raw = (no && yr) ? `${String(no).trim()}/${String(yr).trim()}` : String(fallbackKey || '').trim();
      return normalizeListingKey(raw).replace(/^0+(\d+\/\d{4})$/, '$1');
    };
    const ensure = k => {
      if (!map.has(k)) map.set(k, { overdueComp: false, pendingComp: false, lcrPending: '', pendingIAs: '', newDocs: [], newAoFilings: [] });
      return map.get(k);
    };

    const fallbackUpdates = (typeof window !== 'undefined' && Array.isArray(window.CASE_UPDATES_DATA))
      ? window.CASE_UPDATES_DATA
      : (typeof CASE_UPDATES_DATA !== 'undefined' && Array.isArray(CASE_UPDATES_DATA) ? CASE_UPDATES_DATA : []);

    const [comps, crRows, updates] = await Promise.all([
      window.PortalDB.getCompliances().catch(() => []),
      window.PortalDB.getCaseRecords('case_type,case_no,case_year,appellant,respondent,data_json').catch(() => []),
      typeof window.PortalDB.getCaseUpdates === 'function'
        ? window.PortalDB.getCaseUpdates().catch(() => fallbackUpdates)
        : Promise.resolve(fallbackUpdates)
    ]);

    (comps || []).forEach(c => {
      if (c.status === 'complied' || !c.case_no || !c.case_year) return;
      const k = toFlagKey(c.case_no, c.case_year);
      if (!k) return;
      const entry = ensure(k);
      const d = c.deadline ? new Date(c.deadline) : null;
      if (d && !isNaN(d.getTime()) && d < today) {
        entry.overdueComp = true;
      } else {
        entry.pendingComp = true;
      }
    });

    (crRows || []).forEach(r => {
      const dj = (r && typeof r.data_json === 'object' && r.data_json) ? r.data_json : {};
      if (!r.case_no || !r.case_year) return;
      const lcr = (dj.lcr_status === 'Not Called' || dj.lcr_status === 'Called' || dj.lcr_status === 'Part-LCR') ? dj.lcr_status : '';
      const ias = dj.pending_ias || '';
      if (lcr || ias) {
        const k = toFlagKey(r.case_no, r.case_year);
        if (!k) return;
        const entry = ensure(k);
        if (lcr) entry.lcrPending = lcr;
        if (ias) entry.pendingIAs = ias;
      }
    });

    (updates || []).forEach(u => {
      if (!u || u.status === 'reviewed') return;
      if (u.update_type !== 'document' && u.update_type !== 'ao_filing') return;
      const k = toFlagKey(u.case_no, u.case_year, u.case_key);
      if (!k) return;
      const entry = ensure(k);
      if (u.update_type === 'document') {
        const docType = String(u.doc_type || '').trim()
          || String(u.title || '').replace(/^New Document Received:\s*/i, '').trim()
          || 'Document';
        const recDate = String(u.receiving_date || u.date_detected || (u.detected_at || '').slice(0, 10) || '').trim();
        entry.newDocs.push({
          type: docType,
          meta: [String(u.received_from || '').trim(), recDate].filter(Boolean).join(' • ')
        });
      } else {
        const aoDocType = String(u.document_type || '').trim()
          || String(u.title || '').replace(/^New AO Filing:\s*/i, '').trim()
          || 'AO Filing';
        const filingDate = String(u.ao_filing_date || u.date_detected || (u.detected_at || '').slice(0, 10) || '').trim();
        const filedBy = String(u.filed_by || '').trim();
        const aoNo = String(u.ao_number || '').trim();
        entry.newAoFilings.push({
          type: aoDocType,
          meta: [aoNo ? `AO ${aoNo}` : '', filedBy, filingDate].filter(Boolean).join(' • ')
        });
      }
    });

    CASE_WARNING_FLAGS = map;
    document.querySelectorAll('#editorTableBody tr').forEach(tr => {
      refreshRowWarnings(tr);
      const caseInp = tr.querySelector('.case-no-field');
      const appInp = tr.querySelector('.appellant-field');
      const natureVal = tr.querySelector('.nature-field')?.value || 'FA';
      if (caseInp && appInp && !appInp.value.trim() && caseInp.value.trim()) {
        const match = lookupCaseInDB(caseInp.value, natureVal);
        if (match && match.data && match.data.appellant) {
          appInp.value = match.data.appellant;
          appInp.dataset.autoFilled = '1';
        }
      }
    });
    syncPrintTable();
  } catch (e) {
    console.warn('Warning flags fetch skipped:', e);
  }
}

function refreshRowWarnings(tr) {
  if (!tr) return;
  const box = tr.querySelector('.lf-warn-strip');
  const caseInp = tr.querySelector('.case-no-field');
  if (!box || !caseInp) return;
  const key = normalizeListingKey(caseInp.value).replace(/^0+(\d+\/\d{4})$/, '$1');
  const f = CASE_WARNING_FLAGS.get(key);
  if (!f) {
    box.innerHTML = '';
    box.style.display = 'none';
    return;
  }
  const pills = [];
  if (f.overdueComp) pills.push('<span class="lf-warn-pill red">Overdue Compliance</span>');
  else if (f.pendingComp) pills.push('<span class="lf-warn-pill amber">Pending Compliance</span>');
  if (f.lcrPending) pills.push(`<span class="lf-warn-pill blue">LCR: ${escPrintHtml(f.lcrPending)}</span>`);
  const buildUpdateLinkPill = (items, singularPrefix, pluralPrefix, colorClass, filterParam) => {
    if (!items || !items.length) return '';
    const distinctTypes = [...new Set(items.map(item => item.type))];
    const label = items.length === 1
      ? `${singularPrefix}: ${distinctTypes[0]}`
      : (distinctTypes.length === 1
        ? `${items.length} ${pluralPrefix}: ${distinctTypes[0]}`
        : `${items.length} ${pluralPrefix} (${distinctTypes.slice(0, 2).join(', ')}${distinctTypes.length > 2 ? ', …' : ''})`);
    const tooltip = items.map(item => (item.meta ? `${item.type} (${item.meta})` : item.type)).join('\n');
    const href = `../case_updates/index.html?filter=${filterParam}&search=${encodeURIComponent(key)}`;
    return `<a class="lf-warn-pill ${colorClass}" href="${href}" target="_blank" rel="noopener noreferrer" title="${escPrintHtml(tooltip)}">${escPrintHtml(label)}</a>`;
  };
  const docPill = buildUpdateLinkPill(f.newDocs, 'New Doc', 'New Docs', 'green', 'documents');
  if (docPill) pills.push(docPill);
  const aoPill = buildUpdateLinkPill(f.newAoFilings, 'New AO', 'New AO Filings', 'purple', 'ao_filings');
  if (aoPill) pills.push(aoPill);
  if (pills.length) {
    box.innerHTML = pills.join('');
    box.style.display = 'flex';
  } else {
    box.innerHTML = '';
    box.style.display = 'none';
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // Pre-populate Header Date with current system date
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  document.getElementById('head_date').value = `${day}-${month}-${now.getFullYear()}`;
  
  // Render Judges & Rules lists in the settings UI
  renderJudgesSettings();
  renderRulesSettings();
  
  // Load Default Rows
  DEFAULT_ROWS.forEach(rowData => {
    addNewRow(rowData);
  });
  
  syncHeaders();
  loadCaseWarningFlags();
  
  // Global click & scroll listeners to close autocomplete dropdowns
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.autocomplete-cell')) {
      closeAllSuggestions();
    }
  });
  window.addEventListener('scroll', (e) => {
    if (!e.target || !e.target.closest || !e.target.closest('.suggestions-list')) {
      closeAllSuggestions();
    }
  }, true);
});

// ── Save Lists to LocalStorage ──────────────────────────────────────
function saveJudges() {
  localStorage.setItem(STORAGE_KEY_JUDGES, JSON.stringify(JUDGES));
  localStorage.setItem('patna_judges_v3', JSON.stringify(JUDGES)); // Backward compatibility
  renderJudgesSettings();
  updateAllJudgeDropdowns();
}

function saveRules() {
  localStorage.setItem('patna_rules_v3', JSON.stringify(RULES));
  renderRulesSettings();
  recalculateAllAllocatedJudges();
}

// ── Sync Header Inputs with Print Preview ─────────────────────────
function syncHeaders() {
  document.querySelectorAll('.p_date_span').forEach(span => {
    span.textContent = document.getElementById('head_date').value.trim();
  });
}

// ── Re-calculate Serial Numbers ──────────────────────────────────
function reindexSerialNumbers() {
  const rows = document.querySelectorAll('#editorTableBody tr');
  rows.forEach((row, idx) => {
    row.querySelector('.serial-number').textContent = idx + 1;
  });
  syncPrintTable();
}

// ── Close autocomplete suggestions ───────────────────────────────
function closeAllSuggestions() {
  document.querySelectorAll('.suggestions-list').forEach(div => {
    div.style.display = 'none';
    div.innerHTML = '';
  });
}

// ── Rule Engine: Allocate Judge based on Heading & Year ───────────
function evaluateJudge(heading, caseNoYear) {
  let year = NaN;
  const primary = String(caseNoYear || '').split(/\bwith\b/i)[0].trim();
  const parts = primary.split('/');
  if (parts.length > 0) {
    const lastPart = parts[parts.length - 1];
    year = parseInt(lastPart, 10);
  }
  
  for (const rule of RULES) {
    // Check heading match
    const headingMatch = (rule.heading === 'any' || rule.heading === heading);
    if (!headingMatch) continue;
    
    // Check year match
    let yearMatch = false;
    if (rule.operator === 'any') {
      yearMatch = true;
    } else if (!isNaN(year) && rule.year !== '') {
      const ruleYear = parseInt(rule.year, 10);
      switch (rule.operator) {
        case '<': yearMatch = (year < ruleYear); break;
        case '<=': yearMatch = (year <= ruleYear); break;
        case '>': yearMatch = (year > ruleYear); break;
        case '>=': yearMatch = (year >= ruleYear); break;
        case '=': yearMatch = (year === ruleYear); break;
      }
    }
    
    if (headingMatch && yearMatch) {
      // Ensure the rule's judge still exists in our judges list
      if (JUDGES.includes(rule.judge)) {
        return rule.judge;
      }
    }
  }
  
  // Default to first Judge if no matches
  return JUDGES[0] || 'Unassigned';
}

// ── Re-run rule engine on all non-overridden rows ──────────────────
function recalculateAllAllocatedJudges() {
  const rows = document.querySelectorAll('#editorTableBody tr');
  rows.forEach(row => {
    const judgeSelect = row.querySelector('.judge-field');
    // If user has not manually overridden, auto-recalculate
    if (judgeSelect && !row.dataset.manualJudge) {
      const heading = row.querySelector('.heading-field').value;
      const caseNo = row.querySelector('.case-no-field').value;
      const allocatedJudge = evaluateJudge(heading, caseNo);
      judgeSelect.value = allocatedJudge;
    }
  });
  syncPrintTable();
}

// ── Update Judge selects when Judge List changes ──────────────────
function updateAllJudgeDropdowns() {
  const rows = document.querySelectorAll('#editorTableBody tr');
  rows.forEach(row => {
    const judgeSelect = row.querySelector('.judge-field');
    if (judgeSelect) {
      const currentSelected = judgeSelect.value;
      
      // Re-populate select options
      judgeSelect.innerHTML = JUDGES.map(j => `<option value="${j}">${j}</option>`).join('');
      
      // Restore selected if still valid, else fall back to auto-calculate
      if (JUDGES.includes(currentSelected)) {
        judgeSelect.value = currentSelected;
      } else {
         // Clear manual flag since judge is gone
        const heading = row.querySelector('.heading-field').value;
        const caseNo = row.querySelector('.case-no-field').value;
        judgeSelect.value = evaluateJudge(heading, caseNo);
      }
    }
  });
  syncPrintTable();
}

// ── Add New Row to the Editor Table ────────────────────────────────
function addNewRow(data = {}) {
  const tbody = document.getElementById('editorTableBody');
  const tr = document.createElement('tr');
  const rowId = 'row_' + Math.random().toString(36).substr(2, 9);
  
  const natureVal = data.nature || 'FA';
  const caseNoVal = data.case_no || '';
  const initialCaseMatch = (!data.appellant && caseNoVal) ? lookupCaseInDB(caseNoVal, natureVal) : null;
  const appellantVal = data.appellant || (initialCaseMatch && initialCaseMatch.data && initialCaseMatch.data.appellant) || '';
  const assistantVal = data.assistant || (caseNoVal ? lookupAssistantInDB(caseNoVal) : '');
  const headingVal = data.heading || '';
  const directionVal = data.direction || '';
  const remarksVal = data.remarks || '';
  
  // Calculate allocated judge: prefer provided judge if in JUDGES, else evaluate rule
  let effectiveJudge = data.judge;
  if (effectiveJudge && !JUDGES.includes(effectiveJudge)) {
    const matched = findJudgeInText(effectiveJudge);
    if (matched) effectiveJudge = matched;
  }
  const allocatedJudge = (effectiveJudge && JUDGES.includes(effectiveJudge)) 
    ? effectiveJudge 
    : evaluateJudge(headingVal, caseNoVal);
  
  tr.id = rowId;
  tr.innerHTML = `
    <td class="serial-number" style="text-align: center; font-weight: 600; color: #475569; vertical-align: middle;"></td>
    <td style="text-align: center; font-weight: 600; color: #334155; vertical-align: middle;">
      <span class="nature-label">${escPrintHtml(natureVal)}</span>
      <input type="hidden" class="nature-field" value="${escPrintHtml(natureVal)}" />
    </td>
    <td class="autocomplete-cell">
      <input type="text" class="cell-input case-no-field" value="${escPrintHtml(caseNoVal)}" placeholder="जैसे: 47/2024" autocomplete="off" />
      <div class="suggestions-list" style="display: none;"></div>
      <div class="lf-warn-strip no-print" style="display:none;"></div>
    </td>
    <td>
      <input type="text" class="cell-input appellant-field" value="${escPrintHtml(appellantVal)}" oninput="syncPrintTable()" />
    </td>
    <td>
      <input type="text" class="cell-input assistant-field" value="${escPrintHtml(assistantVal)}" oninput="syncPrintTable()" />
    </td>
    <td>
      <select class="cell-input heading-field" onchange="handleHeadingChange(this)">
        <option value="" ${headingVal === '' ? 'selected' : ''}></option>
        <option value="Office notes" ${headingVal === 'Office notes' ? 'selected' : ''}>Office notes</option>
        <option value="On Petition" ${headingVal === 'On Petition' || headingVal === 'On petition' ? 'selected' : ''}>On Petition</option>
        <option value="Hearing" ${headingVal === 'Hearing' ? 'selected' : ''}>Hearing</option>
        <option value="To Be Mentioned" ${headingVal === 'To Be Mentioned' ? 'selected' : ''}>To Be Mentioned</option>
      </select>
    </td>
    <td>
      <input type="text" class="cell-input direction-field" value="${escPrintHtml(directionVal)}" oninput="syncPrintTable()" />
    </td>
    <td>
      <select class="cell-input remarks-field" onchange="syncPrintTable()">
        <option value=""></option>
        <option value="Fixed" ${remarksVal === 'Fixed' || remarksVal === 'fixed' ? 'selected' : ''}>Fixed</option>
        <option value="Adjourned" ${remarksVal === 'Adjourned' || remarksVal === 'Adj.' ? 'selected' : ''}>Adjourned</option>
        <option value="Fixed Vide Bench Slip" ${remarksVal === 'Fixed Vide Bench Slip' || remarksVal === 'Fixed vide Bench Slip' ? 'selected' : ''}>Fixed Vide Bench Slip</option>
      </select>
    </td>
    <td>
      <select class="cell-input judge-field" onchange="handleJudgeManualChange(this)">
        ${JUDGES.map(j => `<option value="${escPrintHtml(j)}" ${j === allocatedJudge ? 'selected' : ''}>${escPrintHtml(j)}</option>`).join('')}
      </select>
    </td>
    <td style="text-align: center; vertical-align: middle;">
      <button class="btn btn-danger-outline" style="padding: 4px 8px; font-size: 0.75rem;" onclick="deleteRow('${rowId}')">❌</button>
    </td>
  `;
  
  tbody.appendChild(tr);
  
  // Setup Autocomplete on Case Number
  const caseNoInput = tr.querySelector('.case-no-field');
  const suggestionsDiv = tr.querySelector('.suggestions-list');
  const appellantInput = tr.querySelector('.appellant-field');
  const assistantInput = tr.querySelector('.assistant-field');
  const judgeSelect = tr.querySelector('.judge-field');

  if (!data.appellant && initialCaseMatch && initialCaseMatch.data && initialCaseMatch.data.appellant) {
    appellantInput.dataset.autoFilled = '1';
  }

  appellantInput.addEventListener('input', () => {
    delete appellantInput.dataset.autoFilled;
  });
  
  // If judge was explicitly provided, mark as manual so rule re-calculation doesn't overwrite it
  if (effectiveJudge && JUDGES.includes(effectiveJudge)) {
    judgeSelect.value = effectiveJudge;
    tr.dataset.manualJudge = '1';
  }
  
  let activeIndex = -1;

  function applyCaseLookup(rawVal, selectedKey = null) {
    const trimmed = String(rawVal || '').trim();
    if (!tr.dataset.manualJudge) {
      const heading = tr.querySelector('.heading-field').value;
      judgeSelect.value = evaluateJudge(heading, trimmed);
    }

    assistantInput.value = trimmed ? lookupAssistantInDB(trimmed) : '';

    const match = (selectedKey && typeof CASES_DB !== 'undefined' && CASES_DB[selectedKey])
      ? { key: selectedKey, data: CASES_DB[selectedKey] }
      : lookupCaseInDB(trimmed, natureVal);

    if (match && match.data && match.data.appellant) {
      appellantInput.value = match.data.appellant;
      appellantInput.dataset.autoFilled = '1';
    } else if (!trimmed || appellantInput.dataset.autoFilled === '1') {
      appellantInput.value = '';
      delete appellantInput.dataset.autoFilled;
    }

    refreshRowWarnings(tr);
    syncPrintTable();
  }
  
  caseNoInput.addEventListener('input', () => {
    applyCaseLookup(caseNoInput.value);
    
    const query = caseNoInput.value.trim().toUpperCase().replace(/\s+/g, '');
    activeIndex = -1;
    
    if (!query || typeof CASES_DB === 'undefined') {
      suggestionsDiv.style.display = 'none';
      return;
    }
    
    const exactMatches = [];
    const prefixMatches = [];
    const otherMatches = [];
    const faQuery = `FA/${query}`;
    for (const key of Object.keys(CASES_DB)) {
      const normalizedKey = key.toUpperCase().replace(/\s+/g, '');
      if (normalizedKey === query || normalizedKey === faQuery) {
        exactMatches.push(key);
      } else if (normalizedKey.startsWith(query) || normalizedKey.startsWith(faQuery)) {
        prefixMatches.push(key);
      } else if (normalizedKey.includes(query)) {
        otherMatches.push(key);
      }
      if (exactMatches.length + prefixMatches.length >= 10) break;
    }
    const matches = [...exactMatches, ...prefixMatches, ...otherMatches].slice(0, 10);
    
    if (matches.length === 0) {
      suggestionsDiv.style.display = 'none';
      return;
    }
    
    renderSuggestions(matches);
  });

  caseNoInput.addEventListener('blur', () => {
    setTimeout(() => {
      applyCaseLookup(caseNoInput.value);
      suggestionsDiv.style.display = 'none';
    }, 200);
  });
  
  caseNoInput.addEventListener('keydown', (e) => {
    const items = suggestionsDiv.querySelectorAll('.suggestion-item');
    if (!items.length) return;
    
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % items.length;
      updateActiveItem(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + items.length) % items.length;
      updateActiveItem(items);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex > -1 && items[activeIndex]) {
        selectCase(items[activeIndex].textContent);
      } else if (items.length > 0) {
        selectCase(items[0].textContent);
      }
    } else if (e.key === 'Escape') {
      suggestionsDiv.style.display = 'none';
    }
  });
  
  function updateActiveItem(items) {
    items.forEach((item, index) => {
      if (index === activeIndex) {
        item.classList.add('active');
        item.scrollIntoView({ block: 'nearest' });
      } else {
        item.classList.remove('active');
      }
    });
  }
  
  function renderSuggestions(matches) {
    suggestionsDiv.innerHTML = '';
    matches.forEach(match => {
      const div = document.createElement('div');
      div.className = 'suggestion-item';
      div.textContent = match;
      div.addEventListener('click', () => {
        selectCase(match);
      });
      suggestionsDiv.appendChild(div);
    });
    const rect = caseNoInput.getBoundingClientRect();
    if (rect.width > 0) {
      suggestionsDiv.style.position = 'fixed';
      suggestionsDiv.style.top = rect.bottom + 'px';
      suggestionsDiv.style.left = rect.left + 'px';
      suggestionsDiv.style.width = Math.max(rect.width, 180) + 'px';
      suggestionsDiv.style.right = 'auto';
    }
    suggestionsDiv.style.display = 'block';
  }
  
  function selectCase(selectedKey) {
    let displayVal = selectedKey;
    const parts = selectedKey.split('/');
    if (parts.length > 1) {
      displayVal = parts.slice(1).join('/');
    }
    
    caseNoInput.value = displayVal;
    suggestionsDiv.style.display = 'none';
    applyCaseLookup(displayVal, selectedKey);
  }

  refreshRowWarnings(tr);
  reindexSerialNumbers();
}

// ── Heading Change Handler ────────────────────────────────────────
function handleHeadingChange(selectElem) {
  const tr = selectElem.closest('tr');
  const caseNo = tr.querySelector('.case-no-field').value;
  const judgeSelect = tr.querySelector('.judge-field');

  if (!tr.dataset.manualJudge) {
    judgeSelect.value = evaluateJudge(selectElem.value, caseNo);
  }
  syncPrintTable();
}

// ── Manual Judge Change Handler ───────────────────────────────────
function handleJudgeManualChange(selectElem) {
  const tr = selectElem.closest('tr');
  if (tr) tr.dataset.manualJudge = '1';
  syncPrintTable();
}

// ── Delete Row ────────────────────────────────────────────────────
function deleteRow(rowId) {
  const row = document.getElementById(rowId);
  if (row) {
    row.remove();
    reindexSerialNumbers();
  }
}

// ── Clear All Rows ────────────────────────────────────────────────
function clearAllRows() {
  if (confirm("क्या आप पूरी सूची साफ करना चाहते हैं?")) {
    document.getElementById('editorTableBody').innerHTML = '';
    syncPrintTable();
  }
}

// ── Sort Editor Table Descending ──────────────────────────────────
function sortEditorTableDescending() {
  const tbody = document.getElementById('editorTableBody');
  if (!tbody) return;
  const rows = Array.from(tbody.querySelectorAll('tr'));
  
  const parseCaseNo = str => {
    const firstCase = str.split(/\bwith\b/i)[0].trim();
    const parts = firstCase.split('/');
    let year = 0, num = 0;
    if (parts.length >= 2) {
      year = parseInt(parts[parts.length - 1], 10) || 0;
      num = parseInt(parts[parts.length - 2], 10) || 0;
    } else if (parts.length === 1) {
      num = parseInt(parts[0], 10) || 0;
    }
    return { year, num };
  };

  rows.sort((a, b) => {
    const aCase = a.querySelector('.case-no-field').value.trim();
    const bCase = b.querySelector('.case-no-field').value.trim();
    
    if (!aCase && bCase) return -1;
    if (aCase && !bCase) return 1;
    if (!aCase && !bCase) return 0;
    
    const aVal = parseCaseNo(aCase);
    const bVal = parseCaseNo(bCase);
    
    if (aVal.year !== bVal.year) {
      return bVal.year - aVal.year;
    }
    return bVal.num - aVal.num;
  });

  const activeEl = document.activeElement;

  rows.forEach(row => tbody.appendChild(row));
  
  rows.forEach((row, idx) => {
    const sn = row.querySelector('.serial-number');
    if(sn) sn.textContent = idx + 1;
  });
  
  if (activeEl && typeof activeEl.focus === 'function') {
    activeEl.focus();
  }

  syncPrintTable();
}

// ── Sync Editor Table to Print Table (Grouped by Judge) ──────────
function syncPrintTable() {
  const printPage = document.getElementById('printPage');
  if (!printPage) return 0;
  printPage.innerHTML = '';

  const courtHeaderVal = document.getElementById('head_court')?.value.trim() || 'IN THE HIGH COURT OF JUDICATURE AT PATNA';
  const benchHeaderVal = document.getElementById('head_bench')?.value.trim() || '';
  const dateVal = document.getElementById('head_date')?.value.trim() || '';

  // 1. Gather all non-empty case rows
  const rows = document.querySelectorAll('#editorTableBody tr');
  const groupedCases = {};
  let totalPrintableCases = 0;

  JUDGES.forEach(j => {
    groupedCases[j] = [];
  });

  rows.forEach((row) => {
    const nature = row.querySelector('.nature-label')?.textContent?.trim() || 'FA';
    const case_no = row.querySelector('.case-no-field')?.value?.trim() || '';
    const appellant = row.querySelector('.appellant-field')?.value?.trim() || '';
    const assistant = row.querySelector('.assistant-field')?.value?.trim() || '';
    const heading = row.querySelector('.heading-field')?.value?.trim() || '';
    const direction = row.querySelector('.direction-field')?.value?.trim() || '';
    const remarks = row.querySelector('.remarks-field')?.value?.trim() || '';
    const rawJudge = row.querySelector('.judge-field')?.value?.trim() || '';
    const judge = rawJudge || 'Unassigned';

    if (!case_no && !appellant && !assistant && !heading && !direction && !remarks) {
      return; // Skip completely blank placeholder rows
    }

    if (!groupedCases[judge]) {
      groupedCases[judge] = [];
    }
    groupedCases[judge].push({ nature, case_no, appellant, assistant, heading, direction, remarks });
    totalPrintableCases++;
  });

  // 2. Render separate tables for ALL judges that have cases (including custom/old/unassigned judges)
  const orderedJudges = [
    ...JUDGES,
    ...Object.keys(groupedCases).filter(j => !JUDGES.includes(j))
  ];

  let renderedSections = 0;
  orderedJudges.forEach(judgeName => {
    const cases = groupedCases[judgeName] || [];
    if (cases.length === 0) return;

    // Sort cases in descending order according to year and case number
    cases.sort((a, b) => {
      const parseCaseNo = str => {
        const firstCase = String(str || '').split(/\bwith\b/i)[0].trim();
        const parts = firstCase.split('/');
        let year = 0, num = 0;
        if (parts.length >= 2) {
          year = parseInt(parts[parts.length - 1], 10) || 0;
          num = parseInt(parts[parts.length - 2], 10) || 0;
        } else if (parts.length === 1) {
          num = parseInt(parts[0], 10) || 0;
        }
        return { year, num };
      };
      const aVal = parseCaseNo(a.case_no);
      const bVal = parseCaseNo(b.case_no);
      if (aVal.year !== bVal.year) {
        return bVal.year - aVal.year;
      }
      return bVal.num - aVal.num;
    });

    const judgeSection = document.createElement('div');
    judgeSection.className = renderedSections > 0 ? 'print-judge-section page-break' : 'print-judge-section';
    renderedSections++;

    let theadHTML = '';
    if (currentPrintMode === 'short') {
      theadHTML = `
        <tr>
          <th style="width: 8%; text-align: center;">Sl. No.</th>
          <th style="width: 22%;">Case no. and Year</th>
          <th style="width: 48%;">Name of Appellant</th>
          <th style="width: 22%;">Dealing Assistant</th>
        </tr>
      `;
    } else {
      theadHTML = `
        <tr>
          <th style="width: 5%; text-align: center;">Sl. No.</th>
          <th style="width: 7%; text-align: center;">Nature</th>
          <th style="width: 15%;">Case no. and Year</th>
          <th style="width: 31%;">Name of Appellant</th>
          <th style="width: 14%;">Heading</th>
          <th style="width: 18%;">Specific direction for listing if any</th>
          <th style="width: 10%;">Remarks</th>
        </tr>
      `;
    }

    const subTitlePrefix = (benchHeaderVal && benchHeaderVal.toUpperCase() !== 'LIST OF FA CASES FOR LISTING')
      ? `${benchHeaderVal} — BEFORE:`
      : 'LIST OF FA CASES BEFORE:';

    judgeSection.innerHTML = `
      <div class="print-header">
        <h3>${escPrintHtml(courtHeaderVal)}</h3>
        <h4>${escPrintHtml(subTitlePrefix)} ${escPrintHtml(judgeName.toUpperCase())}</h4>
        <div class="print-date-row">
          <span>Date for Listing: <strong class="p_date_span">${escPrintHtml(dateVal)}</strong></span>
        </div>
      </div>

      <table class="print-table">
        <thead>
          ${theadHTML}
        </thead>
        <tbody>
          ${cases.map((c, idx) => {
            let formattedCaseNo = escPrintHtml(c.case_no) || '&nbsp;';
            if (c.case_no && /\bwith\b/i.test(c.case_no)) {
              const nature = (c.nature || '').trim();
              formattedCaseNo = c.case_no.split(/\bwith\b/i).map((part, index) => {
                let p = part.trim();
                if (index > 0) {
                  if (nature && !p.toLowerCase().startsWith(nature.toLowerCase())) {
                    p = nature + ' ' + p;
                  }
                  return 'with ' + escPrintHtml(p);
                }
                return escPrintHtml(p);
              }).join('<br/>');
            }

            if (currentPrintMode === 'short') {
              return `
              <tr>
                <td style="text-align: center;">${idx + 1}</td>
                <td>${formattedCaseNo}</td>
                <td>${c.appellant ? escPrintHtml(c.appellant) : '&nbsp;'}</td>
                <td>${c.assistant ? escPrintHtml(c.assistant) : '&nbsp;'}</td>
              </tr>`;
            }
            return `
            <tr>
              <td style="text-align: center;">${idx + 1}</td>
              <td style="text-align: center;">${c.nature ? escPrintHtml(c.nature) : '&nbsp;'}</td>
              <td>${formattedCaseNo}</td>
              <td>${c.appellant ? escPrintHtml(c.appellant) : '&nbsp;'}</td>
              <td>${c.heading ? escPrintHtml(c.heading) : '&nbsp;'}</td>
              <td>${c.direction ? escPrintHtml(c.direction) : '&nbsp;'}</td>
              <td>${c.remarks ? escPrintHtml(c.remarks) : '&nbsp;'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;

    printPage.appendChild(judgeSection);
  });

  return totalPrintableCases;
}

// ── Judges List Settings UI Renderer ──────────────────────────────
function renderJudgesSettings() {
  const ul = document.getElementById('judgesListUI');
  if (ul) {
    ul.innerHTML = '';
    JUDGES.forEach((judge, index) => {
      const li = document.createElement('li');
      li.style.cssText = "display: flex; justify-content: space-between; align-items: center; background: #f1f5f9; padding: 6px 10px; border-radius: 4px; font-size: 0.8rem; font-weight: 500;";
      li.innerHTML = `
        <span>${index + 1}. ${escPrintHtml(judge)}</span>
        <button type="button" class="btn btn-danger-outline" style="padding: 2px 6px; font-size: 0.7rem;" onclick="deleteJudge(${index})">❌</button>
      `;
      ul.appendChild(li);
    });
  }
  const badge = document.getElementById('judgesCountBadge');
  if (badge) {
    badge.textContent = `${JUDGES.length} न्यायाधीश`;
  }
}

function addJudgePrompt() {
  const name = prompt("नए न्यायाधीश का नाम प्रविष्ट करें:");
  if (name && name.trim()) {
    const trimmed = name.trim();
    if (!JUDGES.includes(trimmed)) {
      JUDGES.push(trimmed);
      saveJudges();
    }
  }
}

function deleteJudge(index) {
  if (confirm(`क्या आप न्यायाधीश "${JUDGES[index]}" को हटाना चाहते हैं?`)) {
    JUDGES.splice(index, 1);
    saveJudges();
  }
}

// ── Live Update Judges from Patna High Court Website (https://patnahighcourt.gov.in/judgel) ──
let _tempFetchedJudges = [];

function openUpdateJudgesModal() {
  const modal = document.getElementById('updateJudgesModal');
  if (!modal) return;
  modal.style.display = 'flex';
  
  // Reset modal state
  _tempFetchedJudges = [];
  const statusBanner = document.getElementById('judgeFetchStatus');
  if (statusBanner) statusBanner.style.display = 'none';
  const previewBox = document.getElementById('judgesPreviewContainer');
  if (previewBox) previewBox.style.display = 'none';
  const applyBtn = document.getElementById('btnApplyJudges');
  if (applyBtn) applyBtn.style.display = 'none';
  const pasteArea = document.getElementById('pasteJudgeContent');
  if (pasteArea) pasteArea.value = '';
  const fallbackDetails = document.getElementById('pasteFallbackDetails');
  if (fallbackDetails) fallbackDetails.open = false;
}

function closeUpdateJudgesModal() {
  const modal = document.getElementById('updateJudgesModal');
  if (modal) modal.style.display = 'none';
}

function setJudgeFetchStatus(type, icon, text) {
  const statusBanner = document.getElementById('judgeFetchStatus');
  const statusIcon = document.getElementById('judgeFetchStatusIcon');
  const statusText = document.getElementById('judgeFetchStatusText');
  if (!statusBanner) return;
  
  statusBanner.className = `status-banner ${type}`;
  if (statusIcon) statusIcon.textContent = icon;
  if (statusText) statusText.textContent = text;
  statusBanner.style.display = 'flex';
}

function renderJudgesPreview(judgesList) {
  const previewBox = document.getElementById('judgesPreviewContainer');
  const tbody = document.getElementById('judgesPreviewTableBody');
  const countBadge = document.getElementById('previewCountBadge');
  const applyBtn = document.getElementById('btnApplyJudges');
  
  if (!previewBox || !tbody) return;
  
  _tempFetchedJudges = judgesList;
  tbody.innerHTML = '';
  
  judgesList.forEach((j, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="text-align: center; font-weight: 600; color: var(--text-muted);">${idx + 1}</td>
      <td style="font-weight: 500; color: var(--text-main);">${escPrintHtml(j)}</td>
    `;
    tbody.appendChild(tr);
  });
  
  if (countBadge) countBadge.textContent = `${judgesList.length} न्यायाधीश`;
  previewBox.style.display = 'block';
  if (applyBtn) applyBtn.style.display = 'inline-flex';
}

function parseJudgesFromHtmlOrText(content) {
  if (!content || typeof content !== 'string') return [];
  const judges = [];
  
  // 1. Try DOMParser (HTML table extraction)
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(content, 'text/html');
      let table = doc.getElementById('ctl00_MainContent_gvList');
      if (!table) {
        // Fallback: search for any table with Appointment or Sl.No.
        const tables = doc.querySelectorAll('table');
        for (const t of tables) {
          if (/appointment|retirement|sl\.?\s*no/i.test(t.textContent)) {
            table = t;
            break;
          }
        }
      }
      
      if (table) {
        const rows = table.querySelectorAll('tbody tr, tr');
        rows.forEach(r => {
          const cols = r.querySelectorAll('td');
          if (cols.length >= 2) {
            const rawName = cols[1].textContent || '';
            const cleaned = rawName.replace(/\s+/g, ' ').trim();
            if (cleaned && !/^name/i.test(cleaned) && /hon'?ble/i.test(cleaned) && !/court|elevated|former|judges$|section|rules/i.test(cleaned)) {
              judges.push(cleaned);
            }
          }
        });
      }
    } catch (err) {
      console.warn('DOM parsing error:', err);
    }
  }
  
  // 2. If table didn't yield enough results, use robust text line parser
  if (judges.length < 5) {
    const plain = content.replace(/<[^>]+>/g, ' ');
    const lines = plain.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/hon'?ble/i.test(line)) {
        if (/^hon'?ble\s+(?:the\s+acting\s+chief\s+justice|mr\.?\s+justice|smt\.?\s+justice|justice\s+smt\.?)$/i.test(line) && i + 1 < lines.length) {
          const candidate = `${line} ${lines[i + 1]}`.replace(/\s+/g, ' ').trim();
          if (!judges.includes(candidate) && !/court|elevated|former|judges$|section|rules/i.test(candidate)) {
            judges.push(candidate);
            i++;
          }
        } else if (/hon'?ble\s+(?:the\s+acting\s+chief\s+justice|mr\.?\s+justice|smt\.?\s+justice|justice\s+smt\.?)\s+[a-z]/i.test(line)) {
          let cleaned = line.split(/Know More|15-Apr|22-May/i)[0];
          cleaned = cleaned.replace(/\b\d{1,2}-[A-Za-z]{3}-\d{4}\b.*/, '').replace(/\s+/g, ' ').trim();
          if (!judges.includes(cleaned) && !/court|elevated|former|judges$|section|rules/i.test(cleaned)) {
            judges.push(cleaned);
          }
        }
      }
    }
  }
  
  // Deduplicate while preserving order
  return Array.from(new Set(judges));
}

async function fetchJudgesFromWeb() {
  const fetchBtn = document.getElementById('btnLiveFetch');
  if (fetchBtn) {
    fetchBtn.disabled = true;
    fetchBtn.textContent = "⏳ Connecting...";
  }
  
  setJudgeFetchStatus('info', '⏳', 'उच्च न्यायालय की वेबसाइट (https://patnahighcourt.gov.in/judgel) से जजों की सूची लोड की जा रही है...');
  
  const targetUrl = "https://patnahighcourt.gov.in/judgel";
  const proxyEndpoints = [
    targetUrl, // Direct
    `https://corsproxy.io/?url=${encodeURIComponent(targetUrl)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`
  ];
  
  let fetchedHtml = null;
  
  for (const url of proxyEndpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 7000);
      const res = await fetch(url, { signal: controller.signal, cache: 'no-cache' });
      clearTimeout(timeoutId);
      
      if (res.ok) {
        const text = await res.text();
        if (text && (text.includes('ctl00_MainContent_gvList') || text.includes('Sudhir Singh') || text.includes('Chief Justice'))) {
          fetchedHtml = text;
          break;
        }
      }
    } catch (e) {
      // Continue to next fallback
    }
  }
  
  if (fetchBtn) {
    fetchBtn.disabled = false;
    fetchBtn.textContent = "⚡ Fetch Live from Website";
  }
  
  if (fetchedHtml) {
    const judges = parseJudgesFromHtmlOrText(fetchedHtml);
    if (judges.length > 0) {
      setJudgeFetchStatus('success', '✅', `वेबसाइट से सफलतापूर्वक ${judges.length} वर्तमान न्यायाधीश प्राप्त हुए!`);
      renderJudgesPreview(judges);
      return;
    }
  }
  
  // Fallback notice
  setJudgeFetchStatus('warning', '⚠️', 'लाइव कनेक्शन अवरुद्ध (CORS/Network)। नीचे दिया गया "टेक्स्ट/HTML पेस्ट करें" विकल्प चुनें या मूल सूची पुनर्स्थापित करें।');
  const fallbackDetails = document.getElementById('pasteFallbackDetails');
  if (fallbackDetails) fallbackDetails.open = true;
}

function parsePastedJudgeContent() {
  const textarea = document.getElementById('pasteJudgeContent');
  if (!textarea || !textarea.value.trim()) {
    alert("कृपया पहले उच्च न्यायालय वेबसाइट (https://patnahighcourt.gov.in/judgel) से कॉपी किया गया डेटा पेस्ट करें।");
    return;
  }
  
  const judges = parseJudgesFromHtmlOrText(textarea.value);
  if (judges.length > 0) {
    setJudgeFetchStatus('success', '✅', `पेस्ट किए गए डेटा से सफलतापूर्वक ${judges.length} न्यायाधीश निकाले गए!`);
    renderJudgesPreview(judges);
  } else {
    setJudgeFetchStatus('error', '❌', 'पेस्ट किए गए टेक्स्ट में कोई वैध न्यायाधीश का नाम (Hon\'ble ...) नहीं मिला। कृपया वेबसाइट का पूरा टेबल कॉपी करें।');
  }
}

function restoreDefaultSittingJudges() {
  const judges = (typeof window !== 'undefined' && window.PATNA_HIGH_COURT_JUDGES) ? window.PATNA_HIGH_COURT_JUDGES : DEFAULT_PATNA_JUDGES;
  setJudgeFetchStatus('info', 'ℹ️', `आधिकारिक रिकॉर्ड से ${judges.length} न्यायाधीशों की मास्टर सूची तैयार की गई है।`);
  renderJudgesPreview([...judges]);
}

function applyFetchedJudges() {
  if (!_tempFetchedJudges || _tempFetchedJudges.length === 0) {
    alert("लागू करने के लिए कोई न्यायाधीश सूची उपलब्ध नहीं है।");
    return;
  }
  
  JUDGES = [..._tempFetchedJudges];
  saveJudges();
  closeUpdateJudgesModal();
  
  // Automatically open the details element so user can view the updated judges list
  const details = document.querySelector('.panel.card details');
  if (details) details.open = true;
  
  showToast(`✅ न्यायाधीश सूची अपडेट की गई (${JUDGES.length} न्यायाधीश)!`);
}

// ── Rules List Settings UI Renderer ───────────────────────────────
function renderRulesSettings() {
  const tbody = document.getElementById('rulesTableBody');
  tbody.innerHTML = '';
  
  RULES.forEach((rule, index) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <select class="cell-input rule-heading" style="padding: 4px;" onchange="updateRule(${index}, 'heading', this.value)">
          <option value="any" ${rule.heading === 'any' ? 'selected' : ''}>Any Heading</option>
          <option value="Office notes" ${rule.heading === 'Office notes' ? 'selected' : ''}>Office notes</option>
          <option value="On Petition" ${rule.heading === 'On Petition' ? 'selected' : ''}>On Petition</option>
          <option value="Hearing" ${rule.heading === 'Hearing' ? 'selected' : ''}>Hearing</option>
          <option value="To Be Mentioned" ${rule.heading === 'To Be Mentioned' ? 'selected' : ''}>To Be Mentioned</option>
        </select>
      </td>
      <td>
        <div style="display: flex; gap: 4px;">
          <select class="cell-input rule-op" style="padding: 4px; width: 80px;" onchange="updateRule(${index}, 'operator', this.value)">
            <option value="any" ${rule.operator === 'any' ? 'selected' : ''}>Any Year</option>
            <option value="<" ${rule.operator === '<' ? 'selected' : ''}>&lt;</option>
            <option value="<=" ${rule.operator === '<=' ? 'selected' : ''}>&le;</option>
            <option value=">" ${rule.operator === '>' ? 'selected' : ''}>&gt;</option>
            <option value=">=" ${rule.operator === '>=' ? 'selected' : ''}>&ge;</option>
            <option value="=" ${rule.operator === '=' ? 'selected' : ''}>=</option>
          </select>
          <input type="number" class="cell-input rule-year" style="padding: 4px; width: 70px; ${rule.operator === 'any' ? 'display:none;' : ''}" value="${escPrintHtml(rule.year)}" placeholder="Year" onchange="updateRule(${index}, 'year', this.value)" />
        </div>
      </td>
      <td>
        <select class="cell-input rule-judge" style="padding: 4px;" onchange="updateRule(${index}, 'judge', this.value)">
          ${JUDGES.map(j => `<option value="${escPrintHtml(j)}" ${j === rule.judge ? 'selected' : ''}>${escPrintHtml(j)}</option>`).join('')}
        </select>
      </td>
      <td style="text-align: center;">
        <button type="button" class="btn btn-danger-outline" style="padding: 2px 6px; font-size: 0.75rem;" onclick="deleteRule(${index})">❌</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function addRuleRow() {
  const defaultJudge = JUDGES[0] || 'Unassigned';
  RULES.push({ heading: 'any', operator: 'any', year: '', judge: defaultJudge });
  saveRules();
}

function updateRule(index, field, value) {
  RULES[index][field] = value;
  saveRules();
}

function deleteRule(index) {
  if (confirm("क्या आप इस नियम को हटाना चाहते हैं?")) {
    RULES.splice(index, 1);
    saveRules();
  }
}

// ── Judge Resolution & Helper Utilities ────────────────────────────
function getJudgeCoreName(j) {
  return (j || '')
    .toLowerCase()
    .replace(/\b(?:hon'?ble|the|acting|chief|justice|mr\.?|ms\.?|mrs\.?|smt\.?|dr\.?)\b/gi, '')
    .replace(/[^a-z]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeJudgeName(str) {
  return getJudgeCoreName(str);
}

function findJudgeInText(textSnippet) {
  if (!textSnippet || typeof textSnippet !== 'string') return null;
  const cleanSnippet = ' ' + textSnippet.toLowerCase().replace(/[^a-z]/gi, ' ').replace(/\s+/g, ' ') + ' ';
  
  // Sort judges by length of core name descending (e.g. "Alok Kumar Pandey" matches before "Alok Kumar")
  const sortedJudges = [...JUDGES].sort((a, b) => {
    return getJudgeCoreName(b).length - getJudgeCoreName(a).length;
  });

  for (const j of sortedJudges) {
    const core = getJudgeCoreName(j);
    if (!core || core.length < 3) continue;
    const pattern = new RegExp('\\b' + core.replace(/\s+/g, '\\s+') + '\\b', 'i');
    if (pattern.test(cleanSnippet)) {
      return j;
    }
  }
  return null;
}

function toTitleCase(str) {
  return (str || '')
    .toLowerCase()
    .split(/\s+/)
    .map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : '')
    .join(' ');
}

function resolveOrAddJudge(rawJudge) {
  if (!rawJudge) return '';
  const matched = findJudgeInText(rawJudge);
  if (matched) return matched;

  const norm = getJudgeCoreName(rawJudge);
  if (!norm || norm.length < 3) return '';

  let formatted = '';
  if (/chief/i.test(rawJudge)) {
    formatted = `Hon'ble Chief Justice ${toTitleCase(norm)}`;
  } else if (/smt|mrs|ms/i.test(rawJudge)) {
    formatted = `Hon'ble Justice Smt. ${toTitleCase(norm)}`;
  } else {
    formatted = `Hon'ble Mr. Justice ${toTitleCase(norm)}`;
  }

  JUDGES.push(formatted);
  saveJudges();
  return formatted;
}

// ── PDF File Upload & Parsing ──────────────────────────────────────
async function handlePdfUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (typeof pdfjsLib === 'undefined') {
    alert("PDF library is not loaded. Ensure you have an internet connection for the first load.");
    event.target.value = '';
    return;
  }

  const labelBtn = event.target.closest('label');
  const originalLabelText = labelBtn ? labelBtn.innerHTML : '';

  try {
    if (labelBtn) {
      const fileInput = labelBtn.querySelector('input');
      labelBtn.innerHTML = "⏳ Loading PDF...";
      if (fileInput) labelBtn.appendChild(fileInput);
    }

    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument(new Uint8Array(arrayBuffer));
    const pdf = await loadingTask.promise;
    
    // Parallel Page Extraction in Chunks of 10 pages
    const pageTexts = new Array(pdf.numPages);
    const BATCH_SIZE = 10;
    
    for (let i = 1; i <= pdf.numPages; i += BATCH_SIZE) {
      const endPage = Math.min(i + BATCH_SIZE - 1, pdf.numPages);
      if (labelBtn) {
        const fileInput = labelBtn.querySelector('input');
        labelBtn.innerHTML = `⏳ Parsing... (${i}-${endPage}/${pdf.numPages})`;
        if (fileInput) labelBtn.appendChild(fileInput);
      }
      
      const pagePromises = [];
      for (let pageNum = i; pageNum <= endPage; pageNum++) {
        pagePromises.push((async (pNum) => {
          const page = await pdf.getPage(pNum);
          const textContent = await page.getTextContent();
          pageTexts[pNum - 1] = textContent.items.map(item => item.str).join(' ');
        })(pageNum));
      }
      await Promise.all(pagePromises);
      await new Promise(r => setTimeout(r, 0)); // yield to UI
    }
    
    const fullText = pageTexts.join(' ');
    
    // 1. Extract Adjourn List Date (e.g. "Adjourn List Date : 10/09/2026")
    let extractedDate = '';
    const dateMatch = fullText.match(/Adjourn\s*List\s*Date\s*:\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i) ||
                      fullText.match(/Date\s*for\s*Listing\s*:\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i);
    if (dateMatch && dateMatch[1]) {
      extractedDate = dateMatch[1].replace(/\//g, '-');
      document.getElementById('head_date').value = extractedDate;
      syncHeaders();
    }

    // 2. Filter out Carry Forward section
    const cfIndex = fullText.search(/CARRY\s*FORWA?R[ED]*\s*CASES\s*LIST/i);
    const nonCfText = (cfIndex !== -1) ? fullText.slice(0, cfIndex) : fullText;

    // Track global or section judge
    let currentSectionJudge = '';
    const globalHeaderMatch = nonCfText.match(/BEFORE\s*:\s*(.+?)(?=\s+(?:Date|Sl\.?\s*No|Case|Nature|\d{1,2}[/-]\d{1,2}[/-]\d{4}|$))/i);
    if (globalHeaderMatch) {
      currentSectionJudge = findJudgeInText(globalHeaderMatch[1]) || resolveOrAddJudge(globalHeaderMatch[1].trim());
    }

    // Fast O(1) lookup map for CASES_DB
    const casesMapBySuffix = {};
    if (typeof CASES_DB !== 'undefined') {
      for (const key of Object.keys(CASES_DB)) {
        const parts = key.split('/');
        if (parts.length >= 2) {
          const suffix = parts.slice(1).join('/');
          casesMapBySuffix[suffix] = CASES_DB[key].appellant || '';
        }
      }
    }

    // 3. Parse structured cases (Sl no. + Case Type + Case No. / Year)
    const caseRegex = /(?:^|\s)(\d{1,4})\s+(?:([A-Za-z]+)\s+)?(\d{1,5}\s*\/\s*\d{4})\b/g;
    const caseMatches = [];
    let cm;
    while ((cm = caseRegex.exec(nonCfText)) !== null) {
      caseMatches.push({
        index: cm.index,
        slNo: cm[1],
        nature: cm[2] || 'FA',
        caseNo: cm[3].replace(/\s+/g, '')
      });
    }

    const parsedCases = [];
    const seenCaseNos = new Set();

    if (caseMatches.length > 0) {
      for (let i = 0; i < caseMatches.length; i++) {
        const item = caseMatches[i];
        const dedupKey = `${String(item.nature || 'FA').toUpperCase()}|${item.caseNo}`;
        if (seenCaseNos.has(dedupKey)) continue;
        seenCaseNos.add(dedupKey);

        const start = item.index;
        const end = (i + 1 < caseMatches.length) ? caseMatches[i + 1].index : nonCfText.length;
        const chunk = nonCfText.slice(start, end);

        // Discard any chunk marked CARRY FORWARD
        if (/CARRY\s*FORWARD|CARRY\s*FORWA?RED/i.test(chunk)) {
          continue;
        }

        // Check if this chunk contains a new section header BEFORE: ...
        const sectionMatch = chunk.match(/BEFORE\s*:\s*(.+?)(?=\s+(?:Date|Sl\.?\s*No|Case|Nature|\d{1,2}[/-]\d{1,2}[/-]\d{4}|$))/i);
        if (sectionMatch) {
          const sj = findJudgeInText(sectionMatch[1]) || resolveOrAddJudge(sectionMatch[1].trim());
          if (sj) currentSectionJudge = sj;
        }

        // Judge Extraction:
        // 1. Check PRESIDED BY in this chunk
        let allocatedJudge = '';
        const pbIndex = chunk.search(/PRESIDED\s*BY/i);
        if (pbIndex !== -1) {
          const pbSnippet = chunk.slice(pbIndex, pbIndex + 140);
          allocatedJudge = findJudgeInText(pbSnippet);
          if (!allocatedJudge) {
            const pMatch = pbSnippet.match(/PRESIDED\s*BY\s*[\d-]*\s*(.+?)(?=\s+(?:Under|Posted|Direct|Court|Present|Status|Order|\d{2}\/\d{2}\/\d{4}|,|$))/i);
            if (pMatch && pMatch[1]) {
              allocatedJudge = resolveOrAddJudge(pMatch[1].trim());
            }
          }
        }

        // 2. If no per-case judge found, fall back to current section / global judge
        if (!allocatedJudge && currentSectionJudge) {
          allocatedJudge = currentSectionJudge;
        }

        // 3. Fallback: check if any judge name appears anywhere in this chunk
        if (!allocatedJudge) {
          allocatedJudge = findJudgeInText(chunk) || '';
        }

        const resolvedPdfCase = !casesMapBySuffix[item.caseNo] ? lookupCaseInDB(item.caseNo, item.nature || 'FA') : null;
        const appellantName = casesMapBySuffix[item.caseNo] || (resolvedPdfCase && resolvedPdfCase.data && resolvedPdfCase.data.appellant) || '';
        const assistantName = lookupAssistantInDB(item.caseNo);

        // Heading, Direction, Remarks are left blank per user requirement
        parsedCases.push({
          nature: item.nature || 'FA',
          case_no: item.caseNo,
          appellant: appellantName,
          assistant: assistantName,
          heading: '',
          direction: '',
          remarks: '',
          judge: allocatedJudge
        });
      }
    } else {
      // Fallback for unstructured PDF: extract all case numbers from non-CF text
      const fallbackRegex = /(?:^|[^\d/])(\d{1,5}\s*\/\s*\d{4})(?=[^\d/]|$)/g;
      const fallbackMatches = Array.from(nonCfText.matchAll(fallbackRegex)).map(m => m[1].replace(/\s+/g, ''));
      const uniqueFallback = [...new Set(fallbackMatches)];

      // Check for global judge
      let globalJudge = currentSectionJudge;
      if (!globalJudge) {
        const globalJudgeMatch = nonCfText.match(/BEFORE\s*:\s*(.+?)(?=\s+(?:Date|Sl\.?\s*No|Case|Nature|\d{1,2}[/-]\d{1,2}[/-]\d{4}|$))/i);
        if (globalJudgeMatch) {
          globalJudge = findJudgeInText(globalJudgeMatch[1]) || resolveOrAddJudge(globalJudgeMatch[1].trim());
        }
      }

      for (const caseNoVal of uniqueFallback) {
        const resolvedFallbackCase = !casesMapBySuffix[caseNoVal] ? lookupCaseInDB(caseNoVal, 'FA') : null;
        const appellantName = casesMapBySuffix[caseNoVal] || (resolvedFallbackCase && resolvedFallbackCase.data && resolvedFallbackCase.data.appellant) || '';
        const assistantName = lookupAssistantInDB(caseNoVal);

        parsedCases.push({
          nature: 'FA',
          case_no: caseNoVal,
          appellant: appellantName,
          assistant: assistantName,
          heading: '',
          direction: '',
          remarks: '',
          judge: globalJudge || ''
        });
      }
    }

    if (parsedCases.length > 0) {
      // Remove any existing empty rows
      const existingRows = document.querySelectorAll('#editorTableBody tr');
      existingRows.forEach(r => {
        const val = r.querySelector('.case-no-field')?.value.trim();
        if (!val) r.remove();
      });

      for (const cData of parsedCases) {
        addNewRow(cData);
      }

      reindexSerialNumbers();
      syncPrintTable();

      let msg = `PDF से सफलतापूर्वक ${parsedCases.length} केस निकाले गए।`;
      if (extractedDate) {
        msg += `\nदिनांक: ${extractedDate}`;
      }
      alert(msg);
    } else {
      alert("इस PDF से कोई वैध केस नहीं मिला। (No valid cases found in PDF)");
    }
  } catch (error) {
    console.error('Error parsing PDF:', error);
    alert("PDF पार्स करने में त्रुटि हुई। (Error parsing PDF)");
  } finally {
    if (labelBtn && originalLabelText) labelBtn.innerHTML = originalLabelText;
    event.target.value = '';
  }
}

// ── Local Ethernet Storage Integrations ──────────────────────────
async function saveToCloud(silent = false) {
  const dateVal = document.getElementById('head_date').value.trim();
  if (!dateVal) {
    if (!silent) alert("कृपया दिनांक दर्ज करें। (Please enter a date.)");
    return;
  }
  
  const rows = document.querySelectorAll('#editorTableBody tr');
  if (rows.length === 0) {
    if (!silent) alert("सहेजने के लिए कोई केस नहीं है। (No cases to save.)");
    return;
  }
  
  const cases = [];
  rows.forEach(row => {
    const caseInput = row.querySelector('.case-no-field');
    if (!caseInput) return;
    cases.push({
      nature: row.querySelector('.nature-label')?.textContent?.trim() || '',
      case_no: caseInput.value.trim(),
      appellant: row.querySelector('.appellant-field')?.value?.trim() || '',
      assistant: row.querySelector('.assistant-field')?.value?.trim() || '',
      heading: row.querySelector('.heading-field')?.value?.trim() || '',
      direction: row.querySelector('.direction-field')?.value?.trim() || '',
      remarks: row.querySelector('.remarks-field')?.value?.trim() || '',
      judge: row.querySelector('.judge-field')?.value || ''
    });
  });
  
  const headerDetails = {
    head_court: document.getElementById('head_court').value.trim(),
    head_bench: document.getElementById('head_bench').value.trim(),
    date: dateVal
  };
  
  try {
    if (window.PortalDB) {
      await window.PortalDB.insertCauseList(headerDetails, cases);
      if (!silent) alert("सफलतापूर्वक क्लाउड में सहेजा गया! (Successfully saved to cloud!)");
    } else {
      throw new Error('PortalDB not available');
    }
  } catch (error) {
    console.error("Error saving to cloud:", error);
    if (!silent) alert("क्लाउड में सहेजने में त्रुटि। (Error saving to cloud.)");
  }
}

async function viewCloudLists() {
  // Open modal to view and manage saved cause lists
  let allCauseLists = [];
  try {
    if (window.PortalDB) {
      const rawLists = await window.PortalDB.getCauseLists();
      // Filter out scraped lists: manual listing forms always have head_court
      allCauseLists = rawLists.filter(l => l.header && l.header.head_court !== undefined);
    } else {
      throw new Error('PortalDB not available');
    }
  } catch (error) {
    console.error('Error fetching cause lists:', error);
    alert('प्राप्त करने में त्रुटि हुई। (Error loading lists.)');
    return;
  }

  if (allCauseLists.length === 0) {
    alert('कोई सहेजी गई सूची नहीं मिली। (No saved lists found.)');
    return;
  }

  // Build modal overlay
  let existing = document.getElementById('_causeListModal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = '_causeListModal';
  overlay.className = 'no-print';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;';

  function renderCauseListTable() {
    const rows = allCauseLists.map(item => {
      const dateStr = item.header?.date || item.date || (item.created_at ? item.created_at.split('T')[0] : '—');
      const count = Array.isArray(item.cases) ? item.cases.length : 0;
      const saved = item.created_at ? new Date(item.created_at).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—';
      const safeId = escPrintHtml(String(item.id));
      return `<tr style="border-bottom:1px solid rgba(51,65,85,0.5);">
        <td style="padding:10px 14px;font-weight:700;color:#60a5fa;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${escPrintHtml(dateStr)}</td>
        <td style="padding:10px 14px;color:#f8fafc;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${count} cases</td>
        <td style="padding:10px 14px;color:#94a3b8;white-space:nowrap;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${escPrintHtml(saved)}</td>
        <td style="padding:6px 10px;text-align:center;">
          <button onclick="window._deleteCauseList('${safeId}')" style="background:#7f1d1d;color:#fca5a5;border:1px solid #ef4444;border-radius:5px;padding:3px 10px;cursor:pointer;font-size:0.8rem;transition:background 0.2s;" onmouseover="this.style.background='#991b1b'" onmouseout="this.style.background='#7f1d1d'">🗑 Delete</button>
        </td>
      </tr>`;
    }).join('');

    return `
    <div style="background:#1e293b;border-radius:12px;width:700px;max-width:95vw;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,0.6);overflow:hidden;">
      <div style="padding:18px 24px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(255,255,255,0.08);">
        <div>
          <div style="font-size:1.1rem;font-weight:700;color:#f8fafc">📂 Saved Cause Lists</div>
          <div style="font-size:0.8rem;color:#94a3b8;margin-top:2px;">${allCauseLists.length} list${allCauseLists.length === 1 ? '' : 's'} found — click a row to load it</div>
        </div>
        <button id="_closeCauseModal" style="background:rgba(255,255,255,0.08);border:none;color:#f8fafc;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:0.85rem;">✕ Close</button>
      </div>
      <div style="overflow-y:auto;flex:1;">
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:rgba(255,255,255,0.04);">
              <th style="padding:10px 14px;text-align:left;color:#94a3b8;font-size:0.78rem;text-transform:uppercase;">Date</th>
              <th style="padding:10px 14px;text-align:left;color:#94a3b8;font-size:0.78rem;text-transform:uppercase;">Cases</th>
              <th style="padding:10px 14px;text-align:left;color:#94a3b8;font-size:0.78rem;text-transform:uppercase;">Saved On</th>
              <th style="padding:10px 14px;text-align:center;color:#94a3b8;font-size:0.78rem;text-transform:uppercase;">Action</th>
            </tr>
          </thead>
          <tbody id="_causeListTbody">${rows}</tbody>
        </table>
      </div>
    </div>`;
  }

  overlay.innerHTML = renderCauseListTable();
  document.body.appendChild(overlay);

  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.getElementById('_closeCauseModal').addEventListener('click', () => overlay.remove());

  window._loadCauseListById = function(id) {
    const listData = allCauseLists.find(l => String(l.id) === String(id));
    if (!listData) return;
    if (listData.header) {
      document.getElementById('head_court').value = listData.header.head_court || '';
      document.getElementById('head_bench').value = listData.header.head_bench || '';
    }
    if (listData.header?.date || listData.date) {
      document.getElementById('head_date').value = listData.header?.date || listData.date;
    }
    syncHeaders();
    document.getElementById('editorTableBody').innerHTML = '';
    if (listData.cases && Array.isArray(listData.cases)) {
      listData.cases.forEach(caseData => {
        addNewRow(caseData);
        const rows = document.querySelectorAll('#editorTableBody tr');
        const lastRow = rows[rows.length - 1];
        if (lastRow) {
          const judgeSelect = lastRow.querySelector('.judge-field');
          if (judgeSelect && caseData.judge) {
            let targetJudge = caseData.judge;
            if (!Array.from(judgeSelect.options).some(o => o.value === targetJudge)) {
              const fuzzy = typeof findJudgeInText === 'function' ? findJudgeInText(targetJudge) : null;
              if (fuzzy && Array.from(judgeSelect.options).some(o => o.value === fuzzy)) {
                targetJudge = fuzzy;
              } else {
                const extraOpt = document.createElement('option');
                extraOpt.value = targetJudge;
                extraOpt.textContent = targetJudge;
                judgeSelect.appendChild(extraOpt);
              }
            }
            judgeSelect.value = targetJudge;
            lastRow.dataset.manualJudge = '1';
          }
        }
      });
    }
    syncPrintTable();
    overlay.remove();
    showToast('✅ Cause list loaded!');
  };

  window._deleteCauseList = async function(id) {
    if (!confirm('क्या आप इस सूची को हटाना चाहते हैं? (Delete this cause list? Cannot be undone.)')) return;
    try {
      if (window.PortalDB && typeof window.PortalDB.deleteCauseList === 'function') {
        await window.PortalDB.deleteCauseList(id);
        allCauseLists = allCauseLists.filter(l => String(l.id) !== String(id));
        const tbody = document.getElementById('_causeListTbody');
        if (tbody) tbody.innerHTML = allCauseLists.map(item => {
          const dateStr = item.header?.date || item.date || '—';
          const count = Array.isArray(item.cases) ? item.cases.length : 0;
          const saved = item.created_at ? new Date(item.created_at).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—';
          const safeId = escPrintHtml(String(item.id));
          return `<tr style="border-bottom:1px solid rgba(51,65,85,0.5);">
            <td style="padding:10px 14px;font-weight:700;color:#60a5fa;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${escPrintHtml(dateStr)}</td>
            <td style="padding:10px 14px;color:#f8fafc;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${count} cases</td>
            <td style="padding:10px 14px;color:#94a3b8;white-space:nowrap;cursor:pointer;" onclick="window._loadCauseListById('${safeId}')">${escPrintHtml(saved)}</td>
            <td style="padding:6px 10px;text-align:center;">
              <button onclick="window._deleteCauseList('${safeId}')" style="background:#7f1d1d;color:#fca5a5;border:1px solid #ef4444;border-radius:5px;padding:3px 10px;cursor:pointer;font-size:0.8rem;" onmouseover="this.style.background='#991b1b'" onmouseout="this.style.background='#7f1d1d'">🗑 Delete</button>
            </td>
          </tr>`;
        }).join('');
        if (allCauseLists.length === 0) overlay.remove();
        showToast('🗑 Cause list deleted.');
      } else {
        alert('Delete function not available.');
      }
    } catch (e) {
      console.error('Delete failed:', e);
      alert('हटाने में त्रुटि। (Error deleting list.)');
    }
  };
}

// ── Search History ──────────────────────────────────────────────
function openSearchModal() {
  document.getElementById('searchHistoryModal').style.display = 'flex';
}

function closeSearchModal() {
  document.getElementById('searchHistoryModal').style.display = 'none';
  document.getElementById('searchHistoryResults').style.display = 'none';
  document.getElementById('searchHistoryInput').value = '';
}

async function searchCaseHistory() {
  const searchInput = document.getElementById('searchHistoryInput').value.trim();
  if (!searchInput) {
    alert("कृपया केस नंबर दर्ज करें। (Please enter a Case Number)");
    return;
  }

  const normalizedSearch = searchInput.toLowerCase().replace(/\s+/g, '');
  const resultsContainer = document.getElementById('searchHistoryResults');
  const loading = document.getElementById('searchHistoryLoading');
  const btn = document.getElementById('searchHistoryBtn');

  resultsContainer.style.display = 'none';
  loading.style.display = 'block';
  btn.disabled = true;

  try {
    let data = [];
    if (window.PortalDB) {
      data = await window.PortalDB.getCauseLists();
    } else {
      throw new Error('PortalDB not available');
    }

    const latestMatches = new Map();

    if (data.length > 0) {
      data.forEach(list => {
        if (list.cases && Array.isArray(list.cases)) {
          list.cases.forEach(c => {
            const caseNo = (c.case_no || '').toLowerCase().replace(/\s+/g, '');
            if (caseNo.includes(normalizedSearch)) {
              if (!latestMatches.has(caseNo)) {
                latestMatches.set(caseNo, {
                  date: list.created_at ? list.created_at.split('T')[0] : (list.date || '-'),
                  heading: c.heading || '-',
                  judge: c.judge || '-',
                  exactCaseNo: c.case_no
                });
              }
            }
          });
        }
      });
    }

    const matches = Array.from(latestMatches.values());

    if (matches.length === 0) {
      resultsContainer.innerHTML = `<div style="text-align: center; color: #d93025; font-weight: bold; padding: 15px;">कोई रिकॉर्ड नहीं मिला। (No records found for '${escPrintHtml(searchInput)}')</div>`;
    } else {
      let html = `<table style="width: 100%; border-collapse: collapse; text-align: left; font-size: 14px;">
                    <thead>
                      <tr style="background: #f1f3f4; border-bottom: 2px solid #ddd;">
                        <th style="padding: 10px;">Latest Date</th>
                        <th style="padding: 10px;">Case No.</th>
                        <th style="padding: 10px;">Heading</th>
                        <th style="padding: 10px;">Judge</th>
                      </tr>
                    </thead>
                    <tbody>`;
      matches.forEach(m => {
        const statusUrl = typeof getCaseStatusUrl === 'function' ? getCaseStatusUrl('FA', m.exactCaseNo) : 'https://patnahighcourt.gov.in/';
        const safeHref = /^https?:\/\//i.test(statusUrl) ? escPrintHtml(statusUrl) : 'https://patnahighcourt.gov.in/';
        html += `<tr style="border-bottom: 1px solid #eee;">
                   <td style="padding: 10px; font-weight: bold; color: #1a73e8; white-space: nowrap;">${escPrintHtml(m.date)}</td>
                   <td style="padding: 10px;">
                     <a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#1a73e8; font-weight:700; text-decoration:none;" title="Open official Patna High Court Case Status in new tab">
                       ${escPrintHtml(m.exactCaseNo)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7em; margin-left:3px;"></i>
                     </a>
                   </td>
                   <td style="padding: 10px;">${escPrintHtml(m.heading)}</td>
                   <td style="padding: 10px;">${escPrintHtml(m.judge)}</td>
                 </tr>`;
      });
      html += `</tbody></table>`;
      resultsContainer.innerHTML = html;
    }

    resultsContainer.style.display = 'block';
  } catch (error) {
    console.error("Error searching history:", error);
    alert("इतिहास खोजने में त्रुटि। (Error searching history.)");
  } finally {
    loading.style.display = 'none';
    btn.disabled = false;
  }
}

// ── Apply Custom Assistant Allocations ────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  try {
    const stored = localStorage.getItem('patna_custom_assistants_v1');
    if (stored) {
      const customAssistants = JSON.parse(stored);
      if (typeof ASSISTANTS_DB !== 'undefined') {
        for (const [caseNo, name] of Object.entries(customAssistants)) {
          if (name === null || name === '') {
            delete ASSISTANTS_DB[caseNo];
          } else {
            ASSISTANTS_DB[caseNo] = name;
          }
        }
      }
    }
  } catch (e) {
    console.error("Error loading custom assistants", e);
  }
});
