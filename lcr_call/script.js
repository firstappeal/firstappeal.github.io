/* ============================================================
   LCR CALL FORM – JAVASCRIPT LOGIC
   ============================================================ */

// ── Field mapping: editor-id → print-element-id ──────────────
const FIELD_MAP = {
  case_type         : 'p_case_type',
  case_no           : 'p_case_no',
  case_year         : 'p_case_year',
  appeal_from       : 'p_appeal_from',
  appeal_from_no    : 'p_appeal_from_no',
  appeal_from_year  : 'p_appeal_from_year',
  court_of_the      : 'p_court_of_the',
  arising_out_of    : 'p_arising_out_of',
  appellant         : 'p_appellant',
  respondent        : 'p_respondent',
  recipient_title   : 'p_recipient_title',
  recipient_address : 'p_recipient_address',
  custom_date       : 'p_custom_date',
  letter_no         : 'p_letter_no',
  file_no           : 'p_file_no',
  section_deptt     : 'p_section_deptt',
};

// Appeal abbreviation expansions
const APPEAL_TYPES = {
  'FA': 'First Appeal',
  'MA': 'Miscellaneous Appeal',
  'CA': 'Civil Appeal',
  'SA': 'Second Appeal'
};

// ── Format Date: e.g. 08th July , 2026 ───────────────────────
function getFormattedCurrentDate() {
  const now = new Date();
  const day = now.getDate();
  const year = now.getFullYear();
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const monthName = months[now.getMonth()];
  
  // Calculate ordinal suffix
  let suffix = "th";
  if (day === 1 || day === 21 || day === 31) {
    suffix = "st";
  } else if (day === 2 || day === 22) {
    suffix = "nd";
  } else if (day === 3 || day === 23) {
    suffix = "rd";
  }
  
  const paddedDay = String(day).padStart(2, '0') + suffix;
  return `${paddedDay} ${monthName} , ${year}`;
}

function syncFields() {
  for (const [editorId, printId] of Object.entries(FIELD_MAP)) {
    const input = document.getElementById(editorId);
    const output = document.getElementById(printId);
    if (input && output) {
      // Use &nbsp; (non-breaking space) when input is empty to preserve dotted line height
      output.textContent = input.value.trim() || '\u00A0'; 
    }
  }

  const bodyParagraph = document.getElementById('p_body_paragraph');
  if (bodyParagraph) {
    bodyParagraph.textContent = `The above mentioned appeal having been preferred to this court, I am directed to ask you to be so good as to transmit to this office the record connected there with within 7 days from the receipt by you of this letter.`;
  }
}

// ── Initialize Application ───────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  
  // 1. Auto-populate current date
  const dateInput = document.getElementById('custom_date');
  if (dateInput && !dateInput.value) {
    dateInput.value = getFormattedCurrentDate();
  }

  // 2. Set default values for recipient to assist user
  const recTitle = document.getElementById('recipient_title');
  const recAddr = document.getElementById('recipient_address');
  if (recTitle && !recTitle.value) {
    recTitle.value = "District and Sessions Judge";
  }
  if (recAddr && !recAddr.value) {
    recAddr.value = "Patna";
  }

  // 3. Add change and input listeners to editor fields
  for (const editorId of Object.keys(FIELD_MAP)) {
    const input = document.getElementById(editorId);
    if (input) {
      input.addEventListener('input', syncFields);
      input.addEventListener('change', syncFields);
    }
  }

  // 3b. Auto-populate Recipient from Court of the
  const courtOfTheInput = document.getElementById('court_of_the');
  if (recAddr) {
    recAddr.addEventListener('input', () => { recAddr.dataset.userEdited = '1'; });
  }
  if (courtOfTheInput && recTitle && recAddr) {
    courtOfTheInput.addEventListener('input', () => {
      const val = courtOfTheInput.value;
      if (val) {
        recTitle.value = val.trim();
        if (!recAddr.dataset.userEdited && recAddr.value.trim().toLowerCase() === 'patna') {
          recAddr.value = '';
        }
        syncFields();
      }
    });
  }


  // 5. Autocomplete & Auto-populate Logic
  const sankhyaInput = document.getElementById('sankhya');
  const suggestionsDiv = document.getElementById('sankhyaSuggestions');

  if (sankhyaInput && suggestionsDiv && typeof CASES_DB !== 'undefined') {
    let activeIndex = -1;

    sankhyaInput.addEventListener('input', () => {
      const query = sankhyaInput.value.trim().toUpperCase().replace(/\s+/g, '');
      activeIndex = -1;

      if (!query) {
        suggestionsDiv.style.display = 'none';
        return;
      }

      // Filter matches from cases database
      const matches = Object.keys(CASES_DB).filter(caseKey => {
        const normalizedKey = caseKey.toUpperCase().replace(/\s+/g, '');
        return normalizedKey.includes(query);
      }).slice(0, 10);

      // Render Suggestions List
      suggestionsDiv.innerHTML = '';
      if (matches.length > 0) {
        matches.forEach((match, index) => {
          const item = document.createElement('div');
          item.className = 'suggestion-item';
          item.textContent = match;
          item.addEventListener('click', () => selectCase(match));
          suggestionsDiv.appendChild(item);
        });
        suggestionsDiv.style.display = 'block';
      } else {
        suggestionsDiv.style.display = 'none';
      }
    });

    // Keyboard navigation inside suggestions list
    sankhyaInput.addEventListener('keydown', (e) => {
      const items = suggestionsDiv.querySelectorAll('.suggestion-item');
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (items.length > 0) {
          activeIndex = (activeIndex + 1) % items.length;
          updateActiveSuggestion(items);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length > 0) {
          activeIndex = (activeIndex - 1 + items.length) % items.length;
          updateActiveSuggestion(items);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (activeIndex >= 0 && activeIndex < items.length) {
          items[activeIndex].click();
        } else if (items.length > 0) {
          items[0].click();
        }
      } else if (e.key === 'Escape') {
        suggestionsDiv.style.display = 'none';
      }
    });

    // Check match on input blur
    sankhyaInput.addEventListener('blur', () => {
      setTimeout(() => {
        const val = sankhyaInput.value.trim();
        const exactMatch = Object.keys(CASES_DB).find(caseKey => 
          caseKey.toUpperCase().replace(/\s+/g, '') === val.toUpperCase().replace(/\s+/g, '')
        );
        if (exactMatch) {
          selectCase(exactMatch);
        }
      }, 200);
    });

    function updateActiveSuggestion(items) {
      items.forEach((item, index) => {
        if (index === activeIndex) {
          item.classList.add('active');
          item.scrollIntoView({ block: 'nearest' });
        } else {
          item.classList.remove('active');
        }
      });
    }

    // Populate fields when case is selected
    async function selectCase(caseKey) {
      sankhyaInput.value = caseKey;
      suggestionsDiv.style.display = 'none';

      const caseData = CASES_DB[caseKey];
      const parts = caseKey.split('/');
      const typeCode = parts[0] || '';
      const caseNumber = parts[1] || '';
      const caseYear = parts[2] || '';
      const fullTypeName = APPEAL_TYPES[typeCode.toUpperCase()] || typeCode;

      // Always Update Core Inputs (Even if not in local CASES_DB)
      const typeField = document.getElementById('case_type');
      const noField = document.getElementById('case_no');
      const yearField = document.getElementById('case_year');
      const appellantField = document.getElementById('appellant');
      const respondentField = document.getElementById('respondent');

      if (typeField) typeField.value = fullTypeName;
      if (noField) noField.value = caseNumber;
      if (yearField) yearField.value = caseYear;

      if (caseData) {
        if (appellantField) appellantField.value = caseData.appellant || '';
        if (respondentField) respondentField.value = caseData.respondent || '';
      }

      await fetchMasterDetails(true);
      syncFields();
    }

    // Dismiss suggestions on outside click
    document.addEventListener('click', (e) => {
      if (!sankhyaInput.contains(e.target) && !suggestionsDiv.contains(e.target)) {
        suggestionsDiv.style.display = 'none';
      }
    });
  }

  // 5b. Manual Trigger for Auto-Populate from Master Records
  async function fetchMasterDetails(forceOverwrite = false) {
    const typeField = document.getElementById('case_type');
    const noField = document.getElementById('case_no');
    const yearField = document.getElementById('case_year');

    const cTypeRaw = typeField ? typeField.value.trim() : '';
    const cNo = noField ? noField.value.trim() : '';
    const cYear = yearField ? yearField.value.trim() : '';

    if (!cTypeRaw || !cNo || !cYear) return;

    // Resolve Abbreviations (e.g. 'FA' -> 'First Appeal' and 'First Appeal' -> 'FA')
    let fullType = cTypeRaw;
    let typeAbbr = cTypeRaw.toUpperCase();

    if (APPEAL_TYPES[cTypeRaw.toUpperCase()]) {
      fullType = APPEAL_TYPES[cTypeRaw.toUpperCase()];
    } else {
      const foundKey = Object.keys(APPEAL_TYPES).find(key => APPEAL_TYPES[key].toLowerCase() === cTypeRaw.toLowerCase());
      if (foundKey) {
        typeAbbr = foundKey;
        fullType = APPEAL_TYPES[foundKey];
      }
    }

    // 1. Fetch Appellant/Respondent from local CASES_DB
    if (typeof CASES_DB !== 'undefined') {
      const localCaseKey = `${typeAbbr}/${cNo}/${cYear}`.toUpperCase();
      const localData = CASES_DB[localCaseKey];
      
      const appellantField = document.getElementById('appellant');
      const respondentField = document.getElementById('respondent');

      if (localData) {
        if (appellantField && (forceOverwrite || !appellantField.value)) appellantField.value = localData.appellant || '';
        if (respondentField && (forceOverwrite || !respondentField.value)) respondentField.value = localData.respondent || '';
      }
    }

    // 2. Fetch Lower Court details from Supabase
    try {
      if (window.PortalDB && typeof window.PortalDB.getSingleCaseRecord === 'function') {
        const match = await window.PortalDB.getSingleCaseRecord(fullType, cNo, cYear);

        if (match) {
          const lcCourtField = document.getElementById('court_of_the');
          const appealFromField = document.getElementById('appeal_from');
          const appealFromNoField = document.getElementById('appeal_from_no');
          const appealFromYearField = document.getElementById('appeal_from_year');
          const arisingOutOfField = document.getElementById('arising_out_of');
          const recipientTitleField = document.getElementById('recipient_title');

          if (match.lc_court && lcCourtField && (forceOverwrite || !lcCourtField.value)) {
            lcCourtField.value = match.lc_court;
            if (recipientTitleField && (!recipientTitleField.value || recipientTitleField.value === "District and Sessions Judge")) {
              recipientTitleField.value = match.lc_court.trim();
            }
            const recipientAddressField = document.getElementById('recipient_address');
            if (recipientAddressField && (!recipientAddressField.value || recipientAddressField.value.trim().toLowerCase() === "patna")) {
              recipientAddressField.value = '';
            }
          }

          if (match.lc_case_type && appealFromField && (forceOverwrite || !appealFromField.value)) {
            let cleanedType = match.lc_case_type.trim();
            if (cleanedType.toLowerCase().endsWith('of the')) {
              cleanedType = cleanedType.substring(0, cleanedType.length - 6).trim();
            }
            appealFromField.value = cleanedType;
          }
          if (match.lc_case_no && appealFromNoField && (forceOverwrite || !appealFromNoField.value)) appealFromNoField.value = match.lc_case_no;
          if (match.lc_case_year && appealFromYearField && (forceOverwrite || !appealFromYearField.value)) appealFromYearField.value = match.lc_case_year;
          
          if (arisingOutOfField && (forceOverwrite || !arisingOutOfField.value)) {
            let arisingText = '';
            if (match.lc_case_type && match.lc_case_no && match.lc_case_year) {
              arisingText = `${match.lc_case_type} No. ${match.lc_case_no}/${match.lc_case_year}`;
            }
            if (arisingText) {
              arisingOutOfField.value = arisingText;
            }
          }

        }
      }
    } catch (err) {
      console.warn('Could not auto-sync details from master DB:', err);
    }
    syncFields();
  }

  // Attach blur listeners to trigger fetch when entered manually
  const cNoInput = document.getElementById('case_no');
  const cYearInput = document.getElementById('case_year');
  if (cNoInput) cNoInput.addEventListener('blur', () => fetchMasterDetails(false));
  if (cYearInput) cYearInput.addEventListener('blur', () => fetchMasterDetails(false));

  // 6. Custom Confirmation Modal Listeners
  const modal = document.getElementById('confirmModal');
  const cancelBtn = document.getElementById('confirmCancel');
  const okBtn = document.getElementById('confirmOk');

  if (modal && cancelBtn && okBtn) {
    const hideModal = () => {
      modal.classList.remove('active');
      setTimeout(() => { modal.style.display = 'none'; }, 200);
    };

    cancelBtn.addEventListener('click', hideModal);

    okBtn.addEventListener('click', () => {
      // Clear all fields
      for (const editorId of Object.keys(FIELD_MAP)) {
        const input = document.getElementById(editorId);
        if (input) {
          input.value = '';
        }
      }
      
      const searchBox = document.getElementById('sankhya');
      if (searchBox) searchBox.value = '';

      // Re-populate default date and recipients
      const dateInput = document.getElementById('custom_date');
      if (dateInput) {
        dateInput.value = getFormattedCurrentDate();
      }
      
      const recTitle = document.getElementById('recipient_title');
      const recAddr = document.getElementById('recipient_address');
      if (recTitle) recTitle.value = "District and Sessions Judge";
      if (recAddr) recAddr.value = "Patna";

      syncFields();
      hideModal();
    });

    modal.addEventListener('click', (e) => {
      if (e.target === modal) hideModal();
    });
  }
});

// ── Actions ──────────────────────────────────────────────────
function printForm() {
  syncFields();
  window.print();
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

function clearForm() {
  const modal = document.getElementById('confirmModal');
  if (modal) {
    modal.style.display = 'flex';
    // Small delay to trigger CSS transition
    setTimeout(() => { modal.classList.add('active'); }, 10);
  }
}

// ── Local Ethernet Storage Integrations ──────────────────────────
async function saveToCloud(silent = false) {
  const caseNo = document.getElementById('case_no').value.trim();
  const caseYear = document.getElementById('case_year').value.trim();
  
  if (!caseNo || !caseYear) {
    if (!silent) alert("Please enter a Case Number and Year before saving.");
    return;
  }

  const lcrData = {};
  for (const editorId of Object.keys(FIELD_MAP)) {
    const input = document.getElementById(editorId);
    if (input) {
      lcrData[editorId] = input.value.trim();
    }
  }

  const lcrStatusElem = document.getElementById('lcr_status');
  const letterTypeElem = document.getElementById('letter_type');
  if (lcrStatusElem) lcrData['lcr_status'] = lcrStatusElem.value;
  if (letterTypeElem) lcrData['letter_type'] = letterTypeElem.value;

  const doSaveLcr = async () => {
    try {
      if (window.PortalDB) {
        await window.PortalDB.insertLcrCall(lcrData);
        if (!silent) alert('LCR Call successfully saved!');
      } else {
        throw new Error('PortalDB not available');
      }
    } catch (error) {
      console.error('Error saving LCR Call:', error);
      if (!silent) alert('Error saving LCR Call.');
    }
  };

  if (!silent && typeof window.promptSaveCaseRecord === 'function') {
    const extractedData = {
      case_type: document.getElementById('case_type')?.value || 'First Appeal',
      case_no: caseNo,
      case_year: caseYear,
      appellant: document.getElementById('appellant')?.value || '',
      respondent: document.getElementById('respondent')?.value || '',
      lc_court: (document.getElementById('court_of_the')?.value || document.getElementById('recipient_title')?.value || ''),
      lc_case_type: document.getElementById('appeal_from')?.value || document.getElementById('arising_out_of')?.value || '',
      lc_case_no: document.getElementById('appeal_from_no')?.value || '',
      lc_case_year: document.getElementById('appeal_from_year')?.value || ''
    };

    if (confirm("Do you want to check and update this case in the Master Case Records? \n\nClick 'OK' to update the Master Record.\nClick 'Cancel' to ONLY save the LCR Call.")) {
      window.promptSaveCaseRecord(extractedData, doSaveLcr, doSaveLcr);
    } else {
      doSaveLcr();
    }
  } else {
    doSaveLcr();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const saveBtn = document.getElementById('saveToCloudBtn');
  const viewBtn = document.getElementById('viewCloudLcrBtn');

  if (saveBtn) {
    saveBtn.addEventListener('click', () => saveToCloud(false));
  }

  // ── Load Saved LCRs Modal ─────────────────────────────────────
  let allLcrRecords = []; // cached fetch

  function fmtDate(str) {
    if (!str) return '—';
    try { return new Date(str).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }); }
    catch { return str; }
  }

  function escLcr(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderLcrModal(query = '') {
    const tbody = document.getElementById('lcrModalBody');
    if (!tbody) return;
    const q = query.toLowerCase().trim();
    const filtered = allLcrRecords.filter(r => {
      const haystack = `${r.case_no || ''} ${r.case_year || ''} ${r.appellant || ''} ${r.respondent || ''} ${r.court_of_the || ''}`.toLowerCase();
      return !q || haystack.includes(q);
    });

    const countEl = document.getElementById('lcrModalCount');
    if (countEl) countEl.textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'} found`;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="padding:24px;text-align:center;color:var(--text-muted);">No records found.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(r => {
      const cCode = (r.case_type || '').toLowerCase().includes('misc') ? 'MA' : ((r.case_type || '').toLowerCase().includes('second') ? 'SA' : 'FA');
      const caseLabel = `${cCode} No. ${r.case_no || '—'} / ${r.case_year || '—'}`;
      const saved = fmtDate(r.saved_at);
      const rid = escLcr(String(r.id));
      return `<tr data-id="${rid}" style="border-bottom:1px solid rgba(51,65,85,0.5);transition:background 0.15s;">
        <td style="padding:10px 14px;font-weight:700;color:#60a5fa;cursor:pointer;" onclick="loadLcrRecord('${rid}')">${escLcr(caseLabel)}</td>
        <td style="padding:10px 14px;color:var(--text-light);cursor:pointer;" onclick="loadLcrRecord('${rid}')">${escLcr(r.appellant || '—')}</td>
        <td style="padding:10px 14px;color:var(--text-muted);cursor:pointer;" onclick="loadLcrRecord('${rid}')">${escLcr(r.respondent || '—')}</td>
        <td style="padding:10px 14px;color:var(--text-muted);white-space:nowrap;cursor:pointer;" onclick="loadLcrRecord('${rid}')">${escLcr(saved)}</td>
        <td style="padding:6px 10px;text-align:center;white-space:nowrap;">
          <button onclick="openReminderFromSavedLcr('${rid}')" title="Open Reminder Letter pre-filled" style="background:#b45309;color:#fef3c7;border:1px solid #f59e0b;border-radius:5px;padding:3px 9px;cursor:pointer;font-size:0.78rem;margin-right:4px;">📨 Reminder</button>
          <button onclick="deleteLcrRecord('${rid}')" title="Delete record" style="background:#7f1d1d;color:#fca5a5;border:1px solid #ef4444;border-radius:5px;padding:3px 9px;cursor:pointer;font-size:0.78rem;transition:background 0.2s;">🗑</button>
        </td>
      </tr>`;
    }).join('');
  }

  window.openReminderFromSavedLcr = function(id) {
    const r = allLcrRecords.find(item => String(item.id) === String(id));
    if (!r) return;
    let prevDt = r.custom_date || '';
    if (!prevDt && r.saved_at) {
      const d = new Date(r.saved_at);
      if (!isNaN(d.getTime())) {
        prevDt = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
      }
    }
    const params = new URLSearchParams({
      case_type: r.case_type || 'First Appeal',
      case_no: r.case_no || '',
      case_year: r.case_year || '',
      appellant: r.appellant || '',
      respondent: r.respondent || '',
      appeal_from: r.recipient_title || r.court_of_the || '',
      court_of_the: r.court_of_the || '',
      arising_out_of: r.arising_out_of || '',
      recipient_address: r.recipient_address || '',
      prev_date: prevDt
    });
    window.location.href = `reminder.html?${params.toString()}`;
  };

  window.loadLcrRecord = function(id) {
    const record = allLcrRecords.find(r => String(r.id) === String(id));
    if (!record) return;
    for (const editorId of Object.keys(FIELD_MAP)) {
      const input = document.getElementById(editorId);
      if (input && record[editorId] !== undefined) input.value = record[editorId];
    }
    syncFields();
    // Close modal
    const modal = document.getElementById('loadLcrModal');
    if (modal) { modal.classList.remove('active'); setTimeout(() => { modal.style.display = 'none'; }, 200); }
  };

  const lcrModalEl      = document.getElementById('loadLcrModal');
  const lcrModalSearch  = document.getElementById('lcrModalSearch');
  const closeLcrModal   = document.getElementById('closeLcrModal');
  const closeLcrModalBtn= document.getElementById('closeLcrModalBtn');

  async function openLcrModal() {
    if (!lcrModalEl) return;
    lcrModalEl.style.display = 'flex';
    setTimeout(() => lcrModalEl.classList.add('active'), 10);

    try {
      allLcrRecords = window.PortalDB ? await window.PortalDB.getLcrCalls() : [];
      if (lcrModalSearch) lcrModalSearch.value = '';
      renderLcrModal('');
    } catch(e) {
      console.error('Failed to fetch LCR calls:', e);
      allLcrRecords = [];
      const tbody = document.getElementById('lcrModalBody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="padding:24px;text-align:center;color:#f87171;">Failed to load saved LCR calls: ${escLcr(e.message || 'Network error')}</td></tr>`;
    }
  }

  function closeLcrModalFn() {
    if (!lcrModalEl) return;
    lcrModalEl.classList.remove('active');
    setTimeout(() => { lcrModalEl.style.display = 'none'; }, 200);
  }

  if (viewBtn)          viewBtn.addEventListener('click', openLcrModal);
  if (closeLcrModal)    closeLcrModal.addEventListener('click', closeLcrModalFn);
  if (closeLcrModalBtn) closeLcrModalBtn.addEventListener('click', closeLcrModalFn);
  if (lcrModalEl)       lcrModalEl.addEventListener('click', e => { if (e.target === lcrModalEl) closeLcrModalFn(); });
  if (lcrModalSearch)   lcrModalSearch.addEventListener('input', () => renderLcrModal(lcrModalSearch.value));

  // Delete a saved LCR Call record
  window.deleteLcrRecord = async function(id) {
    if (!confirm('Delete this saved LCR Call record? This cannot be undone.')) return;
    try {
      if (window.PortalDB && typeof window.PortalDB.deleteLcrCall === 'function') {
        await window.PortalDB.deleteLcrCall(id);
        allLcrRecords = allLcrRecords.filter(r => String(r.id) !== String(id));
        renderLcrModal(lcrModalSearch ? lcrModalSearch.value : '');
        showToast('🗑 LCR Call record deleted.');
      } else {
        alert('Delete function not available.');
      }
    } catch (e) {
      console.error('Delete failed:', e);
      alert('Error deleting record.');
    }
  };


  const letterTypeSelect = document.getElementById('letter_type');
  const prevDateInput = document.getElementById('prev_call_date');

  if (letterTypeSelect) {
    letterTypeSelect.addEventListener('change', syncFields);
  }
  if (prevDateInput) {
    prevDateInput.addEventListener('input', syncFields);
  }

  const urlParams = new URLSearchParams(window.location.search);
  const qCaseNo = urlParams.get('case_no');
  const qMode = urlParams.get('mode');
  const qPrevDate = urlParams.get('prev_date');

  if (qMode === 'reminder' && letterTypeSelect) {
    letterTypeSelect.value = 'reminder';
  }

  if (qPrevDate && prevDateInput) {
    let dtStr = qPrevDate;
    if (qPrevDate.includes('T') || qPrevDate.includes('-')) {
      const dt = new Date(qPrevDate);
      if (!isNaN(dt.getTime())) dtStr = dt.toLocaleDateString('en-GB');
    }
    prevDateInput.value = dtStr;
  }

  if (qCaseNo) {
    const caseInput = document.getElementById('case_no');
    if (caseInput) {
      caseInput.value = qCaseNo;
    }
  }
  syncFields();

  // ── Unified Dispatch & Return Tracker Modal ───────────────────
  const dispatchBtn = document.getElementById('openDispatchTrackerBtn');
  const dispatchModal = document.getElementById('dispatchTrackerModal');
  const closeDispatchModal = document.getElementById('closeDispatchModal');
  const closeDispatchModalBtn = document.getElementById('closeDispatchModalBtn');
  const dispatchSearch = document.getElementById('dispatchSearch');
  let dispatchNotices = [];
  let dispatchTab = 'lcr_pending';

  function parseFlexibleDate(str) {
    if (!str) return null;
    const s = String(str).trim();
    const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (dmy) return new Date(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10));
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function renderDispatchTracker() {
    const tbody = document.getElementById('dispatchTrackerBody');
    if (!tbody) return;
    const q = (dispatchSearch?.value || '').toLowerCase().trim();
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    const pendingLcrs = allLcrRecords.filter(r => r.lcr_status !== 'received');
    const pendingNotices = dispatchNotices.filter(n => n.return_status !== 'returned');
    const doneItems = [
      ...allLcrRecords.filter(r => r.lcr_status === 'received').map(r => ({ kind: 'LCR', item: r })),
      ...dispatchNotices.filter(n => n.return_status === 'returned').map(n => ({ kind: 'Notice', item: n }))
    ];

    const cL = document.getElementById('dtCountLcr');
    const cN = document.getElementById('dtCountNotice');
    const cD = document.getElementById('dtCountDone');
    if (cL) cL.textContent = pendingLcrs.length;
    if (cN) cN.textContent = pendingNotices.length;
    if (cD) cD.textContent = doneItems.length;

    let rowsHtml = '';
    if (dispatchTab === 'lcr_pending') {
      const list = pendingLcrs.filter(r => {
        const hay = `${r.case_no || ''} ${r.case_year || ''} ${r.appellant || ''} ${r.court_of_the || ''} ${r.recipient_title || ''}`.toLowerCase();
        return !q || hay.includes(q);
      });
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="5" style="padding:24px;text-align:center;color:var(--text-muted);">No pending LCR calls found.</td></tr>';
      } else {
        rowsHtml = list.map(r => {
          const sentDt = r.saved_at ? new Date(r.saved_at) : null;
          const daysAgo = (sentDt && !isNaN(sentDt.getTime())) ? Math.max(0, Math.floor((now - sentDt) / 86400000)) : 0;
          const badge = daysAgo > 30
            ? `<span style="background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid #ef4444;padding:3px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;">Overdue ${daysAgo}d</span>`
            : `<span style="background:rgba(245,158,11,0.2);color:#fcd34d;border:1px solid #f59e0b;padding:3px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;">Awaiting (${daysAgo}d)</span>`;
          const rid = escLcr(String(r.id));
          const typeLbl = /^first/i.test(r.case_type || '') || !r.case_type ? 'FA' : r.case_type;
          return `<tr style="border-bottom:1px solid rgba(51,65,85,0.5);">
            <td style="padding:10px 14px;"><strong style="color:#60a5fa;">LCR • ${escLcr(typeLbl)} ${escLcr(r.case_no)}/${escLcr(r.case_year)}</strong><br><small style="color:var(--text-muted);">${escLcr(r.appellant || '—')}</small></td>
            <td style="padding:10px 14px;color:var(--text-light);">${escLcr(r.court_of_the || r.recipient_title || '—')}</td>
            <td style="padding:10px 14px;color:var(--text-muted);">${escLcr(r.custom_date || fmtDate(r.saved_at))}</td>
            <td style="padding:10px 14px;">${badge}</td>
            <td style="padding:8px 12px;text-align:center;white-space:nowrap;">
              <button type="button" onclick="markLcrReceived('${rid}')" style="background:#059669;color:#fff;border:none;border-radius:5px;padding:4px 9px;cursor:pointer;font-size:0.76rem;font-weight:600;margin-right:4px;">✓ Mark Received</button>
              <button type="button" onclick="openReminderFromSavedLcr('${rid}')" style="background:#b45309;color:#fef3c7;border:1px solid #f59e0b;border-radius:5px;padding:4px 9px;cursor:pointer;font-size:0.76rem;">📨 Reminder</button>
            </td>
          </tr>`;
        }).join('');
        tbody.innerHTML = rowsHtml;
      }
    } else if (dispatchTab === 'notice_pending') {
      const list = pendingNotices.filter(n => {
        const hay = `${n.caseNo || n.appeal_no || ''} ${n.appellant || ''} ${n.lower_court || ''} ${n.return_detail || ''}`.toLowerCase();
        return !q || hay.includes(q);
      });
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="5" style="padding:24px;text-align:center;color:var(--text-muted);">No pending Notice returns found.</td></tr>';
      } else {
        rowsHtml = list.map(n => {
          const dueDt = parseFlexibleDate(n.return_detail);
          const diffDays = dueDt ? Math.floor((now - dueDt) / 86400000) : null;
          const badge = (diffDays !== null && diffDays > 0)
            ? `<span style="background:rgba(239,68,68,0.2);color:#fca5a5;border:1px solid #ef4444;padding:3px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;">Overdue ${diffDays}d</span>`
            : `<span style="background:rgba(59,130,246,0.2);color:#93c5fd;border:1px solid #3b82f6;padding:3px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;">Due ${escLcr(n.return_detail || 'Pending')}</span>`;
          const nid = escLcr(String(n.id));
          return `<tr style="border-bottom:1px solid rgba(51,65,85,0.5);">
            <td style="padding:10px 14px;"><strong style="color:#34d399;">Notice • ${escLcr(n.caseNo || n.appeal_no || '—')}</strong><br><small style="color:var(--text-muted);">${escLcr(n.appellant || '—')}</small></td>
            <td style="padding:10px 14px;color:var(--text-light);">${escLcr(n.lower_court || '—')}</td>
            <td style="padding:10px 14px;color:var(--text-muted);">Sent: ${escLcr(n.notice_date || fmtDate(n.saved_at))}<br><small>Return by: ${escLcr(n.return_detail || '—')}</small></td>
            <td style="padding:10px 14px;">${badge}</td>
            <td style="padding:8px 12px;text-align:center;white-space:nowrap;">
              <button type="button" onclick="markNoticeReturned('${nid}')" style="background:#059669;color:#fff;border:none;border-radius:5px;padding:4px 10px;cursor:pointer;font-size:0.76rem;font-weight:600;">✓ Mark Returned</button>
            </td>
          </tr>`;
        }).join('');
        tbody.innerHTML = rowsHtml;
      }
    } else {
      const list = doneItems.filter(d => {
        const x = d.item;
        const hay = `${x.caseNo || x.case_no || ''} ${x.case_year || ''} ${x.appellant || ''} ${x.court_of_the || x.lower_court || ''}`.toLowerCase();
        return !q || hay.includes(q);
      });
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="5" style="padding:24px;text-align:center;color:var(--text-muted);">No completed returns yet.</td></tr>';
      } else {
        tbody.innerHTML = list.map(d => {
          const x = d.item;
          const tLbl = /^first/i.test(x.case_type || '') || !x.case_type ? 'FA' : x.case_type;
          const label = d.kind === 'LCR' ? `LCR • ${tLbl} ${x.case_no}/${x.case_year}` : `Notice • ${x.caseNo || x.appeal_no || '—'}`;
          const recDate = d.kind === 'LCR' ? (x.received_date || 'Received') : (x.returned_date || 'Returned');
          return `<tr style="border-bottom:1px solid rgba(51,65,85,0.5);">
            <td style="padding:10px 14px;"><strong style="color:#cbd5e1;">${escLcr(label)}</strong><br><small style="color:var(--text-muted);">${escLcr(x.appellant || '—')}</small></td>
            <td style="padding:10px 14px;color:var(--text-light);">${escLcr(x.court_of_the || x.lower_court || '—')}</td>
            <td style="padding:10px 14px;color:var(--text-muted);">${escLcr(fmtDate(x.saved_at))}</td>
            <td style="padding:10px 14px;"><span style="background:rgba(16,185,129,0.18);color:#6ee7b7;border:1px solid #10b981;padding:3px 8px;border-radius:999px;font-size:0.74rem;font-weight:700;">✓ ${escLcr(recDate)}</span></td>
            <td style="padding:8px 12px;text-align:center;color:var(--text-muted);font-size:0.76rem;">Completed</td>
          </tr>`;
        }).join('');
      }
    }

    const sumEl = document.getElementById('dispatchSummaryText');
    if (sumEl) {
      sumEl.textContent = `${pendingLcrs.length} pending LCR(s) • ${pendingNotices.length} pending Notice return(s)`;
    }
  }

  window.markLcrReceived = async function(id) {
    try {
      if (window.PortalDB && typeof window.PortalDB.updateLcrStatus === 'function') {
        const today = new Date().toISOString().split('T')[0];
        await window.PortalDB.updateLcrStatus(id, 'received', today);
        const target = allLcrRecords.find(r => String(r.id) === String(id));
        if (target) {
          target.lcr_status = 'received';
          target.received_date = today;
        }
        renderDispatchTracker();
        showToast('✓ LCR marked as Received.');
      }
    } catch (e) {
      alert('Failed updating LCR status: ' + (e.message || 'Network error'));
    }
  };

  window.markNoticeReturned = async function(id) {
    try {
      if (window.PortalDB && typeof window.PortalDB.updateNoticeReturnStatus === 'function') {
        const today = new Date().toISOString().split('T')[0];
        await window.PortalDB.updateNoticeReturnStatus(id, 'returned', today);
        const target = dispatchNotices.find(n => String(n.id) === String(id));
        if (target) {
          target.return_status = 'returned';
          target.returned_date = today;
        }
        renderDispatchTracker();
        showToast('✓ Notice marked as Returned.');
      }
    } catch (e) {
      alert('Failed updating Notice status: ' + (e.message || 'Network error'));
    }
  };

  async function openDispatchModal() {
    if (!dispatchModal) return;
    dispatchModal.style.display = 'flex';
    setTimeout(() => dispatchModal.classList.add('active'), 10);
    try {
      const [lcrs, notices] = await Promise.all([
        window.PortalDB.getLcrCalls().catch(() => []),
        window.PortalDB.getNoticeForms().catch(() => [])
      ]);
      allLcrRecords = lcrs;
      dispatchNotices = notices;
    } catch (e) {}
    renderDispatchTracker();
  }

  function closeDispatchModalFn() {
    if (!dispatchModal) return;
    dispatchModal.classList.remove('active');
    setTimeout(() => { dispatchModal.style.display = 'none'; }, 200);
  }

  if (dispatchBtn) dispatchBtn.addEventListener('click', openDispatchModal);
  if (closeDispatchModal) closeDispatchModal.addEventListener('click', closeDispatchModalFn);
  if (closeDispatchModalBtn) closeDispatchModalBtn.addEventListener('click', closeDispatchModalFn);
  if (dispatchModal) dispatchModal.addEventListener('click', e => { if (e.target === dispatchModal) closeDispatchModalFn(); });
  if (dispatchSearch) dispatchSearch.addEventListener('input', renderDispatchTracker);
  document.querySelectorAll('#dispatchTabs .dispatch-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#dispatchTabs .dispatch-tab').forEach(b => {
        b.classList.remove('btn-primary', 'active');
        b.classList.add('btn-secondary');
      });
      btn.classList.remove('btn-secondary');
      btn.classList.add('btn-primary', 'active');
      dispatchTab = btn.dataset.tab;
      renderDispatchTracker();
    });
  });

  if (urlParams.get('tracker') === '1') {
    openDispatchModal();
  }

  // ── Issue Reminder Button ─────────────────────────────────────
  const reminderBtn = document.getElementById('issueReminderBtn');
  if (reminderBtn) {
    reminderBtn.addEventListener('click', openReminderFromMaster);
  }
});

/* ──────────────────────────────────────────────────────────────
   openReminderFromMaster()
   Fetches Lower Court details from the master case_records table
   and the original LCR call date from lcr_calls, then opens
   reminder.html with all fields pre-populated via URL params.
   ────────────────────────────────────────────────────────────── */
async function openReminderFromMaster() {
  const btn = document.getElementById('issueReminderBtn');

  // Read case identity from the form
  const caseType = (document.getElementById('case_type')?.value || 'First Appeal').trim();
  const caseNo   = (document.getElementById('case_no')?.value   || '').trim();
  const caseYear = (document.getElementById('case_year')?.value || '').trim();

  if (!caseNo || !caseYear) {
    alert('Please load a case first using the Case Search box before issuing a Reminder.');
    return;
  }

  // Show loading state
  const origLabel = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '⏳ Fetching Records…';

  try {
    // ── 1. Fetch master case record (lower court details) ────────
    let masterRecord = null;
    if (window.PortalDB && typeof window.PortalDB.getSingleCaseRecord === 'function') {
      masterRecord = await window.PortalDB.getSingleCaseRecord(caseType, caseNo, caseYear);
    }

    // ── 2. Fetch the original LCR call date ──────────────────────
    let originalLcrDate = '';
    if (window.PortalDB && typeof window.PortalDB.getLcrCalls === 'function') {
      try {
        const allLcr = await window.PortalDB.getLcrCalls();
        // Match by case_no and case_year, get the oldest (first issued)
        const matches = allLcr
          .filter(l =>
            String(l.case_no || '').trim()   === caseNo &&
            String(l.case_year || '').trim() === caseYear
          )
          .sort((a, b) => new Date(a.saved_at) - new Date(b.saved_at));

        if (matches.length > 0) {
          const oldest = matches[0];
          // Prefer custom_date (formatted) over raw saved_at
          if (oldest.custom_date) {
            originalLcrDate = oldest.custom_date;
          } else if (oldest.saved_at) {
            // Format raw ISO date to DD-MM-YYYY
            const d = new Date(oldest.saved_at);
            if (!isNaN(d.getTime())) {
              const day   = String(d.getDate()).padStart(2, '0');
              const month = String(d.getMonth() + 1).padStart(2, '0');
              originalLcrDate = `${day}-${month}-${d.getFullYear()}`;
            }
          }
        }
      } catch (lcrErr) {
        console.warn('Could not fetch LCR call history:', lcrErr);
      }
    }

    // ── 3. Resolve lower court fields ────────────────────────────
    // Priority: master record from Supabase → form fields already typed in
    const lcCourt     = masterRecord?.lc_court      || document.getElementById('court_of_the')?.value  || '';
    const lcCaseType  = masterRecord?.lc_case_type  || document.getElementById('appeal_from')?.value    || '';
    const lcCaseNo    = masterRecord?.lc_case_no    || document.getElementById('appeal_from_no')?.value || '';
    const lcCaseYear  = masterRecord?.lc_case_year  || document.getElementById('appeal_from_year')?.value || '';
    const appellant   = masterRecord?.appellant     || document.getElementById('appellant')?.value       || '';
    const respondent  = masterRecord?.respondent    || document.getElementById('respondent')?.value      || '';

    // Build "Arising Out Of" string for the reminder body
    let arisingOutOf = document.getElementById('arising_out_of')?.value || '';
    if (!arisingOutOf && lcCaseType && lcCaseNo && lcCaseYear) {
      arisingOutOf = `${lcCaseType} No. ${lcCaseNo} of ${lcCaseYear}`;
    }

    // Derive recipient title/address from lc_court
    let recipientTitle   = document.getElementById('recipient_title')?.value   || '';
    let recipientAddress = document.getElementById('recipient_address')?.value || '';
    if (lcCourt && (!recipientTitle || recipientTitle === 'District and Sessions Judge')) {
      const parts = lcCourt.split(',');
      recipientTitle   = parts[0].trim();
      recipientAddress = parts.slice(1).join(',').trim() || recipientAddress;
    }

    // ── 4. Build reminder.html URL with all params ───────────────
    const params = new URLSearchParams({
      case_type:        caseType,
      case_no:          caseNo,
      case_year:        caseYear,
      appellant:        appellant,
      respondent:       respondent,
      appeal_from:      recipientTitle,         // maps to rem_to_title
      court_of_the:     lcCourt,                // maps to rem_court_of_the
      arising_out_of:   arisingOutOf,           // maps to rem_arising_out_of
      recipient_address: recipientAddress,      // maps to rem_to_address
      prev_date:        originalLcrDate,        // original requisition date
    });

    const reminderUrl = `../lcr_call/reminder.html?${params.toString()}`;
    window.location.href = reminderUrl;

  } catch (err) {
    console.error('Error opening reminder:', err);
    alert('Could not open Reminder Letter. Please check your connection and try again.');
    btn.disabled = false;
    btn.innerHTML = origLabel;
  }
}
