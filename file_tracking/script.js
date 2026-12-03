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

// State
let records = [];
let casesDb = typeof CASES_DB !== 'undefined' ? CASES_DB : {};
let assistantsDb = typeof ASSISTANTS_DB !== 'undefined' ? ASSISTANTS_DB : {};
let editingId = null;
let initialLoadSucceeded = false;
const deletedRecordIds = new Set();
const touchedRecordIds = new Set();

function getLocalYmd() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function parseLocalDate(str) {
    if (!str) return null;
    const m = String(str).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(str);
    if (isNaN(d.getTime())) return null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function esc(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getDaysOut(record) {
    if (!record || record.status !== 'out' || !record.date) return 0;
    const d = parseLocalDate(record.date);
    if (!d) return 0;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max(0, Math.floor((today - d) / (1000 * 60 * 60 * 24)));
}

function resolveCaseMeta(rawCaseStr) {
    const raw = String(rawCaseStr || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const prefixMatch = raw.match(/^(FA|MA|SA|CA|CR|C\.?REV)\b/i);
    const detectedPrefix = prefixMatch ? prefixMatch[1].toUpperCase().replace(/\./g, '') : 'FA';
    const cleanedNoPrefix = raw.replace(/^(FA|MA|SA|CA|CR|C\.?REV)\s*\/?\s*/i, '').replace(/\s+/g, '').trim();
    const candidates = [raw.replace(/\s+/g, ''), `${detectedPrefix}/${cleanedNoPrefix}`, `FA/${cleanedNoPrefix}`, cleanedNoPrefix];
    let matchedKey = '';
    let appellant = '';
    for (const k of candidates) {
        if (casesDb[k]) {
            matchedKey = k;
            appellant = casesDb[k].appellant || '';
            break;
        }
    }
    if (!matchedKey && /^\d+\/\d{4}$/.test(cleanedNoPrefix)) {
        matchedKey = `${detectedPrefix}/${cleanedNoPrefix}`;
    } else if (!matchedKey) {
        matchedKey = raw;
    }
    const shortKey = matchedKey.replace(/^(FA|MA|SA|CA|CR|CREV)\//i, '');
    const assistant = assistantsDb[matchedKey] || assistantsDb[shortKey] || assistantsDb[cleanedNoPrefix] || '';
    return { caseNo: matchedKey, appellant, assistant };
}

// DOM Elements
const form = document.getElementById('movementForm');
const caseNoInput = document.getElementById('caseNo');
const appellantInput = document.getElementById('appellant');
const assistantInput = document.getElementById('assistant');
const destinationInput = document.getElementById('destination');
const dateInput = document.getElementById('movementDate');
const remarksInput = document.getElementById('remarks');
const suggestionsBox = document.getElementById('caseSuggestions');
const historyBody = document.getElementById('historyBody');
const emptyState = document.getElementById('emptyState');

// Filters
const searchFilter = document.getElementById('searchFilter');
const statusFilter = document.getElementById('statusFilter');
const destinationFilter = document.getElementById('destinationFilter');

// Analytics Elements
const statTotal = document.getElementById('statTotal');
const statOut = document.getElementById('statOut');
const statOverdue = document.getElementById('statOverdue');
const statReturned = document.getElementById('statReturned');
const remoteSyncBanner = document.getElementById('remoteSyncBanner');

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    const today = new Date().toISOString().split('T')[0];
    dateInput.value = today;

    setupRoleSelector();

    try {
        if (window.PortalDB) {
            const data = await window.PortalDB.getFileTracking();
            if (Array.isArray(data)) {
                records = data;
                initialLoadSucceeded = true;
            }
        }
    } catch (error) {
        console.error("Error fetching tracker state from cloud:", error);
        initialLoadSucceeded = false;
        if (remoteSyncBanner) {
            remoteSyncBanner.textContent = '⚠ Unable to connect to remote File Tracking database. Saving is disabled until connection succeeds so remote records are never overwritten.';
            remoteSyncBanner.style.display = 'block';
        }
    }

    renderTable();
});

// Role Logic
function setupRoleSelector() {
    const roleRadios = document.getElementsByName('userRole');

    // Load saved role (default to assistant so incharge requires password)
    const savedRole = localStorage.getItem('fileTrackingRole') || 'assistant';
    let previousRole = savedRole;
    
    const radioToSelect = document.querySelector(`input[name="userRole"][value="${savedRole}"]`);
    if (radioToSelect) radioToSelect.checked = true;
    
    roleRadios.forEach(radio => {
        radio.addEventListener('change', (e) => {
            const selectedRole = e.target.value;
            
            if (selectedRole === 'incharge') {
                const pwd = prompt("Enter Section Incharge Password:");
                if (pwd !== "Firstappeal#123") {
                    alert("Incorrect password!");
                    // revert radio
                    document.querySelector(`input[name="userRole"][value="${previousRole}"]`).checked = true;
                    return;
                }
            }
            
            previousRole = selectedRole;
            localStorage.setItem('fileTrackingRole', selectedRole);
            applyRoleUI();
        });
    });
    
    applyRoleUI();
}

function applyRoleUI() {
    const currentRole = document.querySelector('input[name="userRole"]:checked').value;
    const destSelect = document.getElementById('destination');
    
    // Save the current selection if any
    const currentSelection = destSelect.value;
    
    if (currentRole === 'assistant') {
        destSelect.innerHTML = `
            <option value="" disabled selected>Select destination...</option>
            <option value="Section Incharge">Section Incharge</option>
            <option value="Stamp Report Section">Stamp Report Section</option>
            <option value="Copying Department">Copying Department</option>
            <option value="Despatch Section">Despatch Section</option>
            <option value="Lawazima Board">Lawazima Board</option>
            <option value="Inspection">Inspection</option>
            <option value="Disposal Table">Disposal Table</option>
            <option value="Others">Others</option>
        `;
        // try to keep previous selection if it's in the new list
        Array.from(destSelect.options).forEach(opt => {
            if (opt.value === currentSelection) destSelect.value = currentSelection;
        });
    } else {
        destSelect.innerHTML = `
            <option value="" disabled selected>Select destination...</option>
            <option value="Courtroom">Courtroom</option>
            <option value="Stamp Report Section">Stamp Report Section</option>
            <option value="Copying Department">Copying Department</option>
            <option value="Despatch Section">Despatch Section</option>
            <option value="Lawazima Board">Lawazima Board</option>
            <option value="Inspection">Inspection</option>
            <option value="Disposal Table">Disposal Table</option>
            <option value="Others">Others</option>
        `;
        // try to keep previous selection if it's in the new list
        Array.from(destSelect.options).forEach(opt => {
            if (opt.value === currentSelection) destSelect.value = currentSelection;
        });
    }
}

// Case Number Autocomplete
caseNoInput.addEventListener('input', (e) => {
    const val = e.target.value.toLowerCase();
    suggestionsBox.innerHTML = '';
    
    if (!val) {
        suggestionsBox.style.display = 'none';
        appellantInput.value = '';
        assistantInput.value = '';
        return;
    }

    const matches = Object.keys(casesDb).filter(key => key.toLowerCase().includes(val)).slice(0, 5);

    if (matches.length > 0) {
        matches.forEach(match => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            div.textContent = match;
            div.addEventListener('click', () => {
                caseNoInput.value = match;
                appellantInput.value = casesDb[match].appellant || '';
                
                // Auto-populate Dealing Assistant
                let displayVal = match;
                const parts = match.split('/');
                if (parts.length > 1) {
                    displayVal = parts.slice(1).join('/'); // Sometimes assistantsDb keys are just "123/2023" without "FA"
                }
                
                assistantInput.value = assistantsDb[match] || assistantsDb[displayVal] || '';

                suggestionsBox.style.display = 'none';
            });
            suggestionsBox.appendChild(div);
        });
        suggestionsBox.style.display = 'block';
    } else {
        suggestionsBox.style.display = 'none';
        appellantInput.value = '';
        assistantInput.value = '';
    }
});

document.addEventListener('click', (e) => {
    if (e.target !== caseNoInput) suggestionsBox.style.display = 'none';
});

caseNoInput.addEventListener('blur', () => {
    if (!caseNoInput.value.trim()) return;
    if (!appellantInput.value || !assistantInput.value) {
        const meta = resolveCaseMeta(caseNoInput.value);
        if (!appellantInput.value && meta.appellant) appellantInput.value = meta.appellant;
        if (!assistantInput.value && meta.assistant) assistantInput.value = meta.assistant;
    }
});

// Form Submit (Create / Update)
form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!initialLoadSucceeded) {
        alert('Cannot save because initial remote data failed to load. Please refresh the page first.');
        return;
    }

    if (editingId) {
        const index = records.findIndex(r => String(r.id) === String(editingId));
        if (index !== -1) {
            const meta = resolveCaseMeta(caseNoInput.value.trim());
            records[index].caseNo = meta.caseNo || caseNoInput.value.trim();
            records[index].appellant = appellantInput.value.trim();
            records[index].assistant = assistantInput.value.trim();
            records[index].destination = destinationInput.value;
            records[index].date = dateInput.value;
            records[index].remarks = remarksInput.value.trim();
            records[index].timestamp = new Date().toISOString();
            touchedRecordIds.add(String(records[index].id));
        }
        editingId = null;
        form.querySelector('.btn-submit').innerHTML = '<i class="fa-solid fa-save"></i> Save Record';
    } else {
        const meta = resolveCaseMeta(caseNoInput.value.trim());
        const newId = Date.now().toString() + '_' + Math.random().toString(36).slice(2, 6);
        const newRecord = {
            id: newId,
            caseNo: meta.caseNo || caseNoInput.value.trim(),
            appellant: appellantInput.value.trim(),
            assistant: assistantInput.value.trim(),
            destination: destinationInput.value,
            date: dateInput.value,
            remarks: remarksInput.value.trim(),
            status: 'out',
            timestamp: new Date().toISOString()
        };
        records.unshift(newRecord);
        touchedRecordIds.add(String(newId));
    }

    await saveRecords();
    renderTable();

    caseNoInput.value = '';
    appellantInput.value = '';
    assistantInput.value = '';
    remarksInput.value = '';
    caseNoInput.focus();
});

async function saveRecords() {
    if (!initialLoadSucceeded) {
        alert('Remote sync blocked until initial load succeeds.');
        return false;
    }
    try {
        if (window.PortalDB) {
            const merged = await window.PortalDB.saveFileTracking(
                records,
                Array.from(deletedRecordIds),
                Array.from(touchedRecordIds)
            );
            if (Array.isArray(merged)) {
                records = merged;
            }
            deletedRecordIds.clear();
            touchedRecordIds.clear();
            return true;
        }
        return false;
    } catch (error) {
        console.error("Error saving tracker state to cloud:", error);
        alert('Failed saving file movement remotely: ' + (error.message || 'Network error'));
        return false;
    }
}

function updateAnalytics(recordsToCount) {
    statTotal.textContent = recordsToCount.length;
    statOut.textContent = recordsToCount.filter(r => r.status === 'out').length;
    if (statOverdue) statOverdue.textContent = recordsToCount.filter(r => getDaysOut(r) > 7).length;
    statReturned.textContent = recordsToCount.filter(r => r.status === 'returned').length;
}

function renderTable() {
    const term = searchFilter.value.toLowerCase();
    const statusVal = statusFilter.value;
    const destVal = destinationFilter.value;

    const filteredRecords = records.filter(record => {
        const matchesSearch = (record.caseNo || '').toLowerCase().includes(term) ||
          (record.appellant && record.appellant.toLowerCase().includes(term)) ||
          (record.assistant && record.assistant.toLowerCase().includes(term));
        let matchesStatus = true;
        if (statusVal === 'out') matchesStatus = record.status === 'out';
        else if (statusVal === 'returned') matchesStatus = record.status === 'returned';
        else if (statusVal === 'overdue_7') matchesStatus = getDaysOut(record) > 7;
        else if (statusVal === 'overdue_15') matchesStatus = getDaysOut(record) > 15;
        const matchesDest = destVal === 'all' || record.destination === destVal;

        return matchesSearch && matchesStatus && matchesDest;
    });

    updateAnalytics(records);
    historyBody.innerHTML = '';

    if (filteredRecords.length === 0) {
        emptyState.style.display = 'flex';
        emptyState.innerHTML = '<i class="fa-regular fa-folder-open"></i><p>No records found</p>';
        historyBody.parentElement.style.display = 'none';
        return;
    }

    emptyState.style.display = 'none';
    historyBody.parentElement.style.display = 'table';

    filteredRecords.forEach(record => {
        const tr = document.createElement('tr');
        const dateObj = parseLocalDate(record.date);
        const formattedDate = !dateObj ? esc(record.date) : dateObj.toLocaleDateString('en-GB');
        const daysOut = getDaysOut(record);

        let statusHtml = '';
        if (record.status === 'out') {
            const ageNote = daysOut > 0 ? ` <small style="font-weight:700;">(${daysOut}d)</small>` : '';
            statusHtml = `<span class="status-badge status-out">Sent Out${ageNote}</span>`;
        } else {
            let retDateStr = '';
            if (record.returnDate) {
                const rDateObj = parseLocalDate(record.returnDate);
                retDateStr = ` <br><small>(${!rDateObj ? esc(record.returnDate) : rDateObj.toLocaleDateString('en-GB')})</small>`;
            }
            statusHtml = `<span class="status-badge status-returned">Returned${retDateStr}</span>`;
        }

        const safeId = esc(String(record.id));
        const returnBtnHtml = record.status === 'out'
            ? `<button class="btn-icon return" title="Mark as Returned (फाइल वापस आई)" onclick="toggleStatus('${safeId}')"><i class="fa-solid fa-rotate-left"></i> <span>Return</span></button>`
            : `<button class="btn-icon return resend" title="Mark as Sent Out (फाइल बाहर भेजी)" onclick="toggleStatus('${safeId}')"><i class="fa-solid fa-share"></i> <span>Send Out</span></button>`;

        let rowClass = '';
        if (record.status === 'out') {
            if (daysOut >= 7) rowClass = 'row-danger';
            else if (daysOut >= 3) rowClass = 'row-warning';
        } else {
            rowClass = 'row-returned-hidden';
        }
        if (rowClass) tr.className = rowClass;

        const parts = (record.caseNo || '').replace(/^(FA|MA|SA|CA|CR|C\.?REV)\/?/i, '').split('/');
        const rawUrl = typeof getCaseStatusUrl === 'function' && parts.length >= 2
            ? getCaseStatusUrl(record.caseNo, parts[0], parts[1])
            : 'https://patnahighcourt.gov.in/';
        const statusUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://patnahighcourt.gov.in/';

        tr.innerHTML = `
            <td>${formattedDate}</td>
            <td>
                <a href="${esc(statusUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:none;font-weight:700;" title="Open official Patna High Court Case Status in new tab">
                    ${esc(record.caseNo)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7em;margin-left:2px;opacity:0.85;"></i>
                </a>
            </td>
            <td>${esc(record.appellant || '-')}</td>
            <td>${esc(record.assistant || '-')}</td>
            <td>${esc(record.destination)}</td>
            <td>${esc(record.remarks || '-')}</td>
            <td>${statusHtml}</td>
            <td class="challan-only" style="display:none;min-width:130px;"></td>
            <td class="no-print" style="white-space: nowrap;">
                ${returnBtnHtml}
                <button class="btn-icon edit" title="Edit Record" onclick="editRecord('${safeId}')"><i class="fa-solid fa-pen"></i> <span>Edit</span></button>
                <button class="btn-icon delete" title="Delete Record" onclick="deleteRecord('${safeId}')"><i class="fa-solid fa-trash"></i> <span>Delete</span></button>
            </td>
        `;
        historyBody.appendChild(tr);
    });
}

// Filter Listeners
searchFilter.addEventListener('input', renderTable);
statusFilter.addEventListener('change', renderTable);
destinationFilter.addEventListener('change', renderTable);

// Actions
window.toggleStatus = async function(id) {
    if (!initialLoadSucceeded) {
        alert('Remote sync is not ready yet. Please refresh first.');
        return;
    }
    const record = records.find(r => String(r.id) === String(id));
    if (record) {
        if (record.status === 'out') {
            record.status = 'returned';
            record.returnDate = getLocalYmd();
        } else {
            record.status = 'out';
            record.returnDate = null;
        }
        record.timestamp = new Date().toISOString();
        touchedRecordIds.add(String(record.id));
        await saveRecords();
        renderTable();
    }
};

window.deleteRecord = async function(id) {
    if (!initialLoadSucceeded) {
        alert('Remote sync is not ready yet. Please refresh first.');
        return;
    }
    if (confirm('Are you sure you want to delete this record?')) {
        deletedRecordIds.add(String(id));
        touchedRecordIds.delete(String(id));
        records = records.filter(r => String(r.id) !== String(id));
        await saveRecords();
        renderTable();
    }
};

window.editRecord = function(id) {
    const record = records.find(r => String(r.id) === String(id));
    if (record) {
        editingId = String(id);
        caseNoInput.value = record.caseNo;
        appellantInput.value = record.appellant || '';
        assistantInput.value = record.assistant || '';
        if (record.destination && !Array.from(destinationInput.options).some(o => o.value === record.destination)) {
            const opt = document.createElement('option');
            opt.value = record.destination;
            opt.textContent = record.destination;
            destinationInput.appendChild(opt);
        }
        destinationInput.value = record.destination;
        dateInput.value = record.date;
        remarksInput.value = record.remarks || '';
        form.querySelector('.btn-submit').innerHTML = '<i class="fa-solid fa-check"></i> Update Record';
        window.scrollTo(0, 0);
    }
};

// Print Log & Handover Challan
document.getElementById('printBtn').addEventListener('click', async () => {
    if (initialLoadSucceeded) {
        const savedOk = await saveRecords();
        if (savedOk) showToast('✅ Record saved automatically.');
    }
    window.print();
});

const printChallanBtn = document.getElementById('printChallanBtn');
if (printChallanBtn) {
    printChallanBtn.addEventListener('click', () => {
        const dtEl = document.getElementById('challanPrintDate');
        if (dtEl) dtEl.textContent = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        document.body.classList.add('printing-challan');
        window.print();
        setTimeout(() => document.body.classList.remove('printing-challan'), 300);
    });
}

// Bulk Entry Modal
const bulkModal = document.getElementById('bulkMoveModal');
const bulkMoveBtn = document.getElementById('bulkMoveBtn');
const closeBulkMoveBtn = document.getElementById('closeBulkMoveBtn');
const cancelBulkMoveBtn = document.getElementById('cancelBulkMoveBtn');
const submitBulkMoveBtn = document.getElementById('submitBulkMoveBtn');

if (bulkMoveBtn && bulkModal) {
    bulkMoveBtn.addEventListener('click', () => {
        document.getElementById('bulkMoveDate').value = getLocalYmd();
        document.getElementById('bulkCasesInput').value = '';
        bulkModal.style.display = 'flex';
    });
}
[closeBulkMoveBtn, cancelBulkMoveBtn].forEach(b => {
    if (b && bulkModal) b.addEventListener('click', () => { bulkModal.style.display = 'none'; });
});
if (submitBulkMoveBtn && bulkModal) {
    submitBulkMoveBtn.addEventListener('click', async () => {
        if (!initialLoadSucceeded) {
            alert('Remote sync did not load cleanly. Please refresh the page first.');
            return;
        }
        const raw = document.getElementById('bulkCasesInput').value || '';
        const items = raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
        const dest = document.getElementById('bulkDestination').value;
        const moveDate = document.getElementById('bulkMoveDate').value;
        const moveRemarks = document.getElementById('bulkRemarks').value.trim();

        if (!items.length || !dest || !moveDate) {
            alert('Please enter at least one case number, destination, and date.');
            return;
        }

        const baseTs = Date.now();
        items.forEach((rawCase, idx) => {
            const meta = resolveCaseMeta(rawCase);
            const newId = `${baseTs}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
            records.unshift({
                id: newId,
                caseNo: meta.caseNo,
                appellant: meta.appellant,
                assistant: meta.assistant,
                destination: dest,
                date: moveDate,
                remarks: moveRemarks,
                status: 'out',
                timestamp: new Date().toISOString()
            });
            touchedRecordIds.add(newId);
        });

        const savedOk = await saveRecords();
        renderTable();
        bulkModal.style.display = 'none';
        if (savedOk) showToast(`✅ Logged ${items.length} file movements remotely.`);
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
