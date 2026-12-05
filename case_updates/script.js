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
  const liveSyncStatus = document.getElementById('liveSyncStatus');
  const cloudLastUpdatedText = document.getElementById('cloudLastUpdatedText');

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
  const pdfAnalyzeAiBtn = document.getElementById('pdfAnalyzeAiBtn');

  // Gemini API Key Modal
  const apiKeyModal = document.getElementById('apiKeyModal');
  const openApiKeyModalBtn = document.getElementById('openApiKeyModalBtn');
  const closeApiKeyModalBtn = document.getElementById('closeApiKeyModalBtn');
  const cancelApiKeyBtn = document.getElementById('cancelApiKeyBtn');
  const saveApiKeyBtn = document.getElementById('saveApiKeyBtn');
  const apiKeyInput = document.getElementById('apiKeyInput');
  const apiKeyStatusText = document.getElementById('apiKeyStatusText');

  // Batch Last Orders Excel Export Button
  const exportLastOrdersExcelBtn = document.getElementById('exportLastOrdersExcelBtn');

  // Set Year
  document.getElementById('year').textContent = new Date().getFullYear();

  // State
  let allUpdates = [];
  let existingCompliances = [];
  let currentFilter = 'all';
  let currentSearch = '';
  let activePdfUpdate = null;

  // Merge custom assistants into ASSISTANTS_DB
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
    console.error('Error loading custom assistants', e);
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
      renderFeed();
    });
  }

  // ── Helpers ────────────────────────────────────────────────
  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const icon = type === 'success' ? 'fa-circle-check' : (type === 'warning' ? 'fa-triangle-exclamation' : 'fa-circle-info');
    toast.innerHTML = `<i class="fa-solid ${icon}"></i> <span>${esc(msg)}</span>`;
    container.appendChild(toast);
    requestAnimationFrame(() => { toast.style.opacity = '1'; });
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 300);
    }, 4500);
  }

  function normalizeCaseKey(caseNo, caseYear) {
    if (!caseNo) return '';
    let c = String(caseNo).replace(/^(FA|MA|SA|CA)[\/-]?/i, '').trim();
    if (c.includes('/')) {
      const parts = c.split('/');
      return parts.length === 3 ? `${parts[1]}/${parts[2]}` : c;
    }
    return caseYear ? `${c}/${caseYear}` : c;
  }

  function resolveAssistant(caseNo, caseYear) {
    if (!caseNo) return '';
    const key = normalizeCaseKey(caseNo, caseYear);
    const cleanNo = String(caseNo).replace(/^(FA|MA|SA|CA)[\/-]?/i, '').trim();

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
    } catch (e) {}
    return '';
  }

  function resolveParties(caseKey) {
    if (typeof CASES_DB === 'undefined' || !caseKey) return { appellant: '', respondent: '' };
    const clean = caseKey.toUpperCase();
    if (CASES_DB[clean]) return CASES_DB[clean];
    const shortKey = normalizeCaseKey(clean);
    if (CASES_DB[shortKey]) return CASES_DB[shortKey];
    if (CASES_DB[`FA/${shortKey}`]) return CASES_DB[`FA/${shortKey}`];
    return { appellant: '', respondent: '' };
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

  function getLocalYmd(dateObj = new Date()) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDisplayDate(dateStr) {
    if (!dateStr) return '—';
    try {
      const cleanDate = String(dateStr).split('T')[0].trim();
      const parts = cleanDate.split('-');
      if (parts.length === 3 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) {
        const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        if (!isNaN(d.getTime())) {
          return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }
    } catch (e) {}
    return esc(dateStr);
  }

  function parseDateDmyToIso(raw) {
    if (!raw) return '';
    const cleaned = String(raw).trim();
    const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    let m = cleaned.match(/^(\d{1,2})[-/\s]([A-Za-z]+)[-/\s](\d{4})$/);
    if (m && months[m[2].slice(0, 3).toLowerCase()]) {
      const mon = String(months[m[2].slice(0, 3).toLowerCase()]).padStart(2, '0');
      return `${m[3]}-${mon}-${String(m[1]).padStart(2, '0')}`;
    }
    m = cleaned.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{2,4})$/);
    if (m) {
      let yr = parseInt(m[3], 10);
      if (yr < 100) yr += 2000;
      const mon = parseInt(m[2], 10);
      const day = parseInt(m[1], 10);
      if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
        return `${String(yr).padStart(4, '0')}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
    return '';
  }

  // ── Browser PDF.js & Gemini AI Order Analyzer ──────────────
  async function extractPdfTextFromArrayBuffer(arrayBuffer) {
    const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    if (!lib) throw new Error('PDF.js library failed to load.');
    if (!lib.GlobalWorkerOptions.workerSrc) {
      lib.GlobalWorkerOptions.workerSrc = '../shared/pdf.worker.min.js';
    }
    const pdf = await lib.getDocument({ data: arrayBuffer }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const lines = [];
      let lastY = null;
      let currentLine = [];
      content.items.forEach(item => {
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          lines.push(currentLine.join(' ').trim());
          currentLine = [];
        }
        if (item.str) currentLine.push(item.str);
        if (y !== null) lastY = y;
      });
      if (currentLine.length) lines.push(currentLine.join(' ').trim());
      pages.push(lines.join('\n'));
    }
    return pages.join('\n').trim();
  }

  function extractOrderMetadataFromText(text) {
    let caseKey = '';
    const mCase = text.match(/(?:FIRST\s+APPEAL|MISC\.?\s+APPEAL|SECOND\s+APPEAL|FA|MA|SA)\s*(?:No\.?)?\s*(\d+)\s*(?:of|\/)\s*(\d{4})/i);
    if (mCase) {
      const prefix = /MISC/i.test(mCase[0]) ? 'MA' : (/SECOND/i.test(mCase[0]) ? 'SA' : 'FA');
      caseKey = `${prefix}/${mCase[1]}/${mCase[2]}`;
    }

    let coram = '';
    const mCoram = text.match(/CORAM\s*:\s*([^\n]+)/i) || text.match(/(HONOURABLE\s+(?:MR\.|MRS\.|MS\.|DR\.)?\s*JUSTICE[^\n]+)/i);
    if (mCoram) coram = mCoram[1].replace(/\s+/g, ' ').trim();

    let orderNo = '';
    let orderDate = '';
    const mOrdHdr = text.match(/ORAL\s+ORDER[\s\n]+(\d+)[\s\n]+(\d{1,2}[-./]\d{1,2}[-./]\d{4})/i)
      || text.match(/\((\d+)\)\s*dt\.?\s*(\d{1,2}[-./]\d{1,2}[-./]\d{4})/i);
    if (mOrdHdr) {
      orderNo = mOrdHdr[1];
      orderDate = parseDateDmyToIso(mOrdHdr[2]);
    } else {
      const mDt = text.match(/\b(\d{1,2}[-./]\d{1,2}[-./]\d{4})\b/);
      if (mDt) orderDate = parseDateDmyToIso(mDt[1]);
    }

    return { caseKey, coram, orderNo, orderDate };
  }

  function prepareOrderBody(text) {
    if (!text) return '';
    const m = text.match(/(?:CORAM\s*:|ORAL\s+ORDER|JUDGMENT(?:\s+AND\s+ORDER)?|C\.A\.V\.\s+JUDGMENT)/i);
    if (m && typeof m.index === 'number') {
      const head = text.slice(0, m.index).split('\n').slice(0, 4).join('\n');
      return `${head}\n${text.slice(m.index)}`.trim();
    }
    return text.trim();
  }

  function parsePatnaOrderHeuristic(text, orderDateStr) {
    const meta = extractOrderMetadataFromText(text);
    const body = prepareOrderBody(text);
    if (!body || body.length < 15) {
      return {
        gemini_summary: 'No selectable text detected in this PDF (it may be a scanned image). Please view the PDF directly.',
        has_directions: false,
        directions: '',
        deadline_date: '',
        coram: meta.coram,
        engine: 'PDF Reader'
      };
    }

    let hasDirections = false;
    let deadlineDate = '';
    const dirParts = [];

    const mList = body.match(/(?:list|put\s*up|place|adjourn(?:ed)?|post(?:ed)?|re-?list|next\s+date)\s+(?:this\s+(?:case|appeal|matter)|the\s+matter|it|under\s+the\s+heading[^0-9]{0,40})?\s*(?:on|to|for\s+hearing\s+on|again\s+on)?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/i);
    if (mList) {
      const parsed = parseDateDmyToIso(mList[1]);
      if (parsed) {
        hasDirections = true;
        deadlineDate = parsed;
        dirParts.push(`List / take up the case on ${mList[1]}.`);
      }
    }

    const mDur = body.match(/(?:within|after|period\s+of|returnable\s+(?:within|in)|time\s+of)\s+([a-zA-Z0-9]+)\s+(weeks?|days?|months?)/i);
    if (mDur) {
      const numMap = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
      const rawN = mDur[1].toLowerCase();
      const unit = mDur[2].toLowerCase();
      const nVal = /^\d+$/.test(rawN) ? parseInt(rawN, 10) : numMap[rawN];
      const baseStr = orderDateStr || meta.orderDate;
      if (nVal && baseStr) {
        const baseClean = String(baseStr).split('T')[0].trim();
        const bm = baseClean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        const base = bm ? new Date(Number(bm[1]), Number(bm[2]) - 1, Number(bm[3])) : new Date(`${baseClean}T00:00:00`);
        if (!isNaN(base.getTime())) {
          const comp = new Date(base.getFullYear(), base.getMonth(), base.getDate());
          if (unit.startsWith('month')) comp.setMonth(comp.getMonth() + nVal);
          else if (unit.startsWith('week')) comp.setDate(comp.getDate() + nVal * 7);
          else comp.setDate(comp.getDate() + nVal);
          const iso = getLocalYmd(comp);
          if (!deadlineDate) deadlineDate = iso;
          hasDirections = true;
          dirParts.push(`Compliance directed within ${rawN} ${unit} (by ${formatDisplayDate(iso)}).`);
        }
      }
    }

    const checks = [
      [/\breconstruct(?:ed)?\s+paperbook/i, 'Heard on reconstructed paperbooks', false],
      [/\bcall\s+for\s+(?:the\s+)?(?:lower\s+court\s+records?|l\.?c\.?r\.?)\b/i, 'Call for Lower Court Records (LCR)', true],
      [/\bissue\s+(?:appeal\s+|show[- ]?cause\s+)?notice/i, 'Issue notice to respondent(s)', true],
      [/\b(?:talbana|requisites|registered\s+cover)\b/i, 'File requisites / talbana / registered cover', true],
      [/\bfile\s+(?:counter\s+affidavit|supplementary\s+affidavit|rejoinder|written\s+statement|reply)\b/i, 'File affidavit / reply', true],
      [/\b(?:deficit\s+court\s+fee|remove\s+(?:the\s+)?defects?|stamp\s+report)\b/i, 'Remove defects / comply with stamp report', true],
      [/\bsubstitut(?:e|ion)\b/i, 'Substitution / legal heirs steps directed', true],
      [/\b(?:interim\s+order|stay(?:ed)?|status\s+quo)\b/i, 'Interim stay / status quo order passed', true]
    ];

    const actions = [];
    checks.forEach(([re, label, reqAction]) => {
      if (re.test(body)) {
        actions.push(label);
        if (reqAction) {
          hasDirections = true;
          dirParts.push(`${label}.`);
        }
      }
    });

    const mOp = body.match(/(?:ORAL\s+ORDER|JUDGMENT(?:\s+AND\s+ORDER)?|C\.A\.V\.\s+JUDGMENT|\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b)\s*\n([\s\S]+)/i);
    const opSrc = mOp ? mOp[1] : body;
    const opLines = opSrc.split('\n')
      .map(l => l.replace(/\s+/g, ' ').trim())
      .filter(l => l.length >= 8 &&
        !/^[=\-_./\s]+$/.test(l) &&
        !/^(CORAM|ORAL\s+ORDER|JUDGMENT|IN\s+THE\s+HIGH\s+COURT|Patna\s+High\s+Court|\(.*,\s*J\.?\)|[A-Za-z]+\/-|\d{1,2}[-./]\d{1,2}[-./]\d{4}|\d+\/\d+|\d+|U)$/i.test(l) &&
        !/\b(FIRST\s+APPEAL|CNR\s+No\.|For\s+the\s+(Appellant|Respondent))\b/i.test(l)
      );

    let summary = 'Court order passed and recorded on proceedings.';
    const opText = opLines.join(' ');
    if (opText) {
      const sentences = opText.split(/(?<=[a-zA-Z)]{2}[.!?])\s+/);
      summary = sentences.slice(0, 3).join(' ').slice(0, 420).trim();
    } else if (actions.length) {
      summary = `${actions.join('; ')}.`;
    }

    return {
      gemini_summary: summary,
      has_directions: hasDirections,
      directions: Array.from(new Set(dirParts)).join(' ').trim(),
      deadline_date: deadlineDate,
      coram: meta.coram,
      engine: 'Legal Rule Analyzer'
    };
  }

  async function renderPdfPagesAsBase64(arrayBuffer, maxPages = 6) {
    const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    if (!lib) return [];
    if (!lib.GlobalWorkerOptions.workerSrc) {
      lib.GlobalWorkerOptions.workerSrc = '../shared/pdf.worker.min.js';
    }
    const pdf = await lib.getDocument({ data: arrayBuffer }).promise;
    const count = Math.min(pdf.numPages || 1, maxPages);
    const images = [];
    for (let i = 1; i <= count; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL('image/png');
      const b64 = dataUrl.split(',')[1];
      if (b64) images.push(b64);
    }
    return images;
  }

  function extractFirstJsonObject(rawText) {
    const cleaned = String(rawText || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(cleaned);
    } catch (_) {}
    const start = cleaned.indexOf('{');
    if (start === -1) throw new Error('No JSON object in Gemini response');
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            return JSON.parse(cleaned.slice(start, i + 1));
          }
        }
      }
    }
    throw new Error('Malformed JSON object in Gemini response');
  }

  async function callGeminiOrderAnalysis(apiKey, parts) {
    const models = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    let lastError = 'Unknown error';

    for (const model of models) {
      try {
        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json'
            }
          })
        });
        if (!resp.ok) {
          let apiMsg = `HTTP ${resp.status}`;
          try {
            const errBody = await resp.json();
            if (errBody?.error?.message) apiMsg = `HTTP ${resp.status}: ${errBody.error.message}`;
          } catch (_) {}
          lastError = apiMsg;
          console.warn(`Gemini ${model} failed: ${apiMsg}`);
          continue;
        }
        const data = await resp.json();
        const candidateParts = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text);
        const rawText = candidateParts.map(p => p.text).join('').trim();
        if (!rawText) {
          const finishReason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason || 'Empty response';
          lastError = String(finishReason);
          console.warn(`Gemini ${model} returned empty text (${lastError})`);
          continue;
        }
        const parsed = extractFirstJsonObject(rawText);
        return { model, parsed };
      } catch (e) {
        lastError = e?.message || 'Network/parse error';
        console.warn(`Gemini ${model} error:`, e);
      }
    }

    throw new Error(lastError);
  }

  async function analyzeOrderTextInBrowser(text, orderDateStr, pdfArrayBuffer = null) {
    const apiKey = (localStorage.getItem('gemini_api_key') || '').trim();
    const meta = extractOrderMetadataFromText(text || '');
    const isScanned = !text || text.replace(/\s+/g, '').length < 80;

    if (isScanned) {
      if (!apiKey || !pdfArrayBuffer) {
        const res = parsePatnaOrderHeuristic(text || '', orderDateStr);
        if (!apiKey && pdfArrayBuffer) {
          res.gemini_summary = 'Scanned PDF image detected (no selectable text). Configure a Gemini API Key in Settings to run Multimodal OCR on scanned court orders.';
          res.engine = 'PDF OCR Needed';
        }
        return res;
      }

      const imageB64List = await renderPdfPagesAsBase64(pdfArrayBuffer, 6);
      if (imageB64List.length > 0) {
        const ocrPrompt = `You are a specialized legal clerk at the Patna High Court reading a scanned court order image.
Order Date: ${orderDateStr || meta.orderDate || 'Unknown'}

Read all printed or handwritten text in the attached page image(s) carefully and return ONLY a valid JSON object:
{
  "coram": "Name of Judge(s) / Bench from header or empty string",
  "case_key": "Normalized case key like FA/123/2024 if visible, else empty string",
  "order_number": "Order number if visible, else empty string",
  "summary": "Clear 2-3 sentence summary of what the court ordered or recorded.",
  "has_directions": true or false,
  "directions": "Exact directions issued by the Court (empty string if none).",
  "deadline_date": "YYYY-MM-DD deadline if stated or computable from order date, else null"
}`;
        const parts = [{ text: ocrPrompt }];
        imageB64List.forEach(b64 => {
          parts.push({ inline_data: { mime_type: 'image/png', data: b64 } });
        });

        try {
          const { model, parsed } = await callGeminiOrderAnalysis(apiKey, parts);
          return {
            gemini_summary: parsed.summary || 'Scanned order transcribed and summarized via Gemini Vision OCR.',
            has_directions: Boolean(parsed.has_directions),
            directions: parsed.directions || '',
            deadline_date: parsed.deadline_date || '',
            coram: parsed.coram || meta.coram,
            case_key: parsed.case_key || meta.caseKey,
            order_number: parsed.order_number || meta.orderNo,
            engine: `Gemini Vision OCR (${model})`
          };
        } catch (err) {
          showToast(`Gemini Vision OCR failed (${err.message.slice(0, 110)}) — used built-in parser.`, 'warning');
        }
      } else {
        showToast('Could not render PDF pages for scanned OCR.', 'warning');
      }
      return parsePatnaOrderHeuristic(text || '', orderDateStr);
    }

    if (!apiKey) {
      return parsePatnaOrderHeuristic(text, orderDateStr);
    }

    const focusedText = prepareOrderBody(text).slice(0, 14000);
    const prompt = `You are a specialized legal clerk analyzing a court order from the High Court of Judicature at Patna.
Order Date: ${orderDateStr || meta.orderDate || 'Unknown'}

Here is the text of the court order:
"""
${focusedText}
"""

Return ONLY a valid JSON object with:
1. "summary": Clear, professional 2-3 sentence summary of what the court ordered or recorded.
2. "has_directions": Boolean true if the court gave any directions, compliance instructions, scheduled next hearing, called for LCR/records, directed notice/talbana/filing/defect removal, or set conditions; false if disposed with no pending steps.
3. "directions": Exact directions issued by the Court (empty string if none).
4. "deadline_date": Deadline date in YYYY-MM-DD format if a specific date or duration (e.g. "within 4 weeks" calculated from Order Date) is stated; otherwise null.

Output JSON ONLY:`;

    try {
      const { model, parsed } = await callGeminiOrderAnalysis(apiKey, [{ text: prompt }]);
      return {
        gemini_summary: parsed.summary || 'Court order summarized by Gemini AI.',
        has_directions: Boolean(parsed.has_directions),
        directions: parsed.directions || '',
        deadline_date: parsed.deadline_date || '',
        coram: meta.coram,
        engine: `Gemini AI (${model})`
      };
    } catch (err) {
      showToast(`Gemini API call failed (${err.message.slice(0, 110)}) — used built-in High Court legal parser.`, 'warning');
      return parsePatnaOrderHeuristic(text, orderDateStr);
    }
  }

  function persistLocalUpdates() {
    try {
      localStorage.setItem('phc_case_updates_records', JSON.stringify(allUpdates));
    } catch (e) {}
  }

  async function reanalyzeExistingOrder(upd, triggerBtn) {
    if (!upd || !upd.pdf_filename) {
      showToast('No downloaded PDF attached to this update.', 'warning');
      return;
    }
    const origHtml = triggerBtn ? triggerBtn.innerHTML : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Analyzing PDF…';
    }

    try {
      const resp = await fetch(`orders_pdf/${encodeURIComponent(upd.pdf_filename)}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Could not fetch PDF (${resp.status})`);
      const buf = await resp.arrayBuffer();
      const text = await extractPdfTextFromArrayBuffer(buf);
      const analysis = await analyzeOrderTextInBrowser(text, upd.order_date, buf);

      upd.gemini_summary = analysis.gemini_summary;
      upd.has_directions = analysis.has_directions;
      upd.directions = analysis.directions;
      upd.deadline_date = analysis.deadline_date;
      if (analysis.coram) upd.coram = analysis.coram;
      upd.ai_engine = analysis.engine;
      upd.ai_analyzed_locally = true;

      persistLocalUpdates();
      if (window.PortalDB && typeof window.PortalDB.updateCaseUpdateStatus === 'function') {
        await window.PortalDB.updateCaseUpdateStatus(upd.id, upd.status || 'new', upd.compliance_id || null, {
          gemini_summary: upd.gemini_summary,
          has_directions: upd.has_directions,
          directions: upd.directions,
          deadline_date: upd.deadline_date,
          coram: upd.coram,
          ai_engine: upd.ai_engine,
          ai_analyzed_locally: true
        }).catch(() => {});
      }
      updateKPIs();
      renderFeed();
      if (String(analysis.engine || '').startsWith('Gemini')) {
        showToast(`Order analyzed via ${analysis.engine}!`, 'success');
      }
    } catch (err) {
      console.error('AI order re-analysis failed:', err);
      showToast(`AI Order analysis error: ${err.message}`, 'warning');
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.innerHTML = origHtml;
      }
    }
  }

  // ── Load Data ──────────────────────────────────────────────
  async function loadData() {
    try {
      if (window.PortalDB && typeof window.PortalDB.getCaseUpdates === 'function') {
        allUpdates = await window.PortalDB.getCaseUpdates();
      } else if (typeof CASE_UPDATES_DATA !== 'undefined') {
        allUpdates = [...CASE_UPDATES_DATA];
      }

      if (window.PortalDB && typeof window.PortalDB.getCompliances === 'function') {
        existingCompliances = await window.PortalDB.getCompliances();
      }
    } catch (e) {
      console.warn('Error loading case updates:', e);
      if (typeof CASE_UPDATES_DATA !== 'undefined') {
        allUpdates = [...CASE_UPDATES_DATA];
      }
    }

    // Backfill Dealing Assistant & Cross-reference existing compliances
    allUpdates.forEach(upd => {
      if (!upd.dealing_assistant) {
        upd.dealing_assistant = resolveAssistant(upd.case_no, upd.case_year);
      }
      if (upd.status !== 'reviewed' && (upd.update_type === 'order' || upd.update_type === 'judgment') && existingCompliances.length > 0) {
        const matchedComp = existingCompliances.find(c =>
          (!c.case_type || !upd.case_type || c.case_type === upd.case_type) &&
          String(c.case_no) === String(upd.case_no) &&
          String(c.case_year) === String(upd.case_year) &&
          (c.source_update_id
            ? String(c.source_update_id) === String(upd.id)
            : (upd.order_date && c.order_date === upd.order_date))
        );
        if (matchedComp) {
          upd.status = 'registered_in_compliance';
          upd.compliance_id = matchedComp.id;
        }
      }
    });

    updateKPIs();
    applyUrlFilters();
    renderFeed();
  }

  function applyUrlFilters() {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlFilter = params.get('filter');
      const urlAssistant = params.get('assistant');
      const urlSearch = params.get('search');

      const validFilters = ['all', 'orders', 'needs_compliance', 'documents', 'ao_filings', 'registered'];
      if (urlFilter && validFilters.includes(urlFilter)) {
        currentFilter = urlFilter;
        filterTabs.querySelectorAll('.tab-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.filter === urlFilter);
        });
      }
      if (urlAssistant && assistantFilter) {
        assistantFilter.value = urlAssistant;
      }
      if (urlSearch && searchInput) {
        searchInput.value = urlSearch;
        currentSearch = urlSearch.trim();
        clearSearchBtn.style.display = currentSearch ? 'block' : 'none';
      }
    } catch (e) {}
  }

  // ── Calculate KPIs ─────────────────────────────────────────
  function updateKPIs() {
    const activeUpdates = allUpdates.filter(u => u.status !== 'reviewed');
    const total = activeUpdates.length;
    const orders = activeUpdates.filter(u => u.update_type === 'order' || u.update_type === 'judgment').length;
    const pendingAction = activeUpdates.filter(u =>
      (u.update_type === 'order' || u.update_type === 'judgment') &&
      u.has_directions &&
      u.status !== 'registered_in_compliance'
    ).length;
    const docs = activeUpdates.filter(u => u.update_type === 'document').length;
    const aos = activeUpdates.filter(u => u.update_type === 'ao_filing').length;

    kpiTotalUpdates.textContent = total;
    kpiOrdersCount.textContent = orders;
    kpiPendingActionCount.textContent = pendingAction;
    kpiDocsCount.textContent = docs;
    kpiAoCount.textContent = aos;
  }

  function getFilteredUpdates() {
    const daFilter = (assistantFilter?.value || '').trim();

    return allUpdates.filter(u => {
      if (u.status === 'reviewed') return false;
      if (currentFilter === 'orders' && u.update_type !== 'order' && u.update_type !== 'judgment') return false;
      if (currentFilter === 'needs_compliance') {
        const needsAction = (u.update_type === 'order' || u.update_type === 'judgment') && u.has_directions && u.status !== 'registered_in_compliance';
        if (!needsAction) return false;
      }
      if (currentFilter === 'documents' && u.update_type !== 'document') return false;
      if (currentFilter === 'ao_filings' && u.update_type !== 'ao_filing') return false;
      if (currentFilter === 'registered' && u.status !== 'registered_in_compliance') return false;

      const da = (u.dealing_assistant || resolveAssistant(u.case_no, u.case_year) || '').trim();
      if (daFilter && da !== daFilter) return false;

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
  }

  // ── Render Feed ────────────────────────────────────────────
  function renderFeed() {
    updatesList.innerHTML = '';

    const activeTotal = allUpdates.filter(u => u.status !== 'reviewed').length;
    const filtered = getFilteredUpdates();

    feedCountPill.textContent = `Showing ${filtered.length} of ${activeTotal} updates`;

    if (filtered.length === 0) {
      emptyState.style.display = 'block';
      return;
    }
    emptyState.style.display = 'none';

    filtered.forEach(upd => {
      updatesList.appendChild(createUpdateCard(upd));
    });
  }

  async function markSingleUpdateReviewed(upd, triggerBtn) {
    if (!upd) return;
    if (triggerBtn) triggerBtn.disabled = true;
    upd.status = 'reviewed';
    persistLocalUpdates();
    updateKPIs();
    renderFeed();
    if (window.PortalDB && typeof window.PortalDB.updateCaseUpdateStatus === 'function') {
      try {
        await window.PortalDB.updateCaseUpdateStatus(upd.id, 'reviewed');
      } catch (err) {
        console.warn('Remote reviewed status sync failed:', err);
        showToast('Marked reviewed locally, but remote sync failed.', 'warning');
        return;
      }
    }
    showToast(`${upd.case_key || 'Update'} marked reviewed & removed.`, 'info');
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

    let tagText = 'UPDATE';
    let tagClass = 'update-type-tag';
    if (isOrder) { tagText = upd.update_type === 'order' ? 'Court Order' : 'Judgment'; tagClass += ' tag-order'; }
    else if (isDoc) { tagText = 'Document'; tagClass += ' tag-doc'; }
    else if (isAo) { tagText = 'AO Filing'; tagClass += ' tag-ao'; }

    let statusBadgeHtml = '';
    if (isRegistered) {
      statusBadgeHtml = `<span class="status-badge status-registered"><i class="fa-solid fa-circle-check"></i> Registered in Compliance</span>`;
    } else if (hasComplianceAction) {
      statusBadgeHtml = `<span class="status-badge" style="background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);"><i class="fa-solid fa-triangle-exclamation"></i> Action Required</span>`;
    } else if (upd.status === 'new') {
      statusBadgeHtml = `<span class="status-badge status-new">New</span>`;
    }

    let detailsGridHtml = '';
    if (isOrder) {
      const ordDate = upd.order_date || upd.judgment_date;
      const ordNo = upd.order_number || upd.judgment_number;
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">${upd.update_type === 'judgment' ? 'Judgment Number' : 'Order Number'}</div><div class="detail-item-val">${esc(ordNo || '—')}</div></div>
          <div><div class="detail-item-label">Order / Judgment Date</div><div class="detail-item-val">${esc(formatDisplayDate(ordDate))}</div></div>
          <div><div class="detail-item-label">Bench / Coram</div><div class="detail-item-val">${esc(upd.coram || 'Patna High Court')}</div></div>
          <div><div class="detail-item-label">Compliance Deadline</div><div class="detail-item-val" style="color:#fbbf24;">${upd.deadline_date ? esc(formatDisplayDate(upd.deadline_date)) : 'None Specified'}</div></div>
        </div>
      `;
    } else if (isDoc) {
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">Document Type</div><div class="detail-item-val">${esc(upd.doc_type || '—')}</div></div>
          <div><div class="detail-item-label">Letter No. &amp; Date</div><div class="detail-item-val">${esc(upd.letter_no || '—')} (${esc(formatDisplayDate(upd.letter_date))})</div></div>
          <div><div class="detail-item-label">Received From</div><div class="detail-item-val">${esc(upd.received_from || '—')}</div></div>
          <div><div class="detail-item-label">Receiving Date</div><div class="detail-item-val">${esc(formatDisplayDate(upd.receiving_date))}</div></div>
        </div>
      `;
    } else if (isAo) {
      detailsGridHtml = `
        <div class="details-grid">
          <div><div class="detail-item-label">AO Number</div><div class="detail-item-val">${esc(upd.ao_number || '—')}</div></div>
          <div><div class="detail-item-label">Filing Date</div><div class="detail-item-val">${esc(formatDisplayDate(upd.ao_filing_date))}</div></div>
          <div><div class="detail-item-label">Filed By</div><div class="detail-item-val">${esc(upd.filed_by || '—')}</div></div>
          <div><div class="detail-item-label">Name of Advocate</div><div class="detail-item-val">${esc(upd.advocate_name || '—')}</div></div>
        </div>
      `;
    }

    let aiSummaryHtml = '';
    if (isOrder && upd.gemini_summary) {
      let directionHighlightHtml = '';
      if (upd.has_directions && upd.directions) {
        directionHighlightHtml = `
          <div class="direction-highlight-box">
            <div class="direction-title">
              <span><i class="fa-solid fa-bullhorn"></i> Court Direction Identified:</span>
              ${upd.deadline_date ? `<span class="deadline-pill"><i class="fa-solid fa-calendar-check"></i> Deadline: ${esc(formatDisplayDate(upd.deadline_date))}</span>` : ''}
            </div>
            <div class="direction-content">
              "${esc(upd.directions)}"
            </div>
          </div>
        `;
      }

      aiSummaryHtml = `
        <div class="ai-summary-box">
          <div class="ai-header">
            <div class="ai-badge">
              <i class="fa-solid fa-wand-magic-sparkles"></i> ${esc(upd.ai_engine || 'Gemini AI Order Summary')}
            </div>
          </div>
          <div class="ai-text">
            ${esc(upd.gemini_summary)}
          </div>
          ${directionHighlightHtml}
        </div>
      `;
    }

    let actionsLeftHtml = '';
    if (isOrder) {
      if (!isRegistered) {
        actionsLeftHtml += `
          <button type="button" class="btn btn-sm btn-success register-compliance-btn" data-id="${esc(upd.id)}">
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
          <button type="button" class="btn btn-sm btn-secondary view-pdf-btn" data-pdf="${esc(upd.pdf_filename)}" data-title="${esc(upd.title)}">
            <i class="fa-solid fa-file-pdf" style="color:#ef4444;"></i> View Order PDF
          </button>
          <button type="button" class="btn btn-sm btn-ai reanalyze-ai-btn" title="Re-analyze this Order PDF using Gemini AI">
            <i class="fa-solid fa-wand-magic-sparkles"></i> AI Analyze
          </button>
        `;
      }
    }

    actionsLeftHtml += `
      <button type="button" class="btn btn-sm btn-secondary mark-reviewed-btn" title="Mark as reviewed and remove from feed">
        <i class="fa-solid fa-check"></i> Mark Reviewed
      </button>
    `;

    const fallbackUrl = typeof getCaseStatusUrl === 'function'
      ? getCaseStatusUrl(upd.case_type || 'FA', upd.case_no, upd.case_year)
      : '#';
    const caseStatusUrl = upd.order_url || (typeof CASE_STATUS_URLS !== 'undefined' && CASE_STATUS_URLS[upd.case_key]) || fallbackUrl || '#';
    const actionsRightHtml = `
      <a href="${esc(caseStatusUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary" title="Open Official High Court Status Page">
        <i class="fa-solid fa-arrow-up-right-from-square"></i> Case Status Page
      </a>
    `;

    const daName = upd.dealing_assistant || resolveAssistant(upd.case_no, upd.case_year);
    const assistantBadgeHtml = daName ? `
      <span class="assistant-pill" title="Dealing Assistant: ${esc(daName)}">
        <i class="fa-solid fa-user-tie"></i> ${esc(daName)}
      </span>
    ` : `
      <span class="assistant-pill unassigned" title="Dealing Assistant Not Assigned">
        <i class="fa-solid fa-user-slash"></i> Unassigned
      </span>
    `;

    card.innerHTML = `
      <div class="card-top-bar">
        <div class="case-badge-wrap">
          <span class="case-badge">${esc(upd.case_key || `${upd.case_code}/${upd.case_no}/${upd.case_year}`)}</span>
          ${assistantBadgeHtml}
          <span class="${tagClass}">${tagText}</span>
        </div>
        <div class="time-and-status">
          <span><i class="fa-regular fa-clock"></i> ${esc(formatRelativeDate(upd.detected_at))}</span>
          ${statusBadgeHtml}
        </div>
      </div>

      <div class="card-content">
        <div class="card-title">${esc(upd.title)}</div>
        <div class="parties-text">
          <strong>${esc(upd.appellant || 'Appellant')}</strong> vs. <strong>${esc(upd.respondent || 'Respondent')}</strong>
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

    const regBtn = card.querySelector('.register-compliance-btn');
    if (regBtn) {
      regBtn.addEventListener('click', () => openAssentModal(upd));
    }

    const pdfBtn = card.querySelector('.view-pdf-btn');
    if (pdfBtn) {
      pdfBtn.addEventListener('click', () => openPdfViewer(pdfBtn.dataset.pdf, pdfBtn.dataset.title, upd));
    }

    const aiBtn = card.querySelector('.reanalyze-ai-btn');
    if (aiBtn) {
      aiBtn.addEventListener('click', () => reanalyzeExistingOrder(upd, aiBtn));
    }

    const reviewBtn = card.querySelector('.mark-reviewed-btn');
    if (reviewBtn) {
      reviewBtn.addEventListener('click', () => markSingleUpdateReviewed(upd, reviewBtn));
    }

    return card;
  }

  // ── Assent Modal Logic ────────────────────────────────────
  function openAssentModal(upd) {
    assentUpdateId.value = upd.id;
    assentCaseType.value = upd.case_type || 'First Appeal';
    assentCaseBadge.textContent = upd.case_key || `${upd.case_code}/${upd.case_no}/${upd.case_year}`;
    const ordNo = upd.order_number || upd.judgment_number;
    const ordDate = upd.order_date || upd.judgment_date;
    assentOrderPill.textContent = ordNo ? `Order No. ${ordNo} dt. ${formatDisplayDate(ordDate)}` : `Update dt. ${formatDisplayDate(ordDate)}`;
    assentPartiesLine.textContent = `${upd.appellant || 'Appellant'} vs. ${upd.respondent || 'Respondent'}`;

    assentCaseNo.value = upd.case_no || '';
    assentCaseYear.value = upd.case_year || '';
    assentCaseNo.readOnly = Boolean(upd.case_no);
    assentCaseYear.readOnly = Boolean(upd.case_year);

    const resolvedAssistant = upd.dealing_assistant || resolveAssistant(upd.case_no, upd.case_year);
    assentAssistant.value = resolvedAssistant || 'General Dealing Section';
    if (assentAssistantBadge) {
      assentAssistantBadge.innerHTML = `<i class="fa-solid fa-user-tie"></i> ${esc(resolvedAssistant || 'Unassigned')}`;
    }
    assentAssistantHint.textContent = resolvedAssistant
      ? `Auto-resolved dealing assistant for Case No. ${upd.case_no}/${upd.case_year}`
      : 'Not assigned in register. Please specify.';

    assentOrderDate.value = ordDate || getLocalYmd();
    assentDeadline.value = upd.deadline_date || '';
    assentDirections.value = upd.directions || upd.gemini_summary || upd.details || '';

    const dirText = (`${upd.directions || ''} ${upd.gemini_summary || ''}`).toLowerCase();
    assentPriority.value = upd.has_directions ? 'Top Priority' : 'General';
    assentNature.value = dirText.includes('peremptory') ? 'Peremptory' : 'Non-peremptory';

    if (dirText.includes('lcr') || dirText.includes('lower court record')) {
      assentCategory.value = 'LCR Call';
    } else if (dirText.includes('direct notice')) {
      assentCategory.value = 'Direct Notice';
    } else if (dirText.includes('notice') || dirText.includes('show cause') || dirText.includes('talbana')) {
      assentCategory.value = 'Appeal/Showcause Notice';
    } else if (dirText.includes('communicate') || dirText.includes('transmit')) {
      assentCategory.value = dirText.includes('lower court') ? 'Communication with Lower Court' : 'Order communication';
    } else if (dirText.includes('registrar general') || dirText.includes('chief justice')) {
      assentCategory.value = 'RG/CJ permission';
    } else {
      assentCategory.value = 'Any other directions';
    }

    complianceAssentModal.classList.add('active');
  }

  function closeAssentModal() {
    complianceAssentModal.classList.remove('active');
    complianceAssentForm.reset();
  }

  closeAssentModalBtn.addEventListener('click', closeAssentModal);
  cancelAssentBtn.addEventListener('click', closeAssentModal);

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

    if ((upd && upd.status === 'registered_in_compliance') ||
        existingCompliances.some(c => c.source_update_id && String(c.source_update_id) === String(updateId))) {
      showToast('This court order is already registered in Compliance Module.', 'info');
      closeAssentModal();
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
      nature_of_compliance: assentNature.value,
      nature: assentNature.value,
      directions: assentDirections.value.trim(),
      source_update_id: updateId,
      status: 'pending'
    };

    const confirmBtn = document.getElementById('confirmAssentBtn');
    const origConfirmHtml = confirmBtn ? confirmBtn.innerHTML : '';
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Registering…';
    }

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

      if (createdComp) existingCompliances.push(createdComp);
      else existingCompliances.push({ ...payload, id: `comp_${Date.now()}` });

      if (upd) {
        upd.status = 'registered_in_compliance';
        upd.compliance_id = createdComp ? createdComp.id : `comp_${Date.now()}`;
        persistLocalUpdates();
      }

      closeAssentModal();
      showToast(`Order for ${payload.case_type} ${payload.case_no}/${payload.case_year} registered in Compliance Module!`, 'success');

      updateKPIs();
      renderFeed();
    } catch (err) {
      console.error('Failed to register in compliance module:', err);
      alert(`Error saving compliance order: ${err.message}`);
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = origConfirmHtml;
      }
    }
  });

  // ── PDF Viewer Modal ──────────────────────────────────────
  function openPdfViewer(pdfFilename, title, upd) {
    activePdfUpdate = upd;
    pdfViewerTitle.textContent = title || 'Court Order PDF';
    pdfViewerSubtitle.textContent = `${upd.case_key} • Order No. ${upd.order_number || upd.judgment_number || ''} dt. ${formatDisplayDate(upd.order_date || upd.judgment_date)}`;
    const encodedPdfUrl = `orders_pdf/${encodeURIComponent(pdfFilename)}`;
    pdfViewerMeta.innerHTML = `File: ${esc(pdfFilename)} • Bench: ${esc(upd.coram || 'Patna High Court')} &nbsp;<a href="${esc(encodedPdfUrl)}" target="_blank" rel="noopener noreferrer" style="color:#60a5fa;text-decoration:underline;">Open PDF in new tab</a>`;

    pdfViewerFrame.src = encodedPdfUrl;
    if (pdfAnalyzeAiBtn) {
      pdfAnalyzeAiBtn.style.display = upd && upd.pdf_filename ? 'inline-flex' : 'none';
    }
    pdfViewerModal.classList.add('active');
  }

  function closePdfViewer() {
    pdfViewerModal.classList.remove('active');
    pdfViewerFrame.src = 'about:blank';
    activePdfUpdate = null;
  }

  closePdfModalBtn.addEventListener('click', closePdfViewer);
  dismissPdfModalBtn.addEventListener('click', closePdfViewer);
  if (pdfAnalyzeAiBtn) {
    pdfAnalyzeAiBtn.addEventListener('click', async () => {
      if (activePdfUpdate) {
        await reanalyzeExistingOrder(activePdfUpdate, pdfAnalyzeAiBtn);
      }
    });
  }

  // ── Batch Analyze Last Order of All Cases & Export Highlighted Excel (.xlsx) ──
  const XLSX_CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[n] = c >>> 0;
    }
    return tbl;
  })();

  function crc32Bytes(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = XLSX_CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZipStoreBlob(entries, mimeType) {
    const encoder = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const ent of entries) {
      const nameBytes = encoder.encode(ent.name);
      const dataBytes = typeof ent.content === 'string' ? encoder.encode(ent.content) : ent.content;
      const crc = crc32Bytes(dataBytes);
      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lfh.set(nameBytes, 30);
      parts.push(lfh, dataBytes);

      const cdfh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdfh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cdfh.set(nameBytes, 46);
      central.push(cdfh);

      offset += lfh.length + dataBytes.length;
    }
    const centralLen = central.reduce((s, a) => s + a.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralLen, true);
    ev.setUint32(16, offset, true);
    return new Blob([...parts, ...central, eocd], { type: mimeType });
  }

  function escXml(str) {
    return String(str == null ? '' : str)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function colIndexToName(idx) {
    let n = idx + 1;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  function buildHighlightedXlsxBlob(sheets) {
    const sheetXml = (rows, colWidths) => {
      const colsXml = colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
      const rowsXml = rows.map((row, rIdx) => {
        const rowNum = rIdx + 1;
        const cellsXml = row.cells.map((cell, cIdx) => {
          const ref = `${colIndexToName(cIdx)}${rowNum}`;
          const styleId = cell.style || 0;
          if (typeof cell.value === 'number' && !isNaN(cell.value)) {
            return `<c r="${ref}" s="${styleId}"><v>${cell.value}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escXml(cell.value)}</t></is></c>`;
        }).join('');
        return `<row r="${rowNum}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}>${cellsXml}</row>`;
      }).join('');
      const lastCol = colIndexToName(Math.max(0, colWidths.length - 1));
      const lastRow = Math.max(1, rows.length);
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
        `<cols>${colsXml}</cols>` +
        `<sheetData>${rowsXml}</sheetData>` +
        `<autoFilter ref="A1:${lastCol}${lastRow}"/>` +
        `</worksheet>`;
    };

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="6">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;

    const entries = [
      {
        name: '[Content_Types].xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
          `</Types>`
      },
      {
        name: '_rels/.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>${sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
          `</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `</Relationships>`
      },
      { name: 'xl/styles.xml', content: stylesXml }
    ];

    sheets.forEach((s, i) => {
      entries.push({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        content: sheetXml(s.rows, s.colWidths)
      });
    });

    return buildZipStoreBlob(entries, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  function getLatestOrderPerCase() {
    const byCase = new Map();
    const orderItems = allUpdates.filter(u => u.update_type === 'order' || u.update_type === 'judgment');
    orderItems.forEach(u => {
      const cKey = u.case_key || `${u.case_code || 'FA'}/${u.case_no || ''}/${u.case_year || ''}`;
      const curDate = String(u.order_date || u.judgment_date || '').split('T')[0];
      const curNum = parseInt(String(u.order_number || u.judgment_number || '0').replace(/\D+/g, ''), 10) || 0;
      const prev = byCase.get(cKey);
      if (!prev) {
        byCase.set(cKey, u);
        return;
      }
      const prevDate = String(prev.order_date || prev.judgment_date || '').split('T')[0];
      const prevNum = parseInt(String(prev.order_number || prev.judgment_number || '0').replace(/\D+/g, ''), 10) || 0;
      if (curDate > prevDate || (curDate === prevDate && curNum > prevNum)) {
        byCase.set(cKey, u);
      }
    });
    return Array.from(byCase.values());
  }

  function buildExcelRowsForOrders(ordersList) {
    const headers = [
      'Sl. No.', 'Case Number', 'Dealing Assistant', 'Appellant', 'Respondent',
      'Order / Judgment No.', 'Order Date', 'Bench / Coram', 'Has Directions',
      'Court Directions', 'Compliance Deadline', 'AI Summary', 'AI Engine', 'Case Status URL'
    ];
    const headerRow = { height: 24, cells: headers.map(h => ({ value: h, style: 1 })) };
    const dataRows = ordersList.map((u, idx) => {
      const hasDeadline = Boolean(u.deadline_date && String(u.deadline_date).trim());
      const hasDir = Boolean(u.has_directions || (u.directions && String(u.directions).trim()));
      const baseStyle = hasDeadline ? 3 : (hasDir ? 5 : 0);
      const emphasisStyle = hasDeadline ? 2 : (hasDir ? 4 : 0);
      const daName = u.dealing_assistant || resolveAssistant(u.case_no, u.case_year) || 'Unassigned';
      const fallbackUrl = typeof getCaseStatusUrl === 'function'
        ? getCaseStatusUrl(u.case_type || 'FA', u.case_no, u.case_year)
        : 'https://patnahighcourt.gov.in/';
      const statusUrl = u.order_url || (typeof CASE_STATUS_URLS !== 'undefined' && CASE_STATUS_URLS[u.case_key]) || fallbackUrl;
      return {
        cells: [
          { value: idx + 1, style: baseStyle },
          { value: u.case_key || `${u.case_code || 'FA'}/${u.case_no}/${u.case_year}`, style: emphasisStyle },
          { value: daName, style: baseStyle },
          { value: u.appellant || '', style: baseStyle },
          { value: u.respondent || '', style: baseStyle },
          { value: u.order_number || u.judgment_number || '', style: baseStyle },
          { value: u.order_date || u.judgment_date || '', style: baseStyle },
          { value: u.coram || '', style: baseStyle },
          { value: hasDir ? 'YES' : 'NO', style: emphasisStyle },
          { value: u.directions || '', style: hasDir ? emphasisStyle : baseStyle },
          { value: u.deadline_date || '', style: hasDeadline ? 2 : baseStyle },
          { value: u.gemini_summary || u.details || '', style: baseStyle },
          { value: u.ai_engine || 'Legal Rule Analyzer', style: baseStyle },
          { value: statusUrl, style: baseStyle }
        ]
      };
    });
    return [headerRow, ...dataRows];
  }

  if (exportLastOrdersExcelBtn) {
    exportLastOrdersExcelBtn.addEventListener('click', async () => {
      const lastOrders = getLatestOrderPerCase();
      if (lastOrders.length === 0) {
        showToast('No court order records loaded in Case Updates yet.', 'warning');
        return;
      }

      const apiKey = (localStorage.getItem('gemini_api_key') || '').trim();
      if (!apiKey) {
        showToast('No Gemini API key configured — using Legal Rule Analyzer fallback for unanalyzed orders. Set key in Gemini AI Setup.', 'warning');
      }

      const origHtml = exportLastOrdersExcelBtn.innerHTML;
      exportLastOrdersExcelBtn.disabled = true;

      let geminiDone = 0;
      let fallbackDone = 0;
      try {
        const toAnalyze = lastOrders.filter(u =>
          u.pdf_filename && !String(u.ai_engine || '').startsWith('Gemini')
        );

        for (let i = 0; i < toAnalyze.length; i++) {
          const upd = toAnalyze[i];
          exportLastOrdersExcelBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Gemini ${i + 1}/${toAnalyze.length}…`;
          try {
            const resp = await fetch(`orders_pdf/${encodeURIComponent(upd.pdf_filename)}?t=${Date.now()}`, { cache: 'no-store' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const buf = await resp.arrayBuffer();
            const text = await extractPdfTextFromArrayBuffer(buf);
            const analysis = await analyzeOrderTextInBrowser(text, upd.order_date || upd.judgment_date, buf);

            upd.gemini_summary = analysis.gemini_summary;
            upd.has_directions = analysis.has_directions;
            upd.directions = analysis.directions;
            upd.deadline_date = analysis.deadline_date;
            if (analysis.coram) upd.coram = analysis.coram;
            upd.ai_engine = analysis.engine;
            upd.ai_analyzed_locally = true;

            if (String(analysis.engine || '').startsWith('Gemini')) geminiDone++;
            else fallbackDone++;

            if (window.PortalDB && typeof window.PortalDB.updateCaseUpdateStatus === 'function') {
              await window.PortalDB.updateCaseUpdateStatus(upd.id, upd.status || 'new', upd.compliance_id || null, {
                gemini_summary: upd.gemini_summary,
                has_directions: upd.has_directions,
                directions: upd.directions,
                deadline_date: upd.deadline_date,
                coram: upd.coram,
                ai_engine: upd.ai_engine,
                ai_analyzed_locally: true
              }).catch(() => {});
            }
          } catch (err) {
            fallbackDone++;
            console.warn(`Batch order analysis skipped for ${upd.case_key}:`, err);
          }
        }

        if (toAnalyze.length > 0) {
          persistLocalUpdates();
          updateKPIs();
          renderFeed();
        }

        const actionOnly = lastOrders
          .filter(u => u.has_directions || (u.directions && String(u.directions).trim()) || (u.deadline_date && String(u.deadline_date).trim()))
          .sort((a, b) => {
            const da = a.deadline_date || '9999-12-31';
            const db = b.deadline_date || '9999-12-31';
            return da.localeCompare(db);
          });

        const colWidths = [8, 16, 20, 26, 26, 16, 14, 28, 15, 42, 18, 52, 24, 38];
        const blob = buildHighlightedXlsxBlob([
          { name: 'Directions & Deadlines', colWidths, rows: buildExcelRowsForOrders(actionOnly) },
          { name: 'All Last Orders', colWidths, rows: buildExcelRowsForOrders(lastOrders) }
        ]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Patna_HC_Last_Orders_${getLocalYmd()}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        showToast(
          `Excel exported (${lastOrders.length} cases, ${actionOnly.length} with directions/deadlines${geminiDone ? `, ${geminiDone} via Gemini` : ''}${fallbackDone ? `, ${fallbackDone} rule fallback` : ''}).`,
          'success'
        );
      } finally {
        exportLastOrdersExcelBtn.disabled = false;
        exportLastOrdersExcelBtn.innerHTML = origHtml;
      }
    });
  }

  // ── Gemini API Key Setup ──────────────────────────────────
  function checkApiKeyStatus() {
    const savedKey = (localStorage.getItem('gemini_api_key') || '').trim();
    if (savedKey) {
      apiKeyStatusText.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--accent-green);"></i> Gemini API Key Configured (${esc(savedKey.substring(0, 7))}...) — Gemini AI Active`;
      apiKeyInput.value = savedKey;
    } else {
      apiKeyStatusText.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--primary-blue);"></i> High Court Legal Parser Fallback Active (Add a Gemini key to run Gemini AI first)`;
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
      showToast('Gemini API Key saved! Click "AI Analyze" or "Last Orders Excel" to analyze orders with Gemini first.', 'success');
    } else {
      localStorage.removeItem('gemini_api_key');
      showToast('Cleared custom API key. Using built-in legal parser fallback.', 'info');
    }
    checkApiKeyStatus();
    apiKeyModal.classList.remove('active');
  });

  // ── Cloud Status & Refresh Live Remote Updates ─────────────
  function getCurrentMeta() {
    if (typeof window !== 'undefined' && window.CASE_UPDATES_META) return window.CASE_UPDATES_META;
    if (typeof CASE_UPDATES_META !== 'undefined') return CASE_UPDATES_META;
    return null;
  }

  function renderCloudStatus() {
    const meta = getCurrentMeta();
    if (!meta) {
      if (cloudLastUpdatedText) {
        cloudLastUpdatedText.innerHTML = `<i class="fa-solid fa-clock-rotate-left" style="color:var(--accent-green);"></i> Cloud monitor configured`;
      }
      return;
    }

    const totalCases = (meta.total_cases || 0).toLocaleString('en-IN');
    const scannedCases = (meta.cases_scanned || 0).toLocaleString('en-IN');

    if (meta.last_updated_at) {
      const timeLabel = meta.last_updated_ist || formatRelativeDate(meta.last_updated_at);
      const dur = meta.duration_seconds ? ` in ${meta.duration_seconds}s` : '';
      if (liveSyncStatus) {
        liveSyncStatus.innerHTML = `<i class="fa-solid fa-circle-dot" style="color:var(--accent-green);"></i> Updated: ${esc(timeLabel)}`;
      }
      if (cloudLastUpdatedText) {
        const baselineLabel = meta.baseline_mode === 'rolling' ? 'Rolling baseline snapshots' : 'Baseline snapshots';
        cloudLastUpdatedText.innerHTML = `<i class="fa-solid fa-circle-check" style="color:var(--accent-green);"></i> <strong>Last Cloud Scan:</strong> ${esc(timeLabel)} &bull; <strong>${esc(scannedCases)} / ${esc(totalCases)}</strong> cases checked${esc(dur)} &bull; ${baselineLabel}: <strong>${esc((meta.snapshots_count || scannedCases).toLocaleString('en-IN'))}</strong> (Daily 08:00 IST)`;
      }
    } else {
      if (liveSyncStatus) {
        liveSyncStatus.innerHTML = `<i class="fa-solid fa-hourglass-half" style="color:#fbbf24;"></i> ${esc(meta.last_updated_ist || 'Awaiting First Run')}`;
      }
      if (cloudLastUpdatedText) {
        cloudLastUpdatedText.innerHTML = `<i class="fa-solid fa-hourglass-half" style="color:#fbbf24;"></i> <strong>Status:</strong> ${esc(meta.last_updated_ist || "Awaiting today's first cloud scan")} &bull; Mapped Database Cases: <strong>${esc(totalCases || '5,777')}</strong>`;
      }
    }
  }

  function extractJsonBlockFromJs(text, varName, openChar, closeChar) {
    const marker = new RegExp(`(?:const|let|var)\\s+${varName}\\s*=\\s*\\${openChar}`);
    const m = marker.exec(text);
    if (!m) return null;
    const start = m.index + m[0].length - 1;
    let depth = 0;
    let inString = false;
    let stringChar = '';
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === stringChar) inString = false;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') {
          inString = true;
          stringChar = ch;
        } else if (ch === openChar) {
          depth++;
        } else if (ch === closeChar) {
          depth--;
          if (depth === 0) {
            return JSON.parse(text.slice(start, i + 1));
          }
        }
      }
    }
    return null;
  }

  async function fetchFreshRemoteCaseUpdates(url) {
    const resp = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    return {
      data: extractJsonBlockFromJs(text, 'CASE_UPDATES_DATA', '[', ']'),
      meta: extractJsonBlockFromJs(text, 'CASE_UPDATES_META', '{', '}')
    };
  }

  async function fetchFreshRemoteArray(url, varName) {
    const resp = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    return extractJsonBlockFromJs(text, varName, '[', ']');
  }

  triggerScanBtn.addEventListener('click', async () => {
    triggerScanBtn.disabled = true;
    const origHtml = triggerScanBtn.innerHTML;
    triggerScanBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Syncing Remote Data…`;

    try {
      const [freshCaseRes, freshCompliances] = await Promise.all([
        fetchFreshRemoteCaseUpdates('../shared/case_updates_data.js').catch(() => null),
        fetchFreshRemoteArray('../shared/compliances_data.js', 'COMPLIANCES_DATA').catch(() => null)
      ]);

      const fetchedOk = Boolean(freshCaseRes || Array.isArray(freshCompliances));
      if (freshCaseRes && freshCaseRes.meta) {
        window.CASE_UPDATES_META = freshCaseRes.meta;
      }
      if (freshCaseRes && Array.isArray(freshCaseRes.data)) {
        window.CASE_UPDATES_DATA = freshCaseRes.data;
      }
      if (Array.isArray(freshCompliances)) {
        window.COMPLIANCES_DATA = freshCompliances;
      }

      renderCloudStatus();
      await loadData();
      if (fetchedOk) {
        showToast(`Synced remote status (${allUpdates.length} update${allUpdates.length === 1 ? '' : 's'}).`, 'success');
      } else {
        showToast('Could not fetch fresh remote status — showing cached/Supabase records.', 'warning');
      }
    } catch (err) {
      console.warn('Refresh error:', err);
      await loadData();
      renderCloudStatus();
      showToast('Loaded cached updates (remote fetch unavailable offline).', 'warning');
    } finally {
      triggerScanBtn.disabled = false;
      triggerScanBtn.innerHTML = origHtml;
    }
  });

  // ── Mark All Read ──────────────────────────────────────────
  markAllReadBtn.addEventListener('click', async () => {
    const visible = getFilteredUpdates();
    const toReview = visible.filter(u => currentFilter === 'registered' || u.status !== 'registered_in_compliance');
    if (toReview.length === 0) {
      showToast('No pending updates in the current view to mark reviewed.', 'info');
      return;
    }
    toReview.forEach(u => { u.status = 'reviewed'; });
    persistLocalUpdates();
    updateKPIs();
    renderFeed();
    if (window.PortalDB && typeof window.PortalDB.updateCaseUpdateStatus === 'function') {
      const results = await Promise.allSettled(toReview.map(u => window.PortalDB.updateCaseUpdateStatus(u.id, 'reviewed')));
      const failCount = results.filter(r => r.status === 'rejected').length;
      if (failCount > 0) {
        showToast(`${toReview.length - failCount} synced, ${failCount} failed to sync remotely.`, 'warning');
        return;
      }
    }
    showToast(`Marked ${toReview.length} update(s) as reviewed & removed.`, 'info');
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

  document.getElementById('cardTotalUpdates').addEventListener('click', () => setActiveTab('all'));
  document.getElementById('cardOrders').addEventListener('click', () => setActiveTab('orders'));
  document.getElementById('cardPendingAction').addEventListener('click', () => setActiveTab('needs_compliance'));
  document.getElementById('cardDocuments').addEventListener('click', () => setActiveTab('documents'));
  document.getElementById('cardAoFilings').addEventListener('click', () => setActiveTab('ao_filings'));

  function setActiveTab(filterName) {
    filterTabs.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.filter === filterName);
    });
    currentFilter = filterName;
    renderFeed();
  }

  // Initial load
  checkApiKeyStatus();
  renderCloudStatus();
  await loadData();
});
