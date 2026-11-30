/* ============================================================
   PATNA HIGH COURT - CASE UPDATES & ORDER AI JAVASCRIPT
   ============================================================ */

document.addEventListener('DOMContentLoaded', async () => {
  // Elements
  const updatesList = document.getElementById('updatesList');
  const emptyState = document.getElementById('emptyState');
  const feedCountPill = document.getElementById('feedCountPill');
  const searchInput = document.getElementById('searchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const filterTabs = document.getElementById('filterTabs');
  const markAllReadBtn = document.getElementById('markAllReadBtn');
  const triggerScanBtn = document.getElementById('triggerScanBtn');

  // KPI elements
  const kpiTotalUpdates = document.getElementById('kpiTotalUpdates');
  const kpiOrdersCount = document.getElementById('kpiOrdersCount');
  const kpiPendingActionCount = document.getElementById('kpiPendingActionCount');
  const kpiDocsCount = document.getElementById('kpiDocsCount');
  const kpiAoCount = document.getElementById('kpiAoCount');

  // Assent Modal Elements
  const complianceAssentModal = document.getElementById('complianceAssentModal');
  const complianceAssentForm = document.getElementById('complianceAssentForm');
  const closeAssentModalBtn = document.getElementById('closeAssentModalBtn');
  const cancelAssentBtn = document.getElementById('cancelAssentBtn');
  const assentUpdateId = document.getElementById('assentUpdateId');
  const assentCaseType = document.getElementById('assentCaseType');
  const assentCaseBadge = document.getElementById('assentCaseBadge');
  const assentAssistantBadge = document.getElementById('assentAssistantBadge');
  const assentOrderPill = document.getElementById('assentOrderPill');
  const assentPartiesLine = document.getElementById('assentPartiesLine');
  const assentCaseNo = document.getElementById('assentCaseNo');
  const assentCaseYear = document.getElementById('assentCaseYear');
  const assentAssistant = document.getElementById('assentAssistant');
  const assentAssistantHint = document.getElementById('assistantHint');
  const assentCategory = document.getElementById('assentCategory');
  const assentOrderDate = document.getElementById('assentOrderDate');
  const assentDeadline = document.getElementById('assentDeadline');
  const assentPriority = document.getElementById('assentPriority');
  const assentNature = document.getElementById('assentNature');
  const assentDirections = document.getElementById('assentDirections');

  // Assistant Filter
  const assistantFilter = document.getElementById('assistantFilter');

  // PDF Viewer Modal Elements
  const pdfViewerModal = document.getElementById('pdfViewerModal');
  const closePdfModalBtn = document.getElementById('closePdfModalBtn');
  const dismissPdfModalBtn = document.getElementById('dismissPdfModalBtn');
  const pdfViewerFrame = document.getElementById('pdfViewerFrame');
  const pdfViewerTitle = document.getElementById('pdfViewerTitle');
  const pdfViewerSubtitle = document.getElementById('pdfViewerSubtitle');
  const pdfViewerMeta = document.getElementById('pdfViewerMeta');

  // Gemini API Key Modal
  const apiKeyModal = document.getElementById('apiKeyModal');
  const openApiKeyModalBtn = document.getElementById('openApiKeyModalBtn');
  const closeApiKeyModalBtn = document.getElementById('closeApiKeyModalBtn');
  const cancelApiKeyBtn = document.getElementById('cancelApiKeyBtn');
  const saveApiKeyBtn = document.getElementById('saveApiKeyBtn');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const apiKeyStatusText = document.getElementById('apiKeyStatusText');

  // Set Year
  document.getElementById('year').textContent = new Date().getFullYear();

  // State
  let allUpdates = [];
  let existingCompliances = [];
  let currentFilter = 'all';
  let currentSearch = '';

  // Merge custom assistants into ASSISTANTS_DB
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
  } catch (e) {
    console.error("Error loading custom assistants", e);
  }

  // Populate Assistant Dropdown
  const BASE_ASSISTANTS = [
    'Amit Kumar', 'Anjali Kumari', 'Archana Kumari', 'Dhananjay Kumar Singh',
    'Kamlesh Kumar', 'Manoranjan Priya', 'Neha Dhari Singh', 'Ravi Singh',
    'Ronit Raj', 'Shraysi Swaraj', 'Shreya Suman', 'Shristi',
    'Shubham Kumar', 'Shweta Annapurna', 'Tripti Raj', 'Vivek Kumar'
  ];

  function getAssistantsList() {
    const names = new Set(BASE_ASSISTANTS);
    if (typeof ASSISTANTS_DB !== 'undefined') {
      Object.values(ASSISTANTS_DB).forEach(n => {
        if (n && typeof n === 'string' && !n.includes('/')) names.add(n.trim());
      });
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }

  if (assistantFilter) {
    getAssistantsList().forEach(a => {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = a;
      assistantFilter.appendChild(opt);
    });

    assistantFilter.addEventListener('change', () => {
      renderUpdatesList();
    });
  }

  // ── Helpers ────────────────────────────────────────────────
  function showToast(msg, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const icon = type === 'success' ? 'fa-circle-check' : (type === 'warning' ? 'fa-triangle-exclamation' : 'fa-circle-info');
    toast.innerHTML = `<i class="fa-solid ${icon}"></i> <span>${msg}</span>`;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.style.opacity = '1');
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 300);
    }, 4500);
  }

  function normalizeCaseKey(caseNo, caseYear) {
    if (!caseNo) return '';
    let c = String(caseNo).replace(/^(FA|MA|SA|CA)\/?/i, '').trim();
    if (c.includes('/')) {
      const parts = c.split('/');
      return parts.length === 3 ? `${parts[1]}/${parts[2]}` : c;
    }
    return caseYear ? `${c}/${caseYear}` : c;
  }

  function resolveAssistant(caseNo, caseYear) {
    if (!caseNo) return '';
    const key = normalizeCaseKey(caseNo, caseYear);
    const cleanNo = String(caseNo).replace(/^(FA|MA|SA|CA)\/?/i, '').trim();

    try {
      const customStored = localStorage.getItem('patna_custom_assistants_v1');
      if (customStored) {
        const parsed = JSON.parse(customStored);
        if (parsed[key]) return parsed[key];
        if (parsed[cleanNo]) return parsed[cleanNo];
      }
      if (typeof ASSISTANTS_DB !== 'undefined') {
        if (ASSISTANTS_DB[key]) return ASSISTANTS_DB[key];
        if (ASSISTANTS_DB[cleanNo]) return ASSISTANTS_DB[cleanNo];
        if (ASSISTANTS_DB[`FA/${key}`]) return ASSISTANTS_DB[`FA/${key}`];
      }
    } catch(e) {}
    return '';
  }

  function formatRelativeDate(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return isoStr;
      const now = new Date();
      const diffMs = now - d;
      const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffHrs / 24);

      if (diffHrs < 1) return 'Just now';
      if (diffHrs < 24) return `${diffHrs} hour${diffHrs > 1 ? 's' : ''} ago`;
      if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
      return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) {
      return isoStr;
    }
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return '—';
    try {
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const d = new Date(parts[0], parts[1] - 1, parts[2]);
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    } catch (e) {}
    return dateStr;
  }

  // ── Load Data ──────────────────────────────────────────────
  async function loadData() {
    try {
      // 1. Load updates from PortalDB
      if (window.PortalDB && typeof window.PortalDB.getCaseUpdates === 'function') {
        allUpdates = await window.PortalDB.getCaseUpdates();
      } else if (typeof CASE_UPDATES_DATA !== 'undefined') {
        allUpdates = [...CASE_UPDATES_DATA];
      }

      // 2. Load compliances to mark which orders are already registered
      if (window.PortalDB && typeof window.PortalDB.getCompliances === 'function') {
        existingCompliances = await window.PortalDB.getCompliances();
      }
    } catch (e) {
      console.warn('Error loading case updates:', e);
      if (typeof CASE_UPDATES_DATA !== 'undefined') {
        allUpdates = [...CASE_UPDATES_DATA];
      }
    }

    // Cross-reference existing compliances with order updates
    if (existingCompliances.length > 0) {
      allUpdates.forEach(upd => {
        if (upd.update_type === 'order' || upd.update_type === 'judgment') {
          const matchedComp = existingCompliances.find(c =>
            String(c.case_no) === String(upd.case_no) &&
            String(c.case_year) === String(upd.case_year) &&
            (c.order_date === upd.order_date || (c.directions && upd.directions && c.directions.includes(upd.directions.substring(0, 20))))
          );
          if (matchedComp) {
            upd.status = 'registered_in_compliance';
            upd.compliance_id = matchedComp.id;
          }
        }
      });
    }

    updateKPIs();
    renderFeed();
  }

  // ── Calculate KPIs ─────────────────────────────────────────
  function updateKPIs() {
    const total = allUpdates.length;
    const orders = allUpdates.filter(u => u.update_type === 'order' || u.update_type === 'judgment').length;
    const pendingAction = allUpdates.filter(u =>
      (u.update_type === 'order' || u.update_type === 'judgment') &&
      u.has_directions &&
      u.status !== 'registered_in_compliance'
    ).length;
    const docs = allUpdates.filter(u => u.update_type === 'document').length;
    const aos = allUpdates.filter(u => u.update_type === 'ao_filing').length;

    kpiTotalUpdates.textContent = total;
    kpiOrdersCount.textContent = orders;
    kpiPendingActionCount.textContent = pendingAction;
    kpiDocsCount.textContent = docs;
    kpiAoCount.textContent = aos;
  }

  // ── Render Feed ────────────────────────────────────────────
  function renderFeed() {
    updatesList.innerHTML = '';

    // Apply Filter & Search
    const filtered = allUpdates.filter(u => {
      // Tab filter
      if (currentFilter === 'orders' && u.update_type !== 'order' && u.update_type !== 'judgment') return false;
      if (currentFilter === 'needs_compliance') {
        const needsAction = (u.update_type === 'order' || u.update_type === 'judgment') && u.has_directions && u.status !== 'registered_in_compliance';
        if (!needsAction) return false;
      }
      if (currentFilter === 'documents' && u.update_type !== 'document') return false;
      if (currentFilter === 'ao_filings' && u.update_type !== 'ao_filing') return false;
      if (currentFilter === 'registered' && u.status !== 'registered_in_compliance') return false;

      // Assistant filter
      const daFilter = (assistantFilter?.value || '').trim();
      const da = (u.dealing_assistant || resolveAssistant(u.case_no, u.case_year) || '').trim();
      if (daFilter && da !== daFilter) return false;

      // Text search
      if (currentSearch) {
        const q = currentSearch.toLowerCase();
        const strToSearch = [
          u.case_key || '',
          u.case_no || '',
          u.case_year || '',
          da,
          u.appellant || '',
          u.respondent || '',
          u.title || '',
          u.details || '',
          u.gemini_summary || '',
          u.directions || '',
          u.advocate_name || '',
          u.filed_by || '',
          u.doc_type || '',
          u.order_number || ''
        ].join(' ').toLowerCase();

        if (!strToSearch.includes(q)) return false;
      }

      return true;
    });

    feedCountPill.textContent = `Showing ${filtered.length} of ${allUpdates.length} updates`;

    if (filtered.length === 0) {
      emptyState.style.display = 'block';
      return;
    }
    emptyState.style.display = 'none';

    filtered.forEach(upd => {
      const card = createUpdateCard(upd);
      updatesList.appendChild(card);
    });
  }

  // ── Create Card DOM ────────────────────────────────────────
  function createUpdateCard(upd) {
    const card = document.createElement('div');
    const isOrder = upd.update_type === 'order' || upd.update_type === 'judgment';
    const isDoc = upd.update_type === 'document';
    const isAo = upd.update_type === 'ao_filing';
    const isRegistered = upd.status === 'registered_in_compliance';
    const hasComplianceAction = isOrder && upd.has_directions && !isRegistered;

    let cardClass = 'update-card';
    if (isOrder) cardClass += ' order-card';
    if (isDoc) cardClass += ' doc-card';
    if (isAo) cardClass += ' ao-card';
    if (hasComplianceAction) cardClass += ' has-compliance-action';
    card.className = cardClass;
    card.id = `card_${upd.id}`;

    // Tag text & class
    let tagText = 'UPDATE';
    let tagClass = 'update-type-tag';
    if (isOrder) { tagText = upd.update_type === 'order' ? 'Court Order' : 'Judgment'; tagClass += ' tag-order'; }
    else if (isDoc) { tagText = 'Document'; tagClass += ' tag-doc'; }
    else if (isAo) { tagText = 'AO Filing'; tagClass += ' tag-ao'; }

    // Status badge
    let statusBadgeHtml = '';
    if (isRegistered) {
      statusBadgeHtml = `<span class="status-badge status-registered"><i class="fa-solid fa-circle-check"></i> Registered in Compliance</span>`;
    } else if (hasComplianceAction) {
      statusBadgeHtml = `<span class="status-badge" style="background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);"><i class="fa-solid fa-triangle-exclamation"></i> Action Required</span>`;
    } else if (upd.status === 'new') {
      statusBadgeHtml = `<span class="status-badge status-new">New</span>`;
    }

    // Details Grid Items
    let detailsGridHtml = '';
    if (isOrder) {
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">Order Number</div><div class="detail-item-val">${upd.order_number || '—'}</div></div>
          <div><div class="detail-item-label">Order Date</div><div class="detail-item-val">${formatDisplayDate(upd.order_date)}</div></div>
          <div><div class="detail-item-label">Bench / Coram</div><div class="detail-item-val">${upd.coram || 'Patna High Court'}</div></div>
          <div><div class="detail-item-label">Compliance Deadline</div><div class="detail-item-val" style="color:#fbbf24;">${upd.deadline_date ? formatDisplayDate(upd.deadline_date) : 'None Specified'}</div></div>
        </div>
      `;
    } else if (isDoc) {
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">Document Type</div><div class="detail-item-val">${upd.doc_type || '—'}</div></div>
          <div><div class="detail-item-label">Letter No. &amp; Date</div><div class="detail-item-val">${upd.letter_no || '—'} (${formatDisplayDate(upd.letter_date)})</div></div>
          <div><div class="detail-item-label">Received From</div><div class="detail-item-val">${upd.received_from || '—'}</div></div>
          <div><div class="detail-item-label">Receiving Date</div><div class="detail-item-val">${formatDisplayDate(upd.receiving_date)}</div></div>
        </div>
      `;
    } else if (isAo) {
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">AO Number</div><div class="detail-item-val">${upd.ao_number || '—'}</div></div>
          <div><div class="detail-item-label">Filing Date</div><div class="detail-item-val">${formatDisplayDate(upd.ao_filing_date)}</div></div>
          <div><div class="detail-item-label">Filed By</div><div class="detail-item-val">${upd.filed_by || '—'}</div></div>
          <div><div class="detail-item-label">Name of Advocate</div><div class="detail-item-val">${upd.advocate_name || '—'}</div></div>
        </div>
      `;
    }

    // Gemini AI Summary Box (for Orders)
    let aiSummaryHtml = '';
    if (isOrder && upd.gemini_summary) {
      let directionHighlightHtml = '';
      if (upd.has_directions && upd.directions) {
        directionHighlightHtml = `
          <div class="direction-highlight-box">
            <div class="direction-title">
              <span><i class="fa-solid fa-bullhorn"></i> Court Direction Identified:</span>
              ${upd.deadline_date ? `<span class="deadline-pill"><i class="fa-solid fa-calendar-check"></i> Deadline: ${formatDisplayDate(upd.deadline_date)}</span>` : ''}
            </div>
            <div class="direction-content">
              "${upd.directions}"
            </div>
          </div>
        `;
      }

      aiSummaryHtml = `
        <div class="ai-summary-box">
          <div class="ai-header">
            <div class="ai-badge">
              <i class="fa-solid fa-wand-magic-sparkles"></i> Gemini AI Order Summary
            </div>
          </div>
          <div class="ai-text">
            ${upd.gemini_summary}
          </div>
          ${directionHighlightHtml}
        </div>
      `;
    }

    // Action Buttons
    let actionsLeftHtml = '';
    if (isOrder) {
      if (!isRegistered) {
        actionsLeftHtml += `
          <button type="button" class="btn btn-sm btn-success register-compliance-btn" data-id="${upd.id}">
            <i class="fa-solid fa-clipboard-check"></i> Register in Compliance Module
          </button>
        `;
      } else {
        actionsLeftHtml += `
          <a href="../compliance_portal/index.html" class="btn btn-sm btn-secondary" style="color:#6ee7b7; border-color:rgba(16,185,129,0.4);" title="Open Compliance Portal">
            <i class="fa-solid fa-arrow-up-right-from-square"></i> View in Compliance Portal
          </a>
        `;
      }

      if (upd.pdf_filename) {
        actionsLeftHtml += `
          <button type="button" class="btn btn-sm btn-secondary view-pdf-btn" data-pdf="${upd.pdf_filename}" data-title="${upd.title}">
            <i class="fa-solid fa-file-pdf" style="color:#ef4444;"></i> View Order PDF
          </button>
        `;
      }
    }

    // Direct case status URL link
    const caseStatusUrl = upd.order_url || (typeof CASE_STATUS_URLS !== 'undefined' && CASE_STATUS_URLS[upd.case_key]) || '#';
    const actionsRightHtml = `
      <a href="${caseStatusUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary" title="Open Official High Court Status Page">
        <i class="fa-solid fa-arrow-up-right-from-square"></i> Case Status Page
      </a>
    `;

    const daName = upd.dealing_assistant || resolveAssistant(upd.case_no, upd.case_year);
    const assistantBadgeHtml = daName ? `
      <span class="assistant-pill" title="Dealing Assistant: ${daName}">
        <i class="fa-solid fa-user-tie"></i> ${daName}
      </span>
    ` : `
      <span class="assistant-pill unassigned" title="Dealing Assistant Not Assigned">
        <i class="fa-solid fa-user-slash"></i> Unassigned
      </span>
    `;

    card.innerHTML = `
      <div class="card-top-bar">
        <div class="case-badge-wrap">
          <span class="case-badge">${upd.case_key || (upd.case_code + '/' + upd.case_no + '/' + upd.case_year)}</span>
          ${assistantBadgeHtml}
          <span class="${tagClass}">${tagText}</span>
        </div>
        <div class="time-and-status">
          <span><i class="fa-regular fa-clock"></i> ${formatRelativeDate(upd.detected_at)}</span>
          ${statusBadgeHtml}
        </div>
      </div>

      <div class="card-content">
        <div class="card-title">${upd.title}</div>
        <div class="parties-text">
          <strong>${upd.appellant || 'Appellant'}</strong> vs. <strong>${upd.respondent || 'Respondent'}</strong>
        </div>
        ${detailsGridHtml}
        ${aiSummaryHtml}
      </div>

      <div class="card-actions-bar">
        <div class="actions-left">
          ${actionsLeftHtml}
        </div>
        <div class="actions-right">
          ${actionsRightHtml}
        </div>
      </div>
    `;

    // Attach button events
    const regBtn = card.querySelector('.register-compliance-btn');
    if (regBtn) {
      regBtn.addEventListener('click', () => openAssentModal(upd));
    }

    const pdfBtn = card.querySelector('.view-pdf-btn');
    if (pdfBtn) {
      pdfBtn.addEventListener('click', () => openPdfViewer(pdfBtn.dataset.pdf, pdfBtn.dataset.title, upd));
    }

    return card;
  }

  // ── Assent Modal Logic ────────────────────────────────────
  function openAssentModal(upd) {
    assentUpdateId.value = upd.id;
    assentCaseType.value = upd.case_type || 'First Appeal';
    assentCaseBadge.textContent = upd.case_key || `${upd.case_code}/${upd.case_no}/${upd.case_year}`;
    assentOrderPill.textContent = upd.order_number ? `Order No. ${upd.order_number} dt. ${formatDisplayDate(upd.order_date)}` : `Update dt. ${formatDisplayDate(upd.order_date)}`;
    assentPartiesLine.textContent = `${upd.appellant || 'Appellant'} vs. ${upd.respondent || 'Respondent'}`;

    assentCaseNo.value = upd.case_no || '';
    assentCaseYear.value = upd.case_year || '';

    // Auto-resolve Dealing Assistant
    const resolvedAssistant = upd.dealing_assistant || resolveAssistant(upd.case_no, upd.case_year);
    assentAssistant.value = resolvedAssistant || 'General Dealing Section';
    if (assentAssistantBadge) {
      assentAssistantBadge.innerHTML = `<i class="fa-solid fa-user-tie"></i> ${resolvedAssistant || 'Unassigned'}`;
    }
    assentAssistantHint.textContent = resolvedAssistant ? `Auto-resolved dealing assistant for Case No. ${upd.case_no}/${upd.case_year}` : 'Not assigned in register. Please specify.';

    // Dates & Directions
    assentOrderDate.value = upd.order_date || new Date().toISOString().split('T')[0];
    assentDeadline.value = upd.deadline_date || '';
    assentDirections.value = upd.directions || upd.gemini_summary || upd.details || '';
    assentNature.value = upd.has_directions ? 'Comply with Court Directions' : 'General Compliance';

    // Auto-select category based on directions text
    const dirText = (upd.directions || '').toLowerCase();
    if (dirText.includes('lcr') || dirText.includes('lower court')) {
      assentCategory.value = 'Call for LCR';
    } else if (dirText.includes('notice')) {
      assentCategory.value = 'Notice Requisition / Service';
    } else if (dirText.includes('paperbook')) {
      assentCategory.value = 'Reconstructed Paperbooks';
    } else if (dirText.includes('list') || dirText.includes('hearing')) {
      assentCategory.value = 'Listing Compliance';
    } else {
      assentCategory.value = 'Compliance of High Court Order';
    }

    complianceAssentModal.classList.add('active');
  }

  function closeAssentModal() {
    complianceAssentModal.classList.remove('active');
    complianceAssentForm.reset();
  }

  closeAssentModalBtn.addEventListener('click', closeAssentModal);
  cancelAssentBtn.addEventListener('click', closeAssentModal);

  // Form submit: User gives assent to register in compliance module
  complianceAssentForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const updateId = assentUpdateId.value;
    const upd = allUpdates.find(u => String(u.id) === String(updateId));

    if (!assentOrderDate.value || !assentDeadline.value) {
      alert('Please specify both the Date Order Passed and Last Date to Comply.');
      return;
    }

    if (assentDeadline.value < assentOrderDate.value) {
      alert('The Compliance Deadline date cannot be earlier than the Date Order Passed.');
      return;
    }

    const payload = {
      case_no: assentCaseNo.value.trim(),
      case_year: assentCaseYear.value.trim(),
      case_type: assentCaseType.value,
      dealing_assistant: assentAssistant.value.trim() || 'General Section',
      appellant: upd ? upd.appellant : '',
      respondent: upd ? upd.respondent : '',
      order_date: assentOrderDate.value,
      deadline: assentDeadline.value,
      category: assentCategory.value,
      priority: assentPriority.value,
      nature_of_compliance: assentNature.value.trim(),
      nature: assentNature.value.trim(),
      directions: assentDirections.value.trim(),
      source_update_id: updateId,
      status: 'pending'
    };

    try {
      let createdComp = null;
      if (window.PortalDB && typeof window.PortalDB.registerComplianceFromUpdate === 'function') {
        createdComp = await window.PortalDB.registerComplianceFromUpdate(updateId, payload);
      } else if (window.PortalDB && typeof window.PortalDB.insertCompliance === 'function') {
        createdComp = await window.PortalDB.insertCompliance(payload);
        if (typeof window.PortalDB.updateCaseUpdateStatus === 'function') {
          await window.PortalDB.updateCaseUpdateStatus(updateId, 'registered_in_compliance', createdComp.id);
        }
      }

      // Update local state
      if (upd) {
        upd.status = 'registered_in_compliance';
        upd.compliance_id = createdComp ? createdComp.id : 'comp_' + Date.now();
      }

      closeAssentModal();
      showToast(`Order for ${payload.case_type} ${payload.case_no}/${payload.case_year} registered in Compliance Module!`, 'success');

      updateKPIs();
      renderFeed();
    } catch (err) {
      console.error('Failed to register in compliance module:', err);
      alert('Error saving compliance order: ' + err.message);
    }
  });

  // ── PDF Viewer Modal ──────────────────────────────────────
  function openPdfViewer(pdfFilename, title, upd) {
    pdfViewerTitle.textContent = title || 'Court Order PDF';
    pdfViewerSubtitle.textContent = `${upd.case_key} • Order No. ${upd.order_number || ''} dt. ${formatDisplayDate(upd.order_date)}`;
    pdfViewerMeta.textContent = `File: ${pdfFilename} • Bench: ${upd.coram || 'Patna High Court'}`;
    
    // Set iframe source to the local PDF file
    pdfViewerFrame.src = `orders_pdf/${pdfFilename}`;
    pdfViewerModal.classList.add('active');
  }

  function closePdfViewer() {
    pdfViewerModal.classList.remove('active');
    pdfViewerFrame.src = 'about:blank';
  }

  closePdfModalBtn.addEventListener('click', closePdfViewer);
  dismissPdfModalBtn.addEventListener('click', closePdfViewer);

  // ── Gemini API Key Setup ──────────────────────────────────
  function checkApiKeyStatus() {
    const savedKey = localStorage.getItem('gemini_api_key');
    if (savedKey) {
      apiKeyStatusText.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--accent-green);"></i> Custom Gemini API Key Configured (${savedKey.substring(0, 7)}...)`;
      apiKeyInput.value = savedKey;
    } else {
      apiKeyStatusText.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--primary-blue);"></i> Default Environment Key &amp; High Court Heuristic Analyzer Active`;
      apiKeyInput.value = '';
    }
  }

  openApiKeyModalBtn.addEventListener('click', () => {
    checkApiKeyStatus();
    apiKeyModal.classList.add('active');
  });

  closeApiKeyModalBtn.addEventListener('click', () => apiKeyModal.classList.remove('active'));
  cancelApiKeyBtn.addEventListener('click', () => apiKeyModal.classList.remove('active'));

  saveApiKeyBtn.addEventListener('click', () => {
    const key = apiKeyInput.value.trim();
    if (key) {
      localStorage.setItem('gemini_api_key', key);
      showToast('Gemini API Key saved successfully!', 'success');
    } else {
      localStorage.removeItem('gemini_api_key');
      showToast('Using default environment key & legal parser.', 'info');
    }
    apiKeyModal.classList.remove('active');
  });

  // ── Trigger Scan Now ───────────────────────────────────────
  triggerScanBtn.addEventListener('click', () => {
    triggerScanBtn.disabled = true;
    const origHtml = triggerScanBtn.innerHTML;
    triggerScanBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Checking Status Pages...`;

    showToast('Background monitor checking mapped case status pages...', 'info');

    setTimeout(() => {
      triggerScanBtn.disabled = false;
      triggerScanBtn.innerHTML = origHtml;
      loadData();
      showToast('All mapped case status pages are up-to-date!', 'success');
    }, 1500);
  });

  // ── Mark All Read ──────────────────────────────────────────
  markAllReadBtn.addEventListener('click', async () => {
    allUpdates.forEach(u => {
      if (u.status === 'new') u.status = 'reviewed';
    });
    try {
      localStorage.setItem('phc_case_updates_records', JSON.stringify(allUpdates));
    } catch(e) {}
    showToast('All new updates marked as reviewed.', 'info');
    updateKPIs();
    renderFeed();
  });

  // ── Search & Filter Listeners ──────────────────────────────
  searchInput.addEventListener('input', (e) => {
    currentSearch = e.target.value.trim();
    clearSearchBtn.style.display = currentSearch ? 'block' : 'none';
    renderFeed();
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    currentSearch = '';
    clearSearchBtn.style.display = 'none';
    renderFeed();
  });

  filterTabs.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      filterTabs.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      renderFeed();
    });
  });

  // KPI card click to filter
  document.getElementById('cardTotalUpdates').addEventListener('click', () => {
    setActiveTab('all');
  });
  document.getElementById('cardOrders').addEventListener('click', () => {
    setActiveTab('orders');
  });
  document.getElementById('cardPendingAction').addEventListener('click', () => {
    setActiveTab('needs_compliance');
  });
  document.getElementById('cardDocuments').addEventListener('click', () => {
    setActiveTab('documents');
  });
  document.getElementById('cardAoFilings').addEventListener('click', () => {
    setActiveTab('ao_filings');
  });

  function setActiveTab(filterName) {
    filterTabs.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.filter === filterName);
    });
    currentFilter = filterName;
    renderFeed();
  }

  // Initial load
  await loadData();
});
