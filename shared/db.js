/* ============================================================
   shared/db.js  —  Supabase Database Adapter
   Replaces all fetch('/api/...') calls across the portal.
   Usage: Include this script before any module script.
         All modules call window.PortalDB.* methods.
   ============================================================ */

(function () {
  const SUPA_URL = 'https://rbcrkmmlywvnkpqzexuh.supabase.co';
  const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJiY3JrbW1seXd2bmtwcXpleHVoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ4NjU4MDksImV4cCI6MjEwMDQ0MTgwOX0.2V5qdZXPSr8UCKWvRT0htUpIG6Hy7nm8Ruv2Eg-jpjY';

  const HEADERS = {
    'apikey':        SUPA_KEY,
    'Authorization': 'Bearer ' + SUPA_KEY,
    'Content-Type':  'application/json',
    'Prefer':        'return=representation'
  };

  function syncToLocalCasesCache(records) {
    try {
      const recs = Array.isArray(records) ? records : [records];
      const localStore = JSON.parse(localStorage.getItem('phc_local_cases_db') || '{}');
      recs.forEach(r => {
        if (!r) return;
        const cType = r.case_type || 'FA';
        const code = cType === 'First Appeal' ? 'FA' : cType;
        if (r.case_no && r.case_year) {
          const key = `${code}/${r.case_no}/${r.case_year}`;
          const dj = (r.data_json && typeof r.data_json === 'object') ? r.data_json : {};
          const existing = (typeof CASES_DB !== 'undefined' && CASES_DB[key]) || localStore[key] || {};
          const app = (r.appellant !== undefined ? r.appellant : dj.appellant) || existing.appellant || '';
          const resp = (r.respondent !== undefined ? r.respondent : dj.respondent) || existing.respondent || '';
          if (app || resp) {
            const val = { appellant: app, respondent: resp };
            localStore[key] = val;
            if (typeof CASES_DB !== 'undefined') {
              CASES_DB[key] = val;
            }
          }
          const statusUrl = r.case_status_url || dj.case_status_url;
          if (statusUrl && typeof window.registerCaseStatusUrl === 'function') {
            window.registerCaseStatusUrl(code, r.case_no, r.case_year, statusUrl);
          }
        }
      });
      localStorage.setItem('phc_local_cases_db', JSON.stringify(localStore));
    } catch(e) {
      console.warn('Local cases cache sync error:', e);
      try { localStorage.removeItem('phc_local_cases_db'); } catch(_) {}
    }
  }

  function mergeLocalCases() {
    try {
      const savedLocal = JSON.parse(localStorage.getItem('phc_local_cases_db') || '{}');
      if (typeof CASES_DB !== 'undefined') {
        let cleaned = false;
        for (const [k, v] of Object.entries(savedLocal)) {
          const existing = CASES_DB[k] || {};
          const app = (v && v.appellant) || existing.appellant || '';
          const resp = (v && v.respondent) || existing.respondent || '';
          if (app || resp) {
            CASES_DB[k] = { appellant: app, respondent: resp };
            if (!v || (!v.appellant && !v.respondent)) {
              delete savedLocal[k];
              cleaned = true;
            }
          } else {
            delete savedLocal[k];
            cleaned = true;
          }
        }
        if (cleaned) {
          localStorage.setItem('phc_local_cases_db', JSON.stringify(savedLocal));
        }
      }
    } catch(e) {
      console.warn('Clearing corrupted local cases cache:', e);
      try { localStorage.removeItem('phc_local_cases_db'); } catch(_) {}
    }
  }
  mergeLocalCases();
  if (typeof window !== 'undefined') {
    window.addEventListener('DOMContentLoaded', mergeLocalCases);
  }

  // ── Low-level helpers ───────────────────────────────────────

  const COMP_NOTICE_PREFIX = '__PHC_COMPLIANCE__:';
  const ORDER_COMM_PREFIX = '__PHC_ORDER_COMM__:';
  const CASE_UPD_PREFIX = '__PHC_CASE_UPDATE__:';
  const DISPATCH_STATUS_PREFIX = '__PHC_DISPATCH_STATUS__:';
  const DIRECT_NOTICE_EXTRA_PREFIX = '__PHC_DIRECT_EXTRA__:';
  const OFFICIAL_LETTER_EXTRA_PREFIX = '__PHC_LETTER_EXTRA__:';

  const ORDER_COMM_COLS = new Set([
    'in_appeal_type', 'in_case_no', 'in_case_year', 'in_appellant', 'in_respondent'
  ]);

  const OFFICIAL_LETTER_COLS = new Set([
    'letter_no', 'letter_date', 'sender_title', 'to_title', 'to_address',
    'subject_text', 'salutation', 'closing', 'signatory', 'body_html'
  ]);

  function getLocalYmd() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const CASE_RECORDS_COLS = new Set([
    'case_type', 'case_no', 'case_year', 'appellant', 'respondent',
    'lc_case_type', 'lc_case_no', 'lc_case_year', 'lc_court',
    'date_of_judgment', 'date_of_decree_award', 'date_of_filing_fa',
    'suit_value', 'appeal_value', 'record_room_bundle_no', 'dealing_assistant'
  ]);

  const LCR_CALL_COLS = new Set([
    'case_no', 'case_type', 'case_year', 'appeal_from', 'appeal_from_no',
    'appeal_from_year', 'court_of_the', 'arising_out_of', 'appellant',
    'respondent', 'recipient_title', 'recipient_address', 'custom_date'
  ]);

  const DIRECT_NOTICE_COLS = new Set([
    'caseNo', 'appealType', 'caseYear', 'arisingOutOf', 'arisingCourt',
    'connectedCase', 'connectedYear', 'connectedCourt', 'appellant',
    'respondent', 'advocateName', 'appearancePeriod',
    'dateDay', 'dateMonth', 'dateYear', 'recipients'
  ]);

  function splitByColumns(obj, allowedSet) {
    const row = {};
    const extra = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (k === 'id' || k === 'created_at' || k === 'saved_at') continue;
      if (allowedSet.has(k)) {
        row[k] = v;
      } else if (v !== undefined) {
        extra[k] = v;
      }
    }
    return { row, extra };
  }

  function isTableMissingError(err) {
    const msg = String((err && err.message) || err || '');
    return msg.includes('PGRST205') || msg.includes(' 404') || msg.includes(': 404');
  }

  function isColumnMissingError(err) {
    const msg = String((err && err.message) || err || '');
    return msg.includes('PGRST204') || msg.includes('42703') || msg.includes(' 400') || msg.includes('- 400');
  }

  async function sbPartitionGetAll(prefix, limit = 1000) {
    const prefixLike = encodeURIComponent(prefix + '*');
    const rows = await sbGet('notice_forms', `caseNo=like.${prefixLike}&limit=${limit}`);
    return rows.map(r => {
      const payload = (r.data && typeof r.data === 'object') ? r.data : {};
      const resolvedId = payload.id || String(r.caseNo || '').slice(prefix.length) || String(r.id);
      return {
        ...payload,
        id: resolvedId,
        created_at: payload.created_at || r.created_at,
        saved_at: payload.saved_at || payload.created_at || r.created_at
      };
    });
  }

  async function sbPartitionInsert(prefix, id, record) {
    return sbInsert('notice_forms', {
      caseNo: prefix + String(id),
      data: { ...record, id: String(id), __partition: prefix }
    });
  }

  async function sbPartitionUpsert(prefix, id, updates) {
    const nowIso = new Date().toISOString();
    const targetKey = prefix + String(id);
    const rows = await sbGet('notice_forms', `caseNo=eq.${encodeURIComponent(targetKey)}&limit=1`);
    if (rows.length > 0) {
      const row = rows[0];
      const base = (row.data && typeof row.data === 'object') ? row.data : {};
      const merged = { ...base, ...updates, id: String(id), updated_at: nowIso, __partition: prefix };
      await sbUpdate('notice_forms', { id: row.id }, { data: merged });
      return merged;
    }
    const created = { ...updates, id: String(id), created_at: nowIso, updated_at: nowIso, __partition: prefix };
    await sbInsert('notice_forms', { caseNo: targetKey, data: created });
    return created;
  }

  async function sbPartitionDelete(prefix, id) {
    return sbDelete('notice_forms', { caseNo: prefix + String(id) });
  }

  async function sbGet(table, params = '') {
    const r = await fetch(`${SUPA_URL}/rest/v1/${table}?order=id.desc${params ? '&' + params : ''}`, {
      headers: HEADERS
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      throw new Error(`GET ${table} failed: ${r.status}${errText ? ' — ' + errText : ''}`);
    }
    return r.json();
  }

  async function sbGetAll(table, params = '', pageSize = 1000, maxPages = 15) {
    const out = [];
    for (let page = 0; page < maxPages; page++) {
      const sep = params ? '&' + params : '';
      const rows = await sbGet(table, `limit=${pageSize}&offset=${page * pageSize}${sep}`);
      if (!Array.isArray(rows) || rows.length === 0) break;
      out.push(...rows);
      if (rows.length < pageSize) break;
    }
    return out;
  }

  async function sbInsert(table, body) {
    const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify(body)
    });
    if (!r.ok) {
      const err = await r.text();
      throw new Error(`INSERT ${table} failed: ${r.status} — ${err}`);
    }
    return r.json();
  }

  async function sbUpdate(table, match, body) {
    const qs = Object.entries(match).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');
    const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
      method: 'PATCH',
      headers: HEADERS,
      body: JSON.stringify(body)
    });
    if (!r.ok) {
        const err = await r.text();
        throw new Error(`UPDATE ${table} failed: ${r.status} - ${err}`);
    }
    return r.json();
  }

  async function sbDelete(table, match) {
    const qs = Object.entries(match).map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`).join('&');
    const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
      method: 'DELETE',
      headers: { ...HEADERS, 'Prefer': 'return=minimal' }
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      throw new Error(`DELETE ${table} failed: ${r.status}${errText ? ' — ' + errText : ''}`);
    }
    return true;
  }

  // ── Public API (mirrors old Python /api/* endpoints) ────────

  window.PortalDB = {

    // ── CASE RECORDS ─────────────────────────────────────────
    async getSingleCaseRecord(caseType, caseNo, caseYear) {
      if (!caseNo || !caseYear) return null;
      const r = await fetch(`${SUPA_URL}/rest/v1/case_records?case_type=eq.${encodeURIComponent(caseType)}&case_no=eq.${encodeURIComponent(caseNo)}&case_year=eq.${encodeURIComponent(caseYear)}&limit=1`, {
        headers: HEADERS
      });
      if (!r.ok) return null;
      const data = await r.json();
      return data.length > 0 ? data[0] : null;
    },

    async getCaseRecords(select = '*') {
      const all = [];
      let offset = 0;
      const limit = 1000;
      for (let guard = 0; guard < 50; guard++) {
        const r = await fetch(
          `${SUPA_URL}/rest/v1/case_records?select=${encodeURIComponent(select)}&order=id.desc&limit=${limit}&offset=${offset}`,
          { headers: { ...HEADERS, 'Prefer': 'count=exact' } }
        );
        if (r.status === 416) break;
        if (!r.ok) {
          throw new Error(`GET case_records failed: ${r.status}`);
        }
        const batch = await r.json();
        if (!Array.isArray(batch) || batch.length === 0) break;
        all.push(...batch);
        offset += batch.length;
        const total = parseInt(r.headers.get('Content-Range')?.split('/')[1] || '', 10);
        if (!isNaN(total) && offset >= total) break;
      }
      syncToLocalCasesCache(all);
      return all;
    },

    async getRecentCaseRecords(limit = 1000) {
      const r = await fetch(`${SUPA_URL}/rest/v1/case_records?select=case_type,case_no,case_year,appellant,respondent&order=created_at.desc&limit=${limit}`, {
        headers: HEADERS
      });
      if (!r.ok) return [];
      return r.json();
    },

    async insertCaseRecord(body) {
      const result = await sbInsert('case_records', {
        case_type:             body.case_type || 'First Appeal',
        case_no:               body.case_no   || '',
        case_year:             body.case_year || '',
        appellant:             body.appellant  || '',
        respondent:            body.respondent || '',
        lc_case_type:          body.lc_case_type || '',
        lc_case_no:            body.lc_case_no   || '',
        lc_case_year:          body.lc_case_year  || '',
        lc_court:              body.lc_court      || '',
        date_of_judgment:      body.date_of_judgment      || '',
        date_of_decree_award:  body.date_of_decree_award  || '',
        date_of_filing_fa:     body.date_of_filing_fa     || '',
        suit_value:            body.suit_value             || '',
        appeal_value:          body.appeal_value           || '',
        record_room_bundle_no: body.record_room_bundle_no  || '',
        dealing_assistant:     body.dealing_assistant       || '',
        data_json:             body
      });
      syncToLocalCasesCache(body);
      return result;
    },

    async bulkInsertCaseRecords(records, chunkSize = 150) {
      if (!records || records.length === 0) return [];
      const formattedRecords = records.map(body => ({
        case_type:             body.case_type || 'First Appeal',
        case_no:               body.case_no   || '',
        case_year:             body.case_year || '',
        appellant:             body.appellant  || '',
        respondent:            body.respondent || '',
        lc_case_type:          body.lc_case_type || '',
        lc_case_no:            body.lc_case_no   || '',
        lc_case_year:          body.lc_case_year  || '',
        lc_court:              body.lc_court      || '',
        date_of_judgment:      body.date_of_judgment      || '',
        date_of_decree_award:  body.date_of_decree_award  || '',
        date_of_filing_fa:     body.date_of_filing_fa     || '',
        suit_value:            body.suit_value             || '',
        appeal_value:          body.appeal_value           || '',
        record_room_bundle_no: body.record_room_bundle_no  || '',
        dealing_assistant:     body.dealing_assistant       || '',
        data_json:             body
      }));

      const results = [];
      let failedChunks = 0;
      let lastError = null;
      for (let i = 0; i < formattedRecords.length; i += chunkSize) {
        const chunk = formattedRecords.slice(i, i + chunkSize);
        try {
          const res = await sbInsert('case_records', chunk);
          if (Array.isArray(res)) results.push(...res);
        } catch (e) {
          failedChunks++;
          lastError = e;
          console.warn(`Bulk insert chunk failed (${i} to ${i + chunkSize}):`, e);
        }
      }
      if (results.length > 0) {
        syncToLocalCasesCache(records);
      }
      if (failedChunks > 0 && results.length === 0) {
        throw lastError || new Error('All bulk insert chunks failed.');
      }
      return results;
    },

    async updateCaseRecord(id, body) {
      const { id: _ignoreId, created_at: _ignoreCreated, saved_at: _ignoreSaved, data_json: incomingJson, ...cleanBody } = (body || {});
      const existingRows = await sbGet('case_records', `id=eq.${encodeURIComponent(id)}&select=data_json&limit=1`);
      if (!existingRows || existingRows.length === 0) {
        throw new Error(`Case record #${id} not found in remote database.`);
      }
      const existingDataJson = (existingRows[0].data_json && typeof existingRows[0].data_json === 'object')
        ? existingRows[0].data_json
        : {};

      const mergedDataJson = {
        ...existingDataJson,
        ...(incomingJson && typeof incomingJson === 'object' ? incomingJson : {}),
        ...cleanBody
      };
      delete mergedDataJson.id;
      delete mergedDataJson.data_json;

      const { row } = splitByColumns(cleanBody, CASE_RECORDS_COLS);
      const payload = {
        ...row,
        data_json: mergedDataJson
      };
      const res = await sbUpdate('case_records', { id }, payload);
      syncToLocalCasesCache(mergedDataJson);
      return res;
    },

    async syncMasterLowerCourtDetails(caseType, caseNo, caseYear, lcDetails) {
      if (!caseNo || !caseYear) return;
      try {
        const r = await fetch(`${SUPA_URL}/rest/v1/case_records?case_type=eq.${encodeURIComponent(caseType)}&case_no=eq.${encodeURIComponent(caseNo)}&case_year=eq.${encodeURIComponent(caseYear)}`, {
          headers: HEADERS
        });
        const data = await r.json();
        if (data && data.length > 0) {
          const record = data[0];
          const updateBody = {};
          let needsUpdate = false;
          
          if (!record.lc_court && lcDetails.lc_court) { updateBody.lc_court = lcDetails.lc_court; needsUpdate = true; }
          if (!record.lc_case_type && lcDetails.lc_case_type) { updateBody.lc_case_type = lcDetails.lc_case_type; needsUpdate = true; }
          if (!record.lc_case_no && lcDetails.lc_case_no) { updateBody.lc_case_no = lcDetails.lc_case_no; needsUpdate = true; }
          if (!record.lc_case_year && lcDetails.lc_case_year) { updateBody.lc_case_year = lcDetails.lc_case_year; needsUpdate = true; }
          if (!record.date_of_judgment && lcDetails.date_of_judgment) { updateBody.date_of_judgment = lcDetails.date_of_judgment; needsUpdate = true; }
          if (!record.date_of_decree_award && lcDetails.date_of_decree_award) { updateBody.date_of_decree_award = lcDetails.date_of_decree_award; needsUpdate = true; }
          
          if (needsUpdate) {
            await fetch(`${SUPA_URL}/rest/v1/case_records?id=eq.${record.id}`, {
              method: 'PATCH',
              headers: { ...HEADERS, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
              body: JSON.stringify(updateBody)
            });
            console.log('Master case record auto-synced with new LC details.');
          }
        }
      } catch (err) {
        console.warn('Auto-sync to master record failed:', err);
      }
    },


    async deleteCaseRecord(id) {
      return sbDelete('case_records', { id });
    },

    // ── LCR CALLS ────────────────────────────────────────────
    async getLcrCalls() {
      const [rows, statusRows] = await Promise.all([
        sbGetAll('lcr_calls', '', 1000, 10),
        sbPartitionGetAll(DISPATCH_STATUS_PREFIX + 'lcr_', 1000).catch(() => [])
      ]);
      const statusMap = new Map();
      (statusRows || []).forEach(s => {
        const rawId = String(s.target_id || s.id || '').replace(/^lcr_/, '');
        if (rawId) statusMap.set(rawId, s);
      });
      return rows.map(r => {
        const st = statusMap.get(String(r.id));
        const base = { ...(r.data_json || r), id: r.id, saved_at: r.created_at };
        if (st) {
          const { id: _sid, created_at: _sc, saved_at: _ss, updated_at: _su, __partition: _sp, target_type: _stt, target_id: _sti, ...extraFields } = st;
          return {
            ...extraFields,
            ...base,
            id: r.id,
            saved_at: r.created_at,
            lcr_status: st.lcr_status || base.lcr_status || 'pending',
            received_date: st.received_date || base.received_date || '',
            dispatch_remarks: st.remarks || base.dispatch_remarks || ''
          };
        }
        return base;
      });
    },

    async insertLcrCall(body) {
      const { row, extra } = splitByColumns(body, LCR_CALL_COLS);
      const res = await sbInsert('lcr_calls', row);
      const inserted = Array.isArray(res) ? res[0] : res;
      if (inserted && inserted.id != null && Object.keys(extra).length > 0) {
        await sbPartitionUpsert(DISPATCH_STATUS_PREFIX, 'lcr_' + String(inserted.id), {
          target_type: 'lcr',
          target_id: String(inserted.id),
          ...extra
        }).catch(err => console.warn('LCR extra metadata partition sync warning:', err));
      }
      return Array.isArray(res) ? res.map(r => ({ ...extra, ...r })) : { ...extra, ...res };
    },

    async updateLcrStatus(id, status, receivedDate = '', remarks = '') {
      const recDate = status === 'received' ? (receivedDate || getLocalYmd()) : '';
      let columnUpdated = false;
      try {
        await sbUpdate('lcr_calls', { id }, { lcr_status: status });
        columnUpdated = true;
      } catch (err) {
        if (!isColumnMissingError(err) && !isTableMissingError(err)) throw err;
      }
      const part = await sbPartitionUpsert(DISPATCH_STATUS_PREFIX, 'lcr_' + String(id), {
        target_type: 'lcr',
        target_id: String(id),
        lcr_status: status,
        received_date: recDate,
        remarks: remarks || ''
      });
      return columnUpdated ? { id, lcr_status: status, received_date: recDate, remarks: remarks || '' } : part;
    },

    async deleteLcrCall(id) {
      await sbDelete('lcr_calls', { id });
      sbPartitionDelete(DISPATCH_STATUS_PREFIX, 'lcr_' + String(id)).catch(() => {});
      return true;
    },

    async checkCaseExists(caseType, caseNo, caseYear) {
      const r = await fetch(`${SUPA_URL}/rest/v1/case_records?case_type=eq.${encodeURIComponent(caseType)}&case_no=eq.${encodeURIComponent(caseNo)}&case_year=eq.${encodeURIComponent(caseYear)}&select=id`, {
        headers: { ...HEADERS, 'Prefer': 'count=exact', 'Range': '0-0', 'Range-Unit': 'items' }
      });
      const count = parseInt(r.headers.get('Content-Range')?.split('/')[1] || '0', 10);
      return count > 0;
    },

    // ── NOTICE FORMS ─────────────────────────────────────────
    async getNoticeForms() {
      const rows = await sbGetAll('notice_forms', 'or=(caseNo.is.null,caseNo.not.like.__PHC_*)', 1000, 10);
      return rows
        .filter(r => !String(r.caseNo || '').startsWith('__PHC_'))
        .map(r => ({ ...(r.data || r.data_json || r), saved_at: r.created_at, id: r.id }));
    },

    async insertNoticeForm(body) {
      return sbInsert('notice_forms', { caseNo: body.caseNo || '', data: body });
    },

    async updateNoticeReturnStatus(id, status, returnedDate = '', remarks = '') {
      const rows = await sbGet('notice_forms', `id=eq.${encodeURIComponent(id)}&limit=1`);
      if (!rows.length) throw new Error(`Notice form #${id} not found`);
      const row = rows[0];
      const existingData = (row.data && typeof row.data === 'object') ? row.data : {};
      const nextData = {
        ...existingData,
        return_status: status,
        returned_date: status === 'returned' ? (returnedDate || getLocalYmd()) : '',
        return_remarks: remarks || existingData.return_remarks || ''
      };
      return sbUpdate('notice_forms', { id: row.id }, { data: nextData });
    },

    // ── DIRECT NOTICES ───────────────────────────────────────
    async getDirectNotices() {
      const [rows, extraRows] = await Promise.all([
        sbGetAll('direct_notices', '', 1000, 10),
        sbPartitionGetAll(DIRECT_NOTICE_EXTRA_PREFIX, 1000).catch(() => [])
      ]);
      const extraMap = new Map();
      (extraRows || []).forEach(ex => {
        if (ex && ex.id != null) extraMap.set(String(ex.id), ex);
      });
      return rows.map(r => {
        const ex = extraMap.get(String(r.id));
        const base = { ...(r.data_json || r), saved_at: r.created_at, id: r.id };
        if (ex) {
          const { id: _eid, created_at: _ec, saved_at: _es, updated_at: _eu, __partition: _ep, ...extraFields } = ex;
          return { ...extraFields, ...base, id: r.id, saved_at: r.created_at };
        }
        return base;
      });
    },

    async insertDirectNotice(body) {
      const { row, extra } = splitByColumns(body, DIRECT_NOTICE_COLS);
      const res = await sbInsert('direct_notices', row);
      const inserted = Array.isArray(res) ? res[0] : res;
      if (inserted && inserted.id != null && Object.keys(extra).length > 0) {
        await sbPartitionUpsert(DIRECT_NOTICE_EXTRA_PREFIX, String(inserted.id), extra)
          .catch(err => console.warn('Direct notice extra metadata partition sync warning:', err));
      }
      return Array.isArray(res) ? res.map(r => ({ ...extra, ...r })) : { ...extra, ...res };
    },

    async deleteDirectNotice(id) {
      await sbDelete('direct_notices', { id });
      sbPartitionDelete(DIRECT_NOTICE_EXTRA_PREFIX, String(id)).catch(() => {});
      return true;
    },

    // ── CAUSE LISTS ──────────────────────────────────────────
    async getCauseLists() {
      const rows = await sbGetAll('cause_lists', '', 500, 10);
      return rows.map(r => ({
        id:         r.id,
        date:       r.date || (r.header && r.header.date) || '',
        created_at: r.created_at,
        header:     r.header || r.header_json || {},
        cases:      r.cases || r.cases_json  || []
      }));
    },

    async insertCauseList(header, cases) {
      return sbInsert('cause_lists', { header: header, cases: cases, date: header.date || null });
    },

    async deleteCauseList(id) {
      return sbDelete('cause_lists', { id });
    },

    // ── FILE TRACKING (CONCURRENCY-SAFE MERGE) ───────────────
    async getFileTracking() {
      const rows = await sbGet('file_tracking_state', 'limit=1');
      return rows.length ? (rows[0].data || []) : [];
    },

    async saveFileTracking(data, deletedIds = [], touchedIds = null) {
      const existing = await sbGet('file_tracking_state', 'limit=1');
      const deletedSet = new Set((deletedIds || []).map(String));
      const touchedSet = touchedIds ? new Set(Array.from(touchedIds).map(String)) : null;

      if (existing.length > 0) {
        const remoteArr = Array.isArray(existing[0].data) ? existing[0].data : [];
        const mergedMap = new Map();
        remoteArr.forEach(item => {
          if (item && item.id != null && !deletedSet.has(String(item.id))) {
            mergedMap.set(String(item.id), item);
          }
        });
        (Array.isArray(data) ? data : []).forEach(item => {
          if (!item || item.id == null) return;
          const sid = String(item.id);
          if (deletedSet.has(sid)) return;
          const remoteExisting = mergedMap.get(sid);
          if (!remoteExisting) {
            mergedMap.set(sid, item);
          } else if (touchedSet) {
            // Only overwrite items explicitly added/edited/toggled in this client session
            if (touchedSet.has(sid)) mergedMap.set(sid, item);
          } else {
            const localTs = new Date(item.updated_at || item.timestamp || item.date || 0).getTime() || 0;
            const remoteTs = new Date(remoteExisting.updated_at || remoteExisting.timestamp || remoteExisting.date || 0).getTime() || 0;
            if (localTs >= remoteTs) mergedMap.set(sid, item);
          }
        });
        const merged = Array.from(mergedMap.values()).sort((a, b) => new Date(b.timestamp || b.date || 0) - new Date(a.timestamp || a.date || 0));
        await sbUpdate('file_tracking_state', { id: existing[0].id }, { data: merged });
        return merged;
      }
      const cleanInitial = (Array.isArray(data) ? data : [])
        .filter(item => item && item.id != null && !deletedSet.has(String(item.id)))
        .sort((a, b) => new Date(b.timestamp || b.date || 0) - new Date(a.timestamp || a.date || 0));
      await sbInsert('file_tracking_state', { data: cleanInitial });
      return cleanInitial;
    },

    // ── ORDER COMMUNICATIONS (REMOTE WITH AUTO-PARTITION) ────
    async getOrderCommunications() {
      try {
        const rows = await sbGetAll('order_communications', '', 500, 10);
        return rows.map(r => ({ ...(r.data_json || r), saved_at: r.created_at, id: r.id }));
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        return sbPartitionGetAll(ORDER_COMM_PREFIX, 1000);
      }
    },

    async insertOrderCommunication(body) {
      const { row } = splitByColumns(body, ORDER_COMM_COLS);
      try {
        return await sbInsert('order_communications', { ...row, data_json: body });
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        const id = body.id || ('oc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
        const rec = { ...body, id, saved_at: new Date().toISOString() };
        await sbPartitionInsert(ORDER_COMM_PREFIX, id, rec);
        return [rec];
      }
    },

    async deleteOrderCommunication(id) {
      try {
        return await sbDelete('order_communications', { id });
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        return sbPartitionDelete(ORDER_COMM_PREFIX, id);
      }
    },

    // ── ANALYTICS ────────────────────────────────────────────
    async getAnalytics() {
      let lcrRows = [], noticeRows = [], directRows = [], causeRows = [], trackRows = [], crCount = 0;
      try {
        const countPromise = fetch(
          `${SUPA_URL}/rest/v1/case_records?select=id`,
          { headers: { ...HEADERS, 'Prefer': 'count=exact', 'Range-Unit': 'items', 'Range': '0-0' } }
        ).then(r => parseInt(r.headers.get('Content-Range')?.split('/')[1] || '0', 10)).catch(() => 0);

        const results = await Promise.allSettled([
          sbGetAll('lcr_calls', '', 1000, 10),
          sbGetAll('notice_forms', 'or=(caseNo.is.null,caseNo.not.like.__PHC_*)', 1000, 10),
          sbGetAll('direct_notices', '', 1000, 10),
          sbGetAll('cause_lists', '', 500, 10),
          sbGet('file_tracking_state', 'limit=1'),
          countPromise
        ]);
        if (results[0].status === 'fulfilled') lcrRows = results[0].value;
        if (results[1].status === 'fulfilled') noticeRows = results[1].value;
        if (results[2].status === 'fulfilled') directRows = results[2].value;
        if (results[3].status === 'fulfilled') causeRows = results[3].value;
        if (results[4].status === 'fulfilled') trackRows = results[4].value;
        if (results[5].status === 'fulfilled') crCount = results[5].value;
      } catch (e) {
        console.warn('Analytics fetch error, using local data', e);
      }

      // Map safely resolving flattened or nested schemas
      const mapJson = rows => (rows || []).map(r => ({ ...(r.data_json || r.data || r), id: r.id, saved_at: r.created_at }));
      const pureNoticeRows = (noticeRows || []).filter(r => !String(r.caseNo || '').startsWith('__PHC_'));
      let compliances = [];
      try {
        compliances = await this.getCompliances();
      } catch (e) {
        console.warn('Analytics compliance fetch error:', e);
      }

      return {
        status:              'success',
        lcr_calls:           mapJson(lcrRows),
        notice_forms:        mapJson(pureNoticeRows),
        direct_notices:      mapJson(directRows),
        cause_lists:         causeRows.map(r => ({
          id: r.id,
          date: r.date || (r.header && r.header.date) || '',
          header: r.header || r.header_json || {},
          cases: r.cases || r.cases_json || [],
          saved_at: r.created_at
        })),
        file_tracking:       trackRows.length ? (trackRows[0].data || []) : [],
        compliances:         compliances || [],
        case_records:        [],   // don't load all 5k for analytics
        case_records_count:  crCount
      };
    },

    // ── COMPLIANCE RECORDS (100% REMOTE) ─────────────────────
    async getCompliances() {
      // Remove any legacy localStorage compliance cache so local stale records never leak into UI
      try { localStorage.removeItem('phc_compliance_records'); } catch (e) {}

      let remote = [];
      try {
        const rows = await sbGetAll('compliances', '', 1000, 10);
        remote = rows.map(r => ({ ...(r.data_json || r), id: r.id, created_at: r.created_at }));
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        // Fallback remote partition in existing live Supabase notice_forms table
        const prefixLike = encodeURIComponent(COMP_NOTICE_PREFIX + '*');
        const rows = await sbGetAll('notice_forms', `caseNo=like.${prefixLike}`, 1000, 10);
        remote = rows.map(r => {
          const payload = (r.data && typeof r.data === 'object') ? r.data : {};
          const resolvedId = payload.id || String(r.caseNo || '').slice(COMP_NOTICE_PREFIX.length) || String(r.id);
          return {
            ...payload,
            id: resolvedId,
            created_at: payload.created_at || r.created_at
          };
        });
      }

      // Include remote repo compliances only if non-empty
      const staticCompliances = (typeof COMPLIANCES_DATA !== 'undefined' && Array.isArray(COMPLIANCES_DATA))
        ? COMPLIANCES_DATA
        : [];

      const map = new Map();
      staticCompliances.forEach(item => map.set(String(item.id), { ...item }));
      remote.forEach(item => {
        const key = String(item.id);
        const existing = map.get(key);
        if (!existing) {
          // If baseline min_date is set, ignore orphaned pre-baseline remote rows (unless manually uploaded upd_*)
          const minDate = remoteMeta && remoteMeta.min_date ? String(remoteMeta.min_date) : '';
          const detDate = String(item.date_detected || item.detected_at || '').slice(0, 10);
          if (minDate && detDate && /^\d{4}-\d{2}-\d{2}$/.test(detDate) && detDate < minDate && !String(key).startsWith('upd_')) {
            return;
          }
          map.set(key, item);
        } else {
          // Preserve rich static/local metadata and only apply non-empty remote fields & status overrides
          const cleanRemote = {};
          for (const [rk, rv] of Object.entries(item)) {
            if (rv !== undefined && rv !== null && rv !== '') cleanRemote[rk] = rv;
          }
          map.set(key, {
            ...existing,
            ...cleanRemote,
            dealing_assistant: existing.dealing_assistant || cleanRemote.dealing_assistant || '',
            status: item.status || existing.status,
            compliance_id: item.compliance_id || existing.compliance_id || null
          });
        }
      });

      const merged = Array.from(map.values()).sort((a, b) => new Date(b.created_at || b.order_date || 0) - new Date(a.created_at || a.order_date || 0));

      // 15-DAY COMPLETED PRUNING RULE:
      // Prune compliance records marked 'complied' > 15 days ago both from UI and remotely
      const now = new Date();
      const expiredIds = [];
      const lightRecords = merged.filter(r => {
        if (r.status === 'complied') {
          const compDateStr = r.compliance_date || r.completed_at;
          if (compDateStr) {
            const compDate = new Date(compDateStr);
            if (!isNaN(compDate.getTime())) {
              const diffDays = (now - compDate) / (1000 * 60 * 60 * 24);
              if (diffDays > 15) {
                expiredIds.push(r.id);
                return false;
              }
            }
          }
        }
        return true;
      });

      if (expiredIds.length > 0) {
        Promise.allSettled(expiredIds.map(id => this.deleteCompliance(id))).catch(() => {});
      }

      return lightRecords;
    },

    async insertCompliance(body) {
      try { localStorage.removeItem('phc_compliance_records'); } catch (e) {}
      const id = body.id || ('comp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
      const record = {
        ...body,
        id: id,
        created_at: body.created_at || new Date().toISOString(),
        status: body.status || 'pending'
      };

      try {
        const inserted = await sbInsert('compliances', {
          id: record.id,
          case_type: record.case_type || 'First Appeal',
          case_no: record.case_no || '',
          case_year: record.case_year || '',
          dealing_assistant: record.dealing_assistant || '',
          order_date: record.order_date || '',
          deadline: record.deadline || '',
          status: record.status || 'pending',
          directions: record.directions || '',
          data_json: record
        });
        const row = Array.isArray(inserted) ? inserted[0] : inserted;
        return row ? ({ ...(row.data_json || row), id: row.id || record.id, created_at: row.created_at || record.created_at }) : record;
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        await sbInsert('notice_forms', {
          caseNo: COMP_NOTICE_PREFIX + record.id,
          data: { ...record, __record_type: 'compliance' }
        });
        return record;
      }
    },

    async updateCompliance(id, updates) {
      try { localStorage.removeItem('phc_compliance_records'); } catch (e) {}
      const nowIso = new Date().toISOString();
      const finalUpdates = { ...updates, updated_at: nowIso };
      if (finalUpdates.status === 'complied') {
        finalUpdates.compliance_date = finalUpdates.compliance_date || getLocalYmd();
        finalUpdates.completed_at = finalUpdates.completed_at || nowIso;
      }

      try {
        const existingRows = await sbGet('compliances', `id=eq.${encodeURIComponent(id)}&limit=1`);
        const base = (existingRows.length > 0) ? (existingRows[0].data_json || existingRows[0]) : {};
        const merged = { ...base, ...finalUpdates, id: String(id) };
        await sbUpdate('compliances', { id }, {
          ...(finalUpdates.case_type !== undefined ? { case_type: finalUpdates.case_type } : {}),
          ...(finalUpdates.case_no !== undefined ? { case_no: finalUpdates.case_no } : {}),
          ...(finalUpdates.case_year !== undefined ? { case_year: finalUpdates.case_year } : {}),
          ...(finalUpdates.dealing_assistant !== undefined ? { dealing_assistant: finalUpdates.dealing_assistant } : {}),
          ...(finalUpdates.order_date !== undefined ? { order_date: finalUpdates.order_date } : {}),
          ...(finalUpdates.deadline !== undefined ? { deadline: finalUpdates.deadline } : {}),
          ...(finalUpdates.directions !== undefined ? { directions: finalUpdates.directions } : {}),
          ...(finalUpdates.compliance_date !== undefined ? { compliance_date: finalUpdates.compliance_date } : {}),
          ...(finalUpdates.compliance_remarks !== undefined ? { compliance_remarks: finalUpdates.compliance_remarks } : {}),
          ...(finalUpdates.status ? { status: finalUpdates.status } : {}),
          data_json: merged
        });
        return merged;
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        const targetKey = COMP_NOTICE_PREFIX + String(id);
        const rows = await sbGet('notice_forms', `caseNo=eq.${encodeURIComponent(targetKey)}&limit=1`);
        if (rows.length > 0) {
          const row = rows[0];
          const base = (row.data && typeof row.data === 'object') ? row.data : {};
          const merged = { ...base, ...finalUpdates, id: String(id), __record_type: 'compliance' };
          await sbUpdate('notice_forms', { id: row.id }, { data: merged });
          return merged;
        }
        const created = { ...finalUpdates, id: String(id), created_at: nowIso, __record_type: 'compliance' };
        await sbInsert('notice_forms', { caseNo: targetKey, data: created });
        return created;
      }
    },

    async deleteCompliance(id) {
      try { localStorage.removeItem('phc_compliance_records'); } catch (e) {}
      try {
        await sbDelete('compliances', { id });
      } catch (e) {
        if (!isTableMissingError(e)) throw e;
        await sbDelete('notice_forms', { caseNo: COMP_NOTICE_PREFIX + String(id) });
      }
      return true;
    },

    // ── OFFICIAL LETTERS ─────────────────────────────────────
    async getOfficialLetters() {
      const [rows, extraRows] = await Promise.all([
        sbGetAll('official_letters', '', 500, 10),
        sbPartitionGetAll(OFFICIAL_LETTER_EXTRA_PREFIX, 1000).catch(() => [])
      ]);
      const extraMap = new Map();
      (extraRows || []).forEach(ex => {
        if (ex && ex.id != null) extraMap.set(String(ex.id), ex);
      });
      return rows.map(r => {
        const ex = extraMap.get(String(r.id));
        const base = {
          id:          r.id,
          letter_no:   r.letter_no   || '',
          letter_date: r.letter_date || '',
          sender_title:r.sender_title|| '',
          to_title:    r.to_title    || '',
          to_address:  r.to_address  || '',
          subject_text:r.subject_text|| '',
          salutation:  r.salutation  || '',
          closing:     r.closing     || '',
          signatory:   r.signatory   || '',
          body_html:   r.body_html   || '',
          saved_at:    r.created_at
        };
        if (ex) {
          const { id: _eid, created_at: _ec, saved_at: _es, updated_at: _eu, __partition: _ep, ...extraFields } = ex;
          return { ...extraFields, ...base, id: r.id, saved_at: r.created_at };
        }
        return base;
      });
    },

    async insertOfficialLetter(body) {
      const { row, extra } = splitByColumns(body, OFFICIAL_LETTER_COLS);
      const safeRow = {
        letter_no:    row.letter_no    || '',
        letter_date:  row.letter_date  || '',
        sender_title: row.sender_title || '',
        to_title:     row.to_title     || '',
        to_address:   row.to_address   || '',
        subject_text: row.subject_text || '',
        salutation:   row.salutation   || '',
        closing:      row.closing      || '',
        signatory:    row.signatory    || '',
        body_html:    row.body_html    || ''
      };
      const res = await sbInsert('official_letters', safeRow);
      const inserted = Array.isArray(res) ? res[0] : res;
      if (inserted && inserted.id != null && Object.keys(extra).length > 0) {
        await sbPartitionUpsert(OFFICIAL_LETTER_EXTRA_PREFIX, String(inserted.id), extra)
          .catch(err => console.warn('Official letter extra metadata sync warning:', err));
      }
      return Array.isArray(res) ? res.map(r => ({ ...extra, ...r })) : { ...extra, ...res };
    },

    async deleteOfficialLetter(id) {
      await sbDelete('official_letters', { id });
      sbPartitionDelete(OFFICIAL_LETTER_EXTRA_PREFIX, String(id)).catch(() => {});
      return true;
    },

    // ── CASE UPDATES (REMOTE-FIRST SYNC) ─────────────────────
    async getCaseUpdates() {
      let remote = [];
      try {
        const rows = await sbGet('case_updates', 'limit=1000');
        remote = rows.map(r => ({ ...(r.data_json || r), id: r.id, created_at: r.created_at }));
      } catch (e) {
        if (isTableMissingError(e)) {
          try {
            remote = await sbPartitionGetAll(CASE_UPD_PREFIX, 1000);
          } catch (e2) {}
        }
      }
      const remoteMeta = (typeof window !== 'undefined' && window.CASE_UPDATES_META)
        ? window.CASE_UPDATES_META
        : (typeof CASE_UPDATES_META !== 'undefined' ? CASE_UPDATES_META : null);

      let local = [];
      try {
        local = JSON.parse(localStorage.getItem('phc_case_updates_records') || '[]');
        const savedEpoch = localStorage.getItem('phc_case_updates_epoch') || '';
        const targetEpoch = (remoteMeta && remoteMeta.baseline_epoch) ? String(remoteMeta.baseline_epoch) : '';
        if (targetEpoch && savedEpoch !== targetEpoch) {
          local = local.filter(item => item && item.ai_analyzed_locally === true);
          localStorage.setItem('phc_case_updates_records', JSON.stringify(local));
          localStorage.setItem('phc_case_updates_epoch', targetEpoch);
        }
      } catch (e) { local = []; }

      // Merge static updates from CASE_UPDATES_DATA if present
      let staticUpdates = [];
      if (typeof window !== 'undefined' && Array.isArray(window.CASE_UPDATES_DATA)) {
        staticUpdates = window.CASE_UPDATES_DATA;
      } else if (typeof CASE_UPDATES_DATA !== 'undefined' && Array.isArray(CASE_UPDATES_DATA)) {
        staticUpdates = CASE_UPDATES_DATA;
      }

      const map = new Map();
      local.forEach(item => map.set(String(item.id), { ...item }));
      staticUpdates.forEach(item => {
        const key = String(item.id);
        const existing = map.get(key);
        if (existing) {
          const mergedItem = {
            ...existing,
            ...item,
            dealing_assistant: item.dealing_assistant || existing.dealing_assistant || '',
            status: (existing.status === 'registered_in_compliance' || existing.status === 'reviewed')
              ? existing.status
              : (item.status || existing.status),
            compliance_id: existing.compliance_id || item.compliance_id || null
          };
          if (existing.ai_analyzed_locally) {
            mergedItem.gemini_summary = existing.gemini_summary;
            mergedItem.has_directions = existing.has_directions;
            mergedItem.directions = existing.directions;
            mergedItem.deadline_date = existing.deadline_date;
            mergedItem.coram = existing.coram || item.coram;
            mergedItem.ai_engine = existing.ai_engine;
            mergedItem.ai_analyzed_locally = true;
          }
          map.set(key, mergedItem);
        } else {
          map.set(key, { ...item });
        }
      });
      remote.forEach(item => {
        const key = String(item.id);
        const existing = map.get(key);
        if (!existing) {
          // If baseline min_date is set, ignore orphaned pre-baseline remote rows (unless manually uploaded upd_*)
          const minDate = remoteMeta && remoteMeta.min_date ? String(remoteMeta.min_date) : '';
          const detDate = String(item.date_detected || item.detected_at || '').slice(0, 10);
          if (minDate && detDate && /^\d{4}-\d{2}-\d{2}$/.test(detDate) && detDate < minDate && !String(key).startsWith('upd_')) {
            return;
          }
          map.set(key, item);
        } else {
          // Preserve rich static/local metadata and only apply non-empty remote fields & status overrides
          const cleanRemote = {};
          for (const [rk, rv] of Object.entries(item)) {
            if (rv !== undefined && rv !== null && rv !== '') cleanRemote[rk] = rv;
          }
          map.set(key, {
            ...existing,
            ...cleanRemote,
            dealing_assistant: existing.dealing_assistant || cleanRemote.dealing_assistant || '',
            status: item.status || existing.status,
            compliance_id: item.compliance_id || existing.compliance_id || null
          });
        }
      });

      const merged = Array.from(map.values()).sort((a,b) => {
        const da = new Date(b.detected_at || b.date_detected || b.created_at || 0);
        const db = new Date(a.detected_at || a.date_detected || a.created_at || 0);
        return da - db;
      });

      try {
        localStorage.setItem('phc_case_updates_records', JSON.stringify(merged));
      } catch(e) {}
      return merged;
    },

    async insertCaseUpdate(body) {
      const id = body.id || ('upd_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
      const record = {
        ...body,
        id: id,
        created_at: body.created_at || new Date().toISOString(),
        status: body.status || 'new'
      };
      try {
        const local = JSON.parse(localStorage.getItem('phc_case_updates_records') || '[]');
        local.unshift(record);
        localStorage.setItem('phc_case_updates_records', JSON.stringify(local));
      } catch(e) { console.warn('Local storage case update insert error:', e); }

      try {
        await sbInsert('case_updates', {
          id: record.id,
          case_type: record.case_type || 'First Appeal',
          case_no: record.case_no || '',
          case_year: record.case_year || '',
          update_type: record.update_type || '',
          title: record.title || '',
          details: record.details || '',
          status: record.status || 'new',
          data_json: record
        });
      } catch(e) {
        if (isTableMissingError(e)) {
          await sbPartitionInsert(CASE_UPD_PREFIX, record.id, record);
        } else {
          throw e;
        }
      }
      return record;
    },

    async updateCaseUpdateStatus(id, newStatus, complianceId = null, extraFields = null) {
      let updated = null;
      const patchObj = {
        status: newStatus,
        ...(complianceId ? { compliance_id: complianceId } : {}),
        ...(extraFields && typeof extraFields === 'object' ? extraFields : {}),
        updated_at: new Date().toISOString()
      };
      try {
        const local = JSON.parse(localStorage.getItem('phc_case_updates_records') || '[]');
        const idx = local.findIndex(r => String(r.id) === String(id));
        if (idx !== -1) {
          local[idx] = { ...local[idx], ...patchObj };
          updated = local[idx];
          localStorage.setItem('phc_case_updates_records', JSON.stringify(local));
        }
      } catch(e) { console.warn('Local storage case update patch error:', e); }

      try {
        const rows = await sbGet('case_updates', `id=eq.${encodeURIComponent(id)}&limit=1`);
        if (rows.length > 0) {
          const existingRemote = (rows[0].data_json && typeof rows[0].data_json === 'object') ? rows[0].data_json : {};
          const mergedRemote = { ...existingRemote, ...(updated || {}), ...patchObj, id: String(id) };
          await sbUpdate('case_updates', { id }, {
            status: newStatus,
            data_json: mergedRemote
          });
          updated = mergedRemote;
        } else {
          let staticFallback = null;
          const sData = (typeof window !== 'undefined' && Array.isArray(window.CASE_UPDATES_DATA))
            ? window.CASE_UPDATES_DATA
            : (typeof CASE_UPDATES_DATA !== 'undefined' && Array.isArray(CASE_UPDATES_DATA) ? CASE_UPDATES_DATA : []);
          if (sData.length) staticFallback = sData.find(x => String(x.id) === String(id)) || null;
          const mergedNew = { ...(staticFallback || {}), ...(updated || {}), id: String(id), ...patchObj };
          await sbInsert('case_updates', {
            id: String(id),
            case_type: mergedNew.case_type || 'First Appeal',
            case_no: mergedNew.case_no || '',
            case_year: mergedNew.case_year || '',
            update_type: mergedNew.update_type || 'order',
            title: mergedNew.title || '',
            details: mergedNew.details || '',
            status: newStatus,
            data_json: mergedNew
          });
          updated = mergedNew;
        }
      } catch(e) {
        if (isTableMissingError(e)) {
          let staticFallback = null;
          const sData = (typeof window !== 'undefined' && Array.isArray(window.CASE_UPDATES_DATA))
            ? window.CASE_UPDATES_DATA
            : (typeof CASE_UPDATES_DATA !== 'undefined' && Array.isArray(CASE_UPDATES_DATA) ? CASE_UPDATES_DATA : []);
          if (sData.length) staticFallback = sData.find(x => String(x.id) === String(id)) || null;
          updated = await sbPartitionUpsert(CASE_UPD_PREFIX, String(id), { ...(staticFallback || {}), ...(updated || {}), ...patchObj });
        } else {
          throw e;
        }
      }
      return updated || { id, ...patchObj };
    },

    async registerComplianceFromUpdate(updateId, compliancePayload) {
      const compRecord = await this.insertCompliance(compliancePayload);
      await this.updateCaseUpdateStatus(updateId, 'registered_in_compliance', compRecord.id);
      return compRecord;
    },

    syncLocalCases: mergeLocalCases,
    recordCaseLocally(caseType, caseNo, caseYear, appellant, respondent) {
      syncToLocalCasesCache({
        case_type: caseType,
        case_no: caseNo,
        case_year: caseYear,
        appellant: appellant,
        respondent: respondent
      });
    }

  };

  console.log('PortalDB (Supabase adapter) loaded ✓');
})();
