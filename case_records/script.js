/* ============================================================
   PATNA HIGH COURT - CASE RECORDS SYSTEM LOGIC
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
  let caseRecords = [];

  // DOM Elements
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const filterCaseType = document.getElementById('filterCaseType');
  const filterYear = document.getElementById('filterYear');
  const filterStage = document.getElementById('filterStage');

  function showToast(msg, type = 'info') {
    let toast = document.getElementById('_crToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = '_crToast';
      Object.assign(toast.style, {
        position: 'fixed', bottom: '24px', right: '24px', zIndex: '99999',
        padding: '10px 16px', borderRadius: '8px', fontSize: '0.88rem',
        fontWeight: '600', boxShadow: '0 6px 20px rgba(0,0,0,0.4)', transition: 'opacity 0.3s'
      });
      document.body.appendChild(toast);
    }
    toast.style.background = type === 'error' ? '#991b1b' : '#166534';
    toast.style.color = '#fff';
    toast.textContent = msg;
    toast.style.opacity = '1';
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toast.style.opacity = '0'; }, 3500);
  }

  function unwrapCaseRow(r) {
    const dj = (r && typeof r.data_json === 'object' && r.data_json) ? r.data_json : {};
    return { ...dj, ...r };
  }

  function safeStatusUrl(url) {
    const u = String(url || '').trim();
    return /^https?:\/\//i.test(u) ? u : 'https://patnahighcourt.gov.in/';
  }
  
  const recordCountBadge = document.getElementById('recordCountBadge');
  const tableBody = document.getElementById('caseRecordsTableBody');
  const noRecordsState = document.getElementById('noRecordsState');

  // KPI Elements
  const kpiTotalRecords = document.getElementById('kpiTotalRecords');
  const kpiFirstAppeals = document.getElementById('kpiFirstAppeals');
  const kpiJudgments = document.getElementById('kpiJudgments');
  const kpiBundles = document.getElementById('kpiBundles');

  // Modal Elements
  const recordModal = document.getElementById('recordModal');
  const modalTitle = document.getElementById('modalTitle');
  const recordForm = document.getElementById('recordForm');
  const addRecordBtn = document.getElementById('addRecordBtn');
  const closeModalBtn = document.getElementById('closeModalBtn');
  const cancelModalBtn = document.getElementById('cancelModalBtn');

  // Details Modal Elements
  const detailsModal = document.getElementById('detailsModal');
  const detailsModalContent = document.getElementById('detailsModalContent');
  const closeDetailsBtn = document.getElementById('closeDetailsBtn');
  const dismissDetailsBtn = document.getElementById('dismissDetailsBtn');
  const printDetailsBtn = document.getElementById('printDetailsBtn');
  const printSummaryBtn = document.getElementById('printSummaryBtn');
  const exportCsvBtn = document.getElementById('exportCsvBtn');

  function getLocalYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function cacheCaseRecordsLocally(list) {
    try {
      localStorage.setItem('phc_case_records', JSON.stringify(list));
    } catch (e) {
      try {
        localStorage.setItem('phc_case_records', JSON.stringify(list.slice(0, 1500)));
      } catch (e2) {}
    }
  }

  function readLocalCaseRecords() {
    try {
      const cached = localStorage.getItem('phc_case_records');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {
      console.warn('Corrupted local case records cache ignored:', e);
    }
    return [];
  }

  // 1. Fetch & Initialize Records
  async function loadCaseRecords() {
    let loadedRemote = false;
    try {
      if (window.PortalDB) {
        const raw = await window.PortalDB.getCaseRecords();
        caseRecords = Array.isArray(raw) ? raw.map(unwrapCaseRow) : [];
        cacheCaseRecordsLocally(caseRecords);
        loadedRemote = true;
      }
    } catch (err) {
      console.warn('Supabase unavailable, reading local cache:', err);
    }
    if (!loadedRemote) {
      caseRecords = readLocalCaseRecords();
    }

    if (!caseRecords) {
      caseRecords = [];
    }

    // Update last-synced timestamp
    const syncEl = document.getElementById('lastSyncedTime');
    if (syncEl) syncEl.textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

    populateYearFilter();
    renderRecords();

    // ── Deep-link: read ?search= param from URL (from global search on dashboard) ──
    const urlParams = new URLSearchParams(window.location.search);
    const deepSearch = urlParams.get('search');
    if (deepSearch) {
      // Parse key like "FA/152/2025" → extract case_no and year for the search box
      // e.g. "152 2025" so the search string hits "fa first appeal 152 2025 ..."
      const parts = deepSearch.split('/');
      if (parts.length >= 2) {
        // parts[0] = "FA", parts[1] = case_no, parts[2] = year (optional)
        const caseNo = parts[1] || '';
        const caseYear = parts[2] || '';
        const readable = caseYear ? `${caseNo} ${caseYear}` : caseNo;
        searchInput.value = readable;

        // Also pre-set the case type filter if it's "FA"
        if (parts[0].toUpperCase() === 'FA') {
          filterCaseType.value = 'First Appeal';
        }
      } else {
        searchInput.value = deepSearch;
      }
      clearSearchBtn.style.display = 'block';
      renderRecords();
      // Smoothly scroll to the table
      setTimeout(() => document.getElementById('caseRecordsTable')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    }
  }

  function populateYearFilter() {
    const years = new Set(caseRecords.map(r => r.case_year).filter(Boolean));
    const sortedYears = Array.from(years).sort((a, b) => b - a);
    
    filterYear.innerHTML = '<option value="">All Years</option>';
    sortedYears.forEach(yr => {
      const opt = document.createElement('option');
      opt.value = yr;
      opt.textContent = yr;
      filterYear.appendChild(opt);
    });
  }

  // Pagination State & DOM Elements
  let currentPage = 1;
  let pageSize = 50;

  const pageSizeSelect = document.getElementById('pageSizeSelect');
  const pageInfoText = document.getElementById('pageInfoText');
  const prevPageBtn = document.getElementById('prevPageBtn');
  const nextPageBtn = document.getElementById('nextPageBtn');

  if (pageSizeSelect) {
    pageSizeSelect.addEventListener('change', () => {
      pageSize = pageSizeSelect.value === 'all' ? Infinity : parseInt(pageSizeSelect.value, 10);
      currentPage = 1;
      renderRecords();
    });
  }

  if (prevPageBtn) {
    prevPageBtn.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage--;
        renderRecords();
      }
    });
  }

  if (nextPageBtn) {
    nextPageBtn.addEventListener('click', () => {
      currentPage++;
      renderRecords();
    });
  }

  // 2. Filter & Render Table + KPIs
  function getFilteredRecords() {
    const query = searchInput.value.toLowerCase().trim();
    const typeVal = filterCaseType.value;
    const yearVal = filterYear.value;
    const stageVal = filterStage ? filterStage.value : '';

    return caseRecords.filter(r => {
      const matchType = !typeVal || r.case_type === typeVal;
      const matchYear = !yearVal || String(r.case_year) === String(yearVal);
      let matchStage = true;
      if (stageVal === 'DEFECTS_PENDING') {
        matchStage = Boolean(r.defects_pending && r.defects_pending !== 'None');
      } else if (stageVal === 'LCR_PENDING') {
        matchStage = (r.lcr_status === 'Not Called' || r.lcr_status === 'Called' || r.lcr_status === 'Part-LCR');
      } else if (stageVal) {
        matchStage = (r.case_stage === stageVal);
      }

      // Include 'fa' as alias for 'First Appeal' and 'first appeal' to support both spellings
      const caseTypeAlias = (r.case_type || '').toLowerCase().includes('first appeal') ? 'fa first appeal' : (r.case_type || '').toLowerCase();
      const searchStr = `${caseTypeAlias} ${r.case_no} ${r.case_year} ${r.appellant} ${r.respondent} ${r.lc_court} ${r.lc_case_type} ${r.record_room_bundle_no} ${r.case_stage || ''} ${r.lcr_status || ''} ${r.defects_pending || ''} ${r.pending_ias || ''}`.toLowerCase();
      const matchQuery = !query || searchStr.includes(query);

      return matchType && matchYear && matchStage && matchQuery;
    });
  }

  function renderRecords() {
    const filtered = getFilteredRecords();

    // Update KPIs
    kpiTotalRecords.textContent = caseRecords.length;
    kpiFirstAppeals.textContent = caseRecords.filter(r => r.case_type === 'First Appeal').length;
    kpiJudgments.textContent = caseRecords.filter(r => r.date_of_judgment).length;
    const uniqueBundles = new Set(caseRecords.map(r => r.record_room_bundle_no).filter(Boolean)).size;
    const bundledCasesCount = caseRecords.filter(r => r.record_room_bundle_no && r.record_room_bundle_no.trim() !== '').length;
    kpiBundles.textContent = uniqueBundles;
    
    const kpiBundlesLabel = document.getElementById('kpiBundlesLabel');
    if (kpiBundlesLabel) {
      kpiBundlesLabel.textContent = `Bundles (${bundledCasesCount} cases)`;
    }

    recordCountBadge.textContent = `${filtered.length} Record${filtered.length === 1 ? '' : 's'}`;

    if (filtered.length === 0) {
      tableBody.innerHTML = '';
      noRecordsState.style.display = 'block';
      if (pageInfoText) pageInfoText.textContent = 'Page 0 of 0 (0 items)';
      if (prevPageBtn) prevPageBtn.disabled = true;
      if (nextPageBtn) nextPageBtn.disabled = true;
      return;
    }

    noRecordsState.style.display = 'none';

    // Calculate Pagination Slices
    const totalRecords = filtered.length;
    const totalPages = pageSize === Infinity ? 1 : (Math.ceil(totalRecords / pageSize) || 1);
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    if (pageInfoText) {
      pageInfoText.textContent = `Page ${currentPage} of ${totalPages} (${totalRecords} items)`;
    }
    if (prevPageBtn) prevPageBtn.disabled = currentPage <= 1;
    if (nextPageBtn) nextPageBtn.disabled = currentPage >= totalPages;

    const displayRecords = pageSize === Infinity 
      ? filtered 
      : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    tableBody.innerHTML = displayRecords.map(r => {
      const statusUrl = safeStatusUrl(typeof getCaseStatusUrl === 'function'
        ? getCaseStatusUrl(r.case_type, r.case_no, r.case_year)
        : 'https://patnahighcourt.gov.in/');
      const miniBadges = [];
      if (r.case_stage) miniBadges.push(`<span class="cr-mini-pill stage">${escapeHtml(r.case_stage)}</span>`);
      if (r.lcr_status) {
        const lcrCls = r.lcr_status === 'Received' ? 'lcr-ok' : 'lcr-warn';
        miniBadges.push(`<span class="cr-mini-pill ${lcrCls}">LCR: ${escapeHtml(r.lcr_status)}</span>`);
      }
      if (r.defects_pending && r.defects_pending !== 'None') {
        miniBadges.push(`<span class="cr-mini-pill defect">${escapeHtml(r.defects_pending)}</span>`);
      }
      return `
      <tr>
        <td>
          <a href="${escapeHtml(statusUrl)}" target="_blank" rel="noopener noreferrer" class="hc-case-badge" style="text-decoration:none; cursor:pointer;" title="Open official Patna High Court Case Status in new tab">
            ${escapeHtml(r.case_type)} No. ${escapeHtml(r.case_no)} / ${escapeHtml(r.case_year)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7em; margin-left:3px; opacity:0.85;"></i>
          </a>
          ${miniBadges.length ? `<div class="cr-mini-badges">${miniBadges.join('')}</div>` : ''}
          ${r.pending_ias ? `<div style="font-size:0.73rem;color:#cbd5e1;margin-top:4px;">${escapeHtml(r.pending_ias)}</div>` : ''}
        </td>
        <td>
          <strong>${escapeHtml(r.appellant || '-')}</strong>
          <span class="party-vs">VS</span>
          <strong>${escapeHtml(r.respondent || '-')}</strong>
        </td>
        <td>
          <div style="font-weight: 600;">${escapeHtml(r.lc_court || '-')}</div>
          <div style="font-size: 0.8rem; color: var(--text-muted);">
            ${escapeHtml(r.lc_case_type || '')} ${r.lc_case_no ? `No. ${escapeHtml(r.lc_case_no)}` : ''} ${r.lc_case_year ? `of ${escapeHtml(r.lc_case_year)}` : ''}
          </div>
        </td>
        <td>
          <div style="font-size: 0.82rem;"><strong>Judgment:</strong> ${formatDateStr(r.date_of_judgment)}</div>
          <div style="font-size: 0.82rem; color: var(--text-muted);"><strong>Decree/Award:</strong> ${formatDateStr(r.date_of_decree_award)}</div>
        </td>
        <td>${formatDateStr(r.date_of_filing_fa)}</td>
        <td>
          <div style="font-size: 0.82rem;"><strong>Suit:</strong> ${escapeHtml(r.suit_value || '-')}</div>
          <div style="font-size: 0.82rem; color: var(--text-muted);"><strong>Appeal:</strong> ${escapeHtml(r.appeal_value || '-')}</div>
        </td>
        <td>
          <span class="bundle-badge"><i class="fa-solid fa-box"></i> ${escapeHtml(r.record_room_bundle_no || '-')}</span>
        </td>
        <td class="no-print">
          <div style="display: flex; gap: 4px;">
            <a href="${escapeHtml(statusUrl)}" target="_blank" rel="noopener noreferrer" class="btn-action-icon edit" title="Open Official Patna High Court Case Status in new tab" style="text-decoration:none; display:inline-flex; align-items:center; justify-content:center;"><i class="fa-solid fa-arrow-up-right-from-square"></i></a>
            <button type="button" class="btn-action-icon edit" onclick="viewRecordDetails('${r.id}')" title="View Details Sheet"><i class="fa-solid fa-eye"></i></button>
            <button type="button" class="btn-action-icon edit" onclick="editRecord('${r.id}')" title="Edit Case Record"><i class="fa-solid fa-pen-to-square"></i></button>
            <button type="button" class="btn-action-icon delete" onclick="deleteRecord('${r.id}')" title="Delete Case Record"><i class="fa-solid fa-trash-can"></i></button>
          </div>
        </td>
      </tr>
    `;}).join('');
  }

  // 3. Save / Update Record
  recordForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const rawRecordId = document.getElementById('recordId').value;
    const recordData = {
      id: rawRecordId ? (/^\d+$/.test(rawRecordId) ? parseInt(rawRecordId, 10) : rawRecordId) : null,
      case_type: document.getElementById('case_type').value,
      case_no: document.getElementById('case_no').value,
      case_year: document.getElementById('case_year').value,
      date_of_filing_fa: document.getElementById('date_of_filing_fa').value,
      appellant: document.getElementById('appellant').value,
      respondent: document.getElementById('respondent').value,
      lc_court: document.getElementById('lc_court').value,
      lc_case_type: document.getElementById('lc_case_type').value,
      lc_case_no: document.getElementById('lc_case_no').value,
      lc_case_year: document.getElementById('lc_case_year').value,
      date_of_judgment: document.getElementById('date_of_judgment').value,
      date_of_decree_award: document.getElementById('date_of_decree_award').value,
      suit_value: document.getElementById('suit_value').value,
      appeal_value: document.getElementById('appeal_value').value,
      record_room_bundle_no: document.getElementById('record_room_bundle_no').value,
      case_stage: document.getElementById('case_stage')?.value || '',
      lcr_status: document.getElementById('lcr_status')?.value || '',
      defects_pending: document.getElementById('defects_pending')?.value || 'None',
      pending_ias: document.getElementById('pending_ias')?.value.trim() || ''
    };

    // Duplicate Case Warning (only for new records)
    if (!recordData.id && window.PortalDB && typeof window.PortalDB.checkCaseExists === 'function') {
      try {
        const exists = await window.PortalDB.checkCaseExists(recordData.case_type, recordData.case_no, recordData.case_year);
        if (exists) {
          const proceed = confirm(`⚠️ Warning: ${recordData.case_type} No. ${recordData.case_no} of ${recordData.case_year} already exists in the master database.\n\nDo you want to add it again as a duplicate?`);
          if (!proceed) return;
        }
      } catch (err) {
        console.warn('Duplicate check failed:', err);
      }
    }

    const ok = await saveCaseRecordToStorage(recordData);
    closeRecordModal();
    if (ok) {
      await loadCaseRecords();
    } else {
      renderRecords();
    }
  });

  async function saveCaseRecordToStorage(record) {
    const isLocalRecord = typeof record.id === 'string' && record.id.startsWith('local_');
    const isUpdate = !!record.id && !isLocalRecord;
    let remoteOk = false;

    try {
      if (window.PortalDB) {
        if (isUpdate) {
          await window.PortalDB.updateCaseRecord(record.id, record);
        } else {
          const insertPayload = { ...record };
          delete insertPayload.id;
          delete insertPayload._localOnly;
          await window.PortalDB.insertCaseRecord(insertPayload);
        }
        remoteOk = true;
        showToast('Case record saved to remote database.', 'success');
      } else {
        throw new Error('PortalDB not available');
      }
    } catch (err) {
      console.warn('Supabase save error:', err);
      showToast('Warning: Could not save to Supabase — cached locally only.', 'error');
    }

    // Local cache update
    if (isUpdate || isLocalRecord) {
      const idx = caseRecords.findIndex(r => String(r.id) === String(record.id));
      if (idx !== -1) caseRecords[idx] = { ...caseRecords[idx], ...record, _localOnly: !remoteOk };
    } else if (!remoteOk) {
      record.id = 'local_' + Date.now();
      record._localOnly = true;
      caseRecords.unshift(record);
    }
    cacheCaseRecordsLocally(caseRecords);
    return remoteOk;
  }

  // 4. Edit / Delete Handlers
  window.editRecord = function(id) {
    const record = caseRecords.find(r => String(r.id) === String(id));
    if (!record) return;

    document.getElementById('recordId').value = record.id;
    document.getElementById('case_type').value = record.case_type || 'First Appeal';
    document.getElementById('case_no').value = record.case_no || '';
    document.getElementById('case_year').value = record.case_year || '';
    document.getElementById('date_of_filing_fa').value = record.date_of_filing_fa || '';
    document.getElementById('appellant').value = record.appellant || '';
    document.getElementById('respondent').value = record.respondent || '';
    document.getElementById('lc_court').value = record.lc_court || '';
    document.getElementById('lc_case_type').value = record.lc_case_type || '';
    document.getElementById('lc_case_no').value = record.lc_case_no || '';
    document.getElementById('lc_case_year').value = record.lc_case_year || '';
    document.getElementById('date_of_judgment').value = record.date_of_judgment || '';
    document.getElementById('date_of_decree_award').value = record.date_of_decree_award || '';
    document.getElementById('suit_value').value = record.suit_value || '';
    document.getElementById('appeal_value').value = record.appeal_value || '';
    document.getElementById('record_room_bundle_no').value = record.record_room_bundle_no || '';
    if (document.getElementById('case_stage')) document.getElementById('case_stage').value = record.case_stage || '';
    if (document.getElementById('lcr_status')) document.getElementById('lcr_status').value = record.lcr_status || '';
    if (document.getElementById('defects_pending')) document.getElementById('defects_pending').value = record.defects_pending || 'None';
    if (document.getElementById('pending_ias')) document.getElementById('pending_ias').value = record.pending_ias || '';

    modalTitle.innerHTML = '<i class="fa-solid fa-pen-to-square"></i> Edit Case Record';
    recordModal.style.display = 'flex';
  };

  window.deleteRecord = async function(id) {
    if (!confirm('Are you sure you want to delete this case record?')) return;

      const isLocalOnly = String(id).startsWith('local_');
      try {
        if (window.PortalDB && !isLocalOnly) {
          await window.PortalDB.deleteCaseRecord(id);
        }
        caseRecords = caseRecords.filter(r => String(r.id) !== String(id));
        cacheCaseRecordsLocally(caseRecords);
        populateYearFilter();
        renderRecords();
        if (typeof showToast === 'function') showToast('Record deleted successfully.', 'success');
      } catch (err) {
        console.error('Delete error:', err);
        if (typeof showToast === 'function') showToast('Error deleting record.', 'error');
      }
  };

  window.viewRecordDetails = function(id) {
    const r = caseRecords.find(item => String(item.id) === String(id));
    if (!r) return;

    detailsModalContent.innerHTML = `
      <div style="font-family: 'Times New Roman', serif; padding: 10px; color: var(--text-main);">
        <div style="text-align: center; border-bottom: 2px solid var(--primary-blue); padding-bottom: 8px; margin-bottom: 15px;">
          <h2 style="font-size: 1.3rem; text-transform: uppercase;">PATNA HIGH COURT — CASE RECORD SHEET</h2>
          <div style="font-size: 0.9rem; color: var(--text-muted);">First Appeal Section & Record Room Master Register</div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 0.95rem; line-height: 1.8;">
          <tr>
            <td style="font-weight: bold; width: 40%;">High Court Appeal:</td>
            <td>${escapeHtml(r.case_type)} No. ${escapeHtml(r.case_no)} of ${escapeHtml(r.case_year)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Patna High Court Status:</td>
            <td>
              <a href="${escapeHtml(safeStatusUrl(typeof getCaseStatusUrl === 'function' ? getCaseStatusUrl(r.case_type, r.case_no, r.case_year) : 'https://patnahighcourt.gov.in/'))}" target="_blank" rel="noopener noreferrer" style="color:#2563eb; font-weight: 600; text-decoration: none;">
                <i class="fa-solid fa-arrow-up-right-from-square"></i> Open Live Case Status Report (New Tab)
              </a>
            </td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Appellant Name:</td>
            <td>${escapeHtml(r.appellant)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Respondent Name:</td>
            <td>${escapeHtml(r.respondent)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Lower Court Name:</td>
            <td>${escapeHtml(r.lc_court)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Lower Court Case Details:</td>
            <td>${escapeHtml(r.lc_case_type || '-')} ${r.lc_case_no ? `No. ${escapeHtml(r.lc_case_no)}` : ''} ${r.lc_case_year ? `of ${escapeHtml(r.lc_case_year)}` : ''}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Date of Judgment:</td>
            <td>${formatDateStr(r.date_of_judgment)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Date of Decree / Award:</td>
            <td>${formatDateStr(r.date_of_decree_award)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Date of Filing First Appeal:</td>
            <td>${formatDateStr(r.date_of_filing_fa)}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Suit Valuation:</td>
            <td>${escapeHtml(r.suit_value || '-')}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Appeal Valuation:</td>
            <td>${escapeHtml(r.appeal_value || '-')}</td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Record Room Bundle No.:</td>
            <td><strong style="color: var(--accent-orange);">${escapeHtml(r.record_room_bundle_no)}</strong></td>
          </tr>
          <tr>
            <td style="font-weight: bold;">Procedural Stage / LCR / Defects:</td>
            <td>${escapeHtml(r.case_stage || 'Unspecified')} • LCR: ${escapeHtml(r.lcr_status || 'Unspecified')} • Defects: ${escapeHtml(r.defects_pending || 'None')}</td>
          </tr>
          ${r.pending_ias ? `<tr><td style="font-weight: bold;">Pending I.A.s / Note:</td><td>${escapeHtml(r.pending_ias)}</td></tr>` : ''}
        </table>
      </div>
    `;

    detailsModal.style.display = 'flex';
  };

  // 5. Modal Control Listeners
  addRecordBtn.addEventListener('click', () => {
    recordForm.reset();
    document.getElementById('recordId').value = '';
    modalTitle.innerHTML = '<i class="fa-solid fa-plus-circle"></i> Add New Case Record';
    recordModal.style.display = 'flex';
  });

  // Auto-populate from CASES_DB and auto-generate bundle no.
  const caseNoInp = document.getElementById('case_no');
  const caseYrInp = document.getElementById('case_year');
  const caseTypeInp = document.getElementById('case_type');
  const appellantInp = document.getElementById('appellant');
  const respondentInp = document.getElementById('respondent');
  const bundleInp = document.getElementById('record_room_bundle_no');

  function tryAutoFillFromCasesDB() {
    const cNo = caseNoInp ? caseNoInp.value.trim() : '';
    const cYr = caseYrInp ? caseYrInp.value.trim() : '';
    
    if (cNo && cYr) {
      if (bundleInp && !bundleInp.value) {
        bundleInp.value = `RR-FA-${cYr}/${cNo}`;
      }
      if (typeof CASES_DB !== 'undefined') {
        const key = `FA/${cNo}/${cYr}`;
        const match = CASES_DB[key];
        if (match) {
          if (appellantInp && !appellantInp.value) appellantInp.value = match.appellant || '';
          if (respondentInp && !respondentInp.value) respondentInp.value = match.respondent || '';
        }
      }
    }
  }

  if (caseNoInp && caseYrInp) {
    caseNoInp.addEventListener('change', tryAutoFillFromCasesDB);
    caseYrInp.addEventListener('change', tryAutoFillFromCasesDB);
  }

  function closeRecordModal() { recordModal.style.display = 'none'; }
  closeModalBtn.addEventListener('click', closeRecordModal);
  cancelModalBtn.addEventListener('click', closeRecordModal);

  closeDetailsBtn.addEventListener('click', () => detailsModal.style.display = 'none');
  dismissDetailsBtn.addEventListener('click', () => detailsModal.style.display = 'none');

  printDetailsBtn.addEventListener('click', () => {
    const prevTitle = document.title;
    document.title = detailsModalContent.querySelector('h2')?.textContent?.replace('PATNA HIGH COURT — ', '') || prevTitle;
    document.body.classList.add('printing-details-modal');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('printing-details-modal');
      document.title = prevTitle;
    }, 300);
  });
  printSummaryBtn.addEventListener('click', () => window.print());

  // 6. Search & Filters
  function handleFilterChange() {
    currentPage = 1;
    renderRecords();
  }
  searchInput.addEventListener('input', () => {
    clearSearchBtn.style.display = searchInput.value ? 'block' : 'none';
    handleFilterChange();
  });
  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearSearchBtn.style.display = 'none';
    handleFilterChange();
  });
  filterCaseType.addEventListener('change', handleFilterChange);
  filterYear.addEventListener('change', handleFilterChange);
  if (filterStage) filterStage.addEventListener('change', handleFilterChange);

  // 7. CSV Export
  exportCsvBtn.addEventListener('click', () => {
    const recordsToExport = getFilteredRecords();
    if (recordsToExport.length === 0) return alert('No matching records available to export.');

    const headers = ['Case Type', 'Case No', 'Case Year', 'Appellant', 'Respondent', 'Lower Court', 'LC Case Type', 'LC Case No', 'LC Case Year', 'Date of Judgment', 'Date of Decree', 'Date of Filing FA', 'Suit Value', 'Appeal Value', 'Bundle No', 'Stage', 'LCR Status', 'Defects Pending', 'Pending IAs'];
    const csvCell = v => `"${String(v || '').replace(/"/g, '""')}"`;

    const rows = recordsToExport.map(r => [
      csvCell(r.case_type), csvCell(r.case_no), csvCell(r.case_year),
      csvCell(r.appellant), csvCell(r.respondent), csvCell(r.lc_court),
      csvCell(r.lc_case_type), csvCell(r.lc_case_no), csvCell(r.lc_case_year),
      csvCell(r.date_of_judgment), csvCell(r.date_of_decree_award), csvCell(r.date_of_filing_fa),
      csvCell(r.suit_value), csvCell(r.appeal_value), csvCell(r.record_room_bundle_no),
      csvCell(r.case_stage), csvCell(r.lcr_status), csvCell(r.defects_pending), csvCell(r.pending_ias)
    ]);

    const csvText = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Patna_High_Court_Case_Records_${getLocalYmd()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Helpers
  function formatDateStr(dateStr) {
    if (!dateStr) return '-';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return escapeHtml(dateStr);
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch {
      return escapeHtml(dateStr);
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Load records
  loadCaseRecords();
});
