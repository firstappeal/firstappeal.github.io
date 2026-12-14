#!/usr/bin/env python3
"""
Patna High Court Daily Case Status Monitor & Gemini Order Analyzer
------------------------------------------------------------------
1. Loads mapped case status URLs from shared/case_urls.js.
2. Checks each case status page for:
   - New Documents Received (ctl00_MainContent_gvCD)
   - New AO Filings (ctl00_MainContent_gvAO)
   - New Orders / Judgments (ctl00_MainContent_gvOrders1 / gvJudgment1)
   - Hearing / Proceedings / Next Listing Date changes
3. Diff-checks against stored snapshots in scripts/case_status_snapshots.json.
4. For new Orders/Judgments:
   - Downloads the PDF using session postback.
   - Extracts text using PyMuPDF (fitz).
   - Passes text to Gemini (via google.generativeai or REST) to summarize,
     extract directions, and detect deadline dates.
   - Falls back to rule-based parser if no API key is provided.
5. Emits update events into:
   - shared/case_updates_data.js
   - scripts/case_updates_progress.json
   - Supabase (if available)
"""

import os
import sys
import re
import json
import time
import zlib
import glob
import shutil
import random
import base64
import argparse
import tempfile
from datetime import datetime, timedelta, timezone
import urllib.parse

try:
    import requests
    from bs4 import BeautifulSoup
    import fitz  # PyMuPDF
    import urllib3
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
except ImportError as e:
    print(f"Missing required dependency: {e}")
    sys.exit(1)

try:
    from lxml import html as lxml_html
    HAS_LXML = True
except ImportError:
    HAS_LXML = False

IST = timezone(timedelta(hours=5, minutes=30))
BASELINE_EPOCH = "2026-12-05T11:40:00+05:30"
BASELINE_MIN_DATE = "2026-12-05"

# Base Directories
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(SCRIPT_DIR)
SHARED_DIR = os.path.join(BASE_DIR, 'shared')
CASE_URLS_PATH = os.path.join(SHARED_DIR, 'case_urls.js')
CASES_DB_PATH = os.path.join(SHARED_DIR, 'cases_db.js')
SNAPSHOTS_PATH = os.path.join(SCRIPT_DIR, 'case_status_snapshots.json')
PROGRESS_PATH = os.path.join(SCRIPT_DIR, 'case_updates_progress.json')
OUTPUT_JS_PATH = os.path.join(SHARED_DIR, 'case_updates_data.js')
COMPLIANCES_JS_PATH = os.path.join(SHARED_DIR, 'compliances_data.js')
ASSISTANTS_DB_PATH = os.path.join(BASE_DIR, 'file_tracking', 'assistants_db.js')
PDF_DIR = os.path.join(BASE_DIR, 'case_updates', 'orders_pdf')
os.makedirs(PDF_DIR, exist_ok=True)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Referer": "https://patnahighcourt.gov.in/",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-User": "?1",
}

POST_HEADERS = {
    **HEADERS,
    "Origin": "https://patnahighcourt.gov.in",
    "Content-Type": "application/x-www-form-urlencoded",
}

def warmup_browser_session(session):
    """Visit the Patna High Court homepage once like a human user to establish session cookies."""
    try:
        home_headers = {**HEADERS, "Sec-Fetch-Site": "none"}
        home_headers.pop("Referer", None)
        resp = session.get("https://patnahighcourt.gov.in/", headers=home_headers, verify=False, timeout=(10, 20))
        if resp.status_code == 200:
            print(f"  [Browser Session] Warmed up homepage session (cookies: {len(session.cookies)}).")
            time.sleep(random.uniform(0.8, 1.5))
            return True
    except Exception as e:
        print(f"  [Browser Session] Homepage warmup warning: {e}")
    return False

def extract_js_json(text, var_name):
    """Extract a JSON object or array assigned to `var_name` using balanced brackets/braces."""
    m = re.search(rf'(?:const|let|var)\s+{re.escape(var_name)}\s*=\s*([{{\[])', text)
    if not m:
        return None
    start = m.start(1)
    open_ch = m.group(1)
    close_ch = '}' if open_ch == '{' else ']'
    depth = 0
    in_str = False
    str_ch = ''
    escaped = False
    for i in range(start, len(text)):
        ch = text[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == str_ch:
                in_str = False
        else:
            if ch in ('"', "'"):
                in_str = True
                str_ch = ch
            elif ch == open_ch:
                depth += 1
            elif ch == close_ch:
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start:i + 1])
                    except Exception:
                        return None
    return None

def atomic_write_text(path, content):
    """Atomically write UTF-8 text via temp file + os.replace."""
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, exist_ok=True)
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile('w', dir=parent, prefix='.tmp_', suffix='.tmp', delete=False, encoding='utf-8') as tf:
            tmp_path = tf.name
            tf.write(content)
            tf.flush()
            os.fsync(tf.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except Exception:
                pass
        raise

def atomic_write_json(path, obj, **dump_kwargs):
    atomic_write_text(path, json.dumps(obj, **dump_kwargs))

def load_case_urls():
    if not os.path.exists(CASE_URLS_PATH):
        return {}
    with open(CASE_URLS_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    parsed = extract_js_json(content, 'CASE_STATUS_URLS')
    if isinstance(parsed, dict):
        return parsed
    m = re.search(r'const CASE_STATUS_URLS = ({[\s\S]*?});', content)
    if not m:
        return {}
    entries = re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1))
    return dict(entries)

def load_cases_db():
    if not os.path.exists(CASES_DB_PATH):
        return {}
    with open(CASES_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    parsed = extract_js_json(content, 'CASES_DB')
    return parsed if isinstance(parsed, dict) else {}

def load_assistants_db():
    if not os.path.exists(ASSISTANTS_DB_PATH):
        return {}
    with open(ASSISTANTS_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    parsed = extract_js_json(content, 'ASSISTANTS_DB')
    if isinstance(parsed, dict):
        return parsed
    m = re.search(r'const ASSISTANTS_DB\s*=\s*({[\s\S]*?});', content)
    if not m:
        return {}
    entries = re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1))
    return dict(entries)

def load_snapshots():
    if os.path.exists(SNAPSHOTS_PATH):
        try:
            with open(SNAPSHOTS_PATH, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            return {}
    return {}

def save_snapshots(snapshots):
    atomic_write_json(SNAPSHOTS_PATH, snapshots, ensure_ascii=False, separators=(',', ':'))

def _get_supabase_config():
    """Return (base_url, headers) parsed from shared/db.js, or (None, None)."""
    db_js_path = os.path.join(SHARED_DIR, 'db.js')
    if not os.path.exists(db_js_path):
        return None, None
    try:
        db_js = open(db_js_path, 'r', encoding='utf-8').read()
        m_url = re.search(r"SUPA_URL\s*=\s*'([^']+)'", db_js)
        m_key = re.search(r"SUPA_KEY\s*=\s*'([^']+)'", db_js)
        if not (m_url and m_key):
            return None, None
        hdr = {'apikey': m_key.group(1), 'Authorization': 'Bearer ' + m_key.group(1)}
        return m_url.group(1), hdr
    except Exception:
        return None, None

def _fetch_remote_compliances():
    """Fetch compliance records from Supabase (compliances table, or notice_forms partition)."""
    supa_url, hdr = _get_supabase_config()
    if not supa_url:
        return [], None
    try:
        r = requests.get(f"{supa_url}/rest/v1/compliances?select=*&limit=1000", headers=hdr, timeout=10)
        if r.status_code == 200:
            recs = []
            for row in r.json():
                item = dict(row.get('data_json') or {}) if isinstance(row.get('data_json'), dict) else {}
                item.update({k: v for k, v in row.items() if k != 'data_json'})
                recs.append((item, 'compliances', row.get('id')))
            return recs, (supa_url, hdr)
        if r.status_code == 404:
            r2 = requests.get(
                f"{supa_url}/rest/v1/notice_forms?caseNo=like.__PHC_COMPLIANCE__:*&select=id,created_at,caseNo,data&limit=1000",
                headers=hdr,
                timeout=10
            )
            if r2.status_code == 200:
                recs = []
                for row in r2.json():
                    item = dict(row.get('data') or {}) if isinstance(row.get('data'), dict) else {}
                    recs.append((item, 'notice_forms', row.get('id')))
                return recs, (supa_url, hdr)
    except Exception:
        pass
    return [], (supa_url, hdr)

def fetch_supabase_extra_case_urls(existing_urls):
    """Merge any newly saved case_status_url entries from Supabase case_records not yet in case_urls.js."""
    merged = dict(existing_urls)
    try:
        supa_url, hdr = _get_supabase_config()
        if not supa_url:
            return merged
        r = requests.get(
            f"{supa_url}/rest/v1/case_records?select=case_type,case_no,case_year,data_json&order=id.desc&limit=500",
            headers=hdr,
            timeout=10
        )
        if r.status_code == 200:
            for row in r.json():
                cno = str(row.get('case_no') or '').strip()
                cyr = str(row.get('case_year') or '').strip()
                dj = row.get('data_json') or {}
                surl = dj.get('case_status_url') if isinstance(dj, dict) else ''
                if cno and cyr and surl and 'patnahighcourt.gov.in/CaseStatus/' in surl:
                    ctype = str(row.get('case_type') or 'First Appeal')
                    code = 'MA' if 'Misc' in ctype else ('SA' if 'Second' in ctype else 'FA')
                    key = f"{code}/{cno}/{cyr}"
                    if key not in merged:
                        merged[key] = surl
    except Exception:
        pass
    return merged

def filter_post_baseline_updates(updates, min_date=BASELINE_MIN_DATE):
    """Ensure legacy pre-baseline seed records are scrubbed from updates store."""
    kept = []
    for u in (updates or []):
        uid = str(u.get("id") or "")
        if min_date and uid.startswith("upd_fa227_1966_") and str(u.get("detected_at") or "") < min_date:
            continue
        det = str(u.get("detected_at") or "")
        if min_date and det and det < min_date:
            continue
        kept.append(u)
    return kept

def load_existing_updates(min_date=BASELINE_MIN_DATE):
    if os.path.exists(OUTPUT_JS_PATH):
        try:
            with open(OUTPUT_JS_PATH, 'r', encoding='utf-8') as f:
                text = f.read()
            parsed = extract_js_json(text, 'CASE_UPDATES_DATA')
            if isinstance(parsed, list):
                return filter_post_baseline_updates(parsed, min_date=min_date)
        except Exception:
            pass
    if os.path.exists(PROGRESS_PATH):
        try:
            with open(PROGRESS_PATH, 'r', encoding='utf-8') as f:
                return filter_post_baseline_updates(json.load(f), min_date=min_date)
        except Exception:
            pass
    return []

def save_updates(updates, meta=None, min_date=BASELINE_MIN_DATE):
    updates = filter_post_baseline_updates(updates, min_date=min_date)
    atomic_write_json(PROGRESS_PATH, updates, indent=2, ensure_ascii=False)

    if meta is None:
        existing_meta = {}
        if os.path.exists(OUTPUT_JS_PATH):
            try:
                with open(OUTPUT_JS_PATH, 'r', encoding='utf-8') as f:
                    parsed_meta = extract_js_json(f.read(), 'CASE_UPDATES_META')
                if isinstance(parsed_meta, dict):
                    existing_meta = parsed_meta
            except Exception:
                existing_meta = {}
        snap_count = len(load_snapshots())
        now_ist = datetime.now(IST)
        meta = {
            "baseline_epoch": existing_meta.get("baseline_epoch") or BASELINE_EPOCH,
            "baseline_mode": existing_meta.get("baseline_mode") or "rolling",
            "rolling_baseline_at": existing_meta.get("rolling_baseline_at") or now_ist.isoformat(),
            "last_updated_at": existing_meta.get("last_updated_at") or now_ist.isoformat(),
            "last_updated_ist": existing_meta.get("last_updated_ist") or now_ist.strftime("%d %b %Y, %I:%M %p IST"),
            "cases_scanned": existing_meta.get("cases_scanned") or snap_count,
            "total_cases": existing_meta.get("total_cases") or snap_count,
            "snapshots_count": existing_meta.get("snapshots_count") or snap_count,
            "new_updates_added": existing_meta.get("new_updates_added", 0),
            "total_updates": len(updates),
            "duration_seconds": existing_meta.get("duration_seconds", 0),
            "status": existing_meta.get("status") or "completed"
        }

    js_content = f"""/* ============================================================
   PATNA HIGH COURT CASE UPDATES MASTER STORE
   Auto-synced repository of case updates detected by the
   daily background case status monitoring process.
   ============================================================ */

const CASE_UPDATES_META = {json.dumps(meta, indent=2, ensure_ascii=False)};

const CASE_UPDATES_DATA = {json.dumps(updates, indent=2, ensure_ascii=False)};

if (typeof window !== 'undefined') {{
  window.CASE_UPDATES_META = CASE_UPDATES_META;
  window.CASE_UPDATES_DATA = CASE_UPDATES_DATA;
}}
if (typeof module !== 'undefined' && module.exports) {{
  module.exports = {{ CASE_UPDATES_META, CASE_UPDATES_DATA }};
}}
"""
    atomic_write_text(OUTPUT_JS_PATH, js_content)

def prune_completed_compliances(shared_compliances_path=COMPLIANCES_JS_PATH):
    """
    15-Day Auto-Pruning Rule:
    Prunes compliance records marked 'complied' > 15 days ago both in remote Supabase
    (compliances / notice_forms partition) and in court_portal/shared/compliances_data.js.
    """
    now = datetime.now(IST).replace(tzinfo=None)
    cutoff_days = 15
    pruned_count = 0

    def is_expired_complied(r):
        if r.get('status') != 'complied':
            return False
        c_date_str = r.get('compliance_date') or r.get('completed_at')
        if not c_date_str:
            return False
        try:
            c_date = datetime.strptime(str(c_date_str).split('T')[0], '%Y-%m-%d')
            return (now - c_date).total_seconds() > (cutoff_days * 86400)
        except Exception:
            return False

    # 1. Remote Supabase pruning
    remote_recs, supa_cfg = _fetch_remote_compliances()
    if supa_cfg and supa_cfg[0]:
        supa_url, hdr = supa_cfg
        for rec, table_name, row_id in remote_recs:
            if row_id is not None and is_expired_complied(rec):
                try:
                    del_r = requests.delete(f"{supa_url}/rest/v1/{table_name}?id=eq.{row_id}", headers=hdr, timeout=10)
                    if del_r.status_code in (200, 204):
                        pruned_count += 1
                except Exception:
                    pass

    # 2. Legacy shared/compliances_data.js maintenance
    if not os.path.exists(shared_compliances_path):
        return pruned_count
    try:
        with open(shared_compliances_path, 'r', encoding='utf-8') as f:
            content = f.read()
        records = extract_js_json(content, 'COMPLIANCES_DATA')
        if not isinstance(records, list):
            return pruned_count
    except Exception as e:
        print(f"Warning: could not parse compliances_data.js: {e}")
        return pruned_count

    kept = []
    file_pruned = 0

    for r in records:
        if is_expired_complied(r):
            file_pruned += 1
            pruned_count += 1
            continue
        kept.append(r)

    if file_pruned > 0:
        header = """/* ============================================================
   PATNA HIGH COURT COMPLIANCE MASTER REPOSITORY
   Remote cloud-backed store for active time-bound court order
   compliances (Supabase primary store + remote fallback).
   ============================================================ */

const COMPLIANCES_DATA = """
        footer = """;

if (typeof window !== 'undefined') {
  window.COMPLIANCES_DATA = COMPLIANCES_DATA;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { COMPLIANCES_DATA };
}
"""
        atomic_write_text(shared_compliances_path, header + json.dumps(kept, indent=2, ensure_ascii=False) + footer)

    if pruned_count > 0:
        print(f"[Remote Compliance Maintenance] Pruned {pruned_count} completed order(s) older than 15 days.")
    else:
        print(f"[Remote Compliance Maintenance] Checked {len(remote_recs) + len(records)} compliance record(s). All completed records are within 15-day retention window.")
    return pruned_count

def parse_date_dmy(raw):
    """Parses date string like '28-Oct-2026', '03-11-2026', '28/10/2026' into YYYY-MM-DD."""
    if not raw:
        return ""
    raw = raw.strip()
    month_names = {
        'jan': 1, 'feb': 2, 'mar': 3, 'apr': 4, 'may': 5, 'jun': 6,
        'jul': 7, 'aug': 8, 'sep': 9, 'oct': 10, 'nov': 11, 'dec': 12
    }

    def valid_ymd(y, m, d):
        try:
            datetime(y, m, d)
            return f"{y:04d}-{m:02d}-{d:02d}"
        except ValueError:
            return raw

    # 28-Oct-2026 or 28-October-2026
    m = re.match(r'^(\d{1,2})[-/ ]([A-Za-z]+)[-/ ](\d{4})$', raw)
    if m:
        day, mon_str, year = int(m.group(1)), m.group(2)[:3].lower(), int(m.group(3))
        if mon_str in month_names:
            return valid_ymd(year, month_names[mon_str], day)

    # 28-10-2026 or 28/10/2026
    m = re.match(r'^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$', raw)
    if m:
        d, mon, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        return valid_ymd(y, mon, d)

    # YYYY-MM-DD
    m = re.match(r'^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$', raw)
    if m:
        return valid_ymd(int(m.group(1)), int(m.group(2)), int(m.group(3)))

    return raw

def clean_ws(val):
    return re.sub(r'\s+', ' ', str(val or '')).strip()

def is_no_record_text(val):
    low = clean_ws(val).lower()
    return (not low) or ('no record' in low) or ('record not found' in low) or ('no data' in low)

TABLE_SLICE_RE = re.compile(
    r'<table[^>]*id=["\']ctl00_MainContent_(?:gvCD|gvAO|gvOrders1|gvJudgment1|gvProceedings)["\'][\s\S]*?</table>',
    re.IGNORECASE
)
VS_RE = re.compile(r'id=["\']__VIEWSTATE["\'][^>]*value=["\']([^"\']*)["\']', re.IGNORECASE)
EV_RE = re.compile(r'id=["\']__EVENTVALIDATION["\'][^>]*value=["\']([^"\']*)["\']', re.IGNORECASE)
VSG_RE = re.compile(r'id=["\']__VIEWSTATEGENERATOR["\'][^>]*value=["\']([^"\']*)["\']', re.IGNORECASE)

def _extract_tables_lxml(html_text):
    """Fast C-speed extraction of only the 5 case status GridView tables."""
    chunks = TABLE_SLICE_RE.findall(html_text)
    if not chunks:
        return {}
    wrapped = "<html><body>" + "".join(chunks) + "</body></html>"
    root = lxml_html.fromstring(wrapped)
    tables = {}
    for tbl in root.xpath('.//table[@id]'):
        tables[tbl.get('id')] = tbl
    return tables

def parse_status_page(html_text):
    """
    Parses a Patna High Court Case Status page HTML using fast targeted table slicing + lxml.
    Falls back to BeautifulSoup if lxml is unavailable.
    """
    vs_m = VS_RE.search(html_text)
    ev_m = EV_RE.search(html_text)
    vsg_m = VSG_RE.search(html_text)
    form_tokens = {
        "viewstate": vs_m.group(1) if vs_m else "",
        "eventvalidation": ev_m.group(1) if ev_m else "",
        "viewstategen": vsg_m.group(1) if vsg_m else ""
    }

    documents = []
    ao_filings = []
    orders = []
    judgments = []
    proceedings = []

    if HAS_LXML:
        tables = _extract_tables_lxml(html_text)

        doc_tbl = tables.get('ctl00_MainContent_gvCD')
        if doc_tbl is not None:
            for tr in doc_tbl.xpath('./tr | ./tbody/tr')[1:]:
                tds = [clean_ws(td.text_content()) for td in tr.xpath('./td')]
                if len(tds) >= 6:
                    doc_type, letter_no, letter_dt, recv_dt, recv_from, hc_ref = tds[:6]
                    if not is_no_record_text(doc_type):
                        documents.append({
                            "doc_type": doc_type,
                            "letter_no": letter_no,
                            "letter_date": parse_date_dmy(letter_dt),
                            "receiving_date": parse_date_dmy(recv_dt),
                            "received_from": recv_from,
                            "hc_ref_no": hc_ref,
                            "key": f"{hc_ref}_{recv_dt}_{doc_type}"
                        })

        ao_tbl = tables.get('ctl00_MainContent_gvAO')
        if ao_tbl is not None:
            for tr in ao_tbl.xpath('./tr | ./tbody/tr')[1:]:
                tds = [clean_ws(td.text_content()) for td in tr.xpath('./td')]
                if len(tds) >= 5:
                    ao_no, filing_dt, filed_by, adv_name, doc_type = tds[:5]
                    ao_no = ao_no.replace(' / ', '/').replace('/ ', '/').replace(' /', '/')
                    if not is_no_record_text(ao_no):
                        ao_filings.append({
                            "ao_number": ao_no,
                            "filing_date": parse_date_dmy(filing_dt),
                            "filed_by": filed_by,
                            "advocate_name": adv_name,
                            "document_type": doc_type,
                            "key": ao_no
                        })

        ord_tbl = tables.get('ctl00_MainContent_gvOrders1')
        if ord_tbl is not None:
            for tr in ord_tbl.xpath('./tr | ./tbody/tr')[1:]:
                tds = tr.xpath('./td')
                if len(tds) >= 6:
                    txts = [clean_ws(td.text_content()) for td in tds]
                    if not is_no_record_text(txts[0]):
                        btns = tr.xpath('.//input[@type="submit"]/@name')
                        btn_name = btns[0] if btns else ""
                        ord_dt = parse_date_dmy(txts[4]) if len(txts) > 4 else ""
                        orders.append({
                            "order_number": txts[0],
                            "case_number": txts[1] if len(txts) > 1 else "",
                            "petitioner": txts[2] if len(txts) > 2 else "",
                            "respondent": txts[3] if len(txts) > 3 else "",
                            "order_date": ord_dt,
                            "email_sent": txts[5] if len(txts) > 5 else "",
                            "button_name": btn_name,
                            "key": f"ord_{txts[0]}_{ord_dt}"
                        })

        jdg_tbl = tables.get('ctl00_MainContent_gvJudgment1')
        if jdg_tbl is not None:
            for tr in jdg_tbl.xpath('./tr | ./tbody/tr')[1:]:
                tds = tr.xpath('./td')
                if len(tds) >= 3:
                    txts = [clean_ws(td.text_content()) for td in tds]
                    if not is_no_record_text(txts[0]):
                        btns = tr.xpath('.//input[@type="submit"]/@name')
                        btn_name = btns[0] if btns else ""
                        jdg_dt = ""
                        for col_val in txts[1:]:
                            parsed = parse_date_dmy(col_val)
                            if re.match(r'^\d{4}-\d{2}-\d{2}$', parsed):
                                jdg_dt = parsed
                                break
                        judgments.append({
                            "judgment_number": txts[0],
                            "judgment_date": jdg_dt,
                            "button_name": btn_name,
                            "key": f"jdg_{txts[0]}_{jdg_dt}"
                        })

        proc_tbl = tables.get('ctl00_MainContent_gvProceedings')
        if proc_tbl is not None:
            for tr in proc_tbl.xpath('./tr | ./tbody/tr')[1:]:
                tds = [clean_ws(td.text_content()) for td in tr.xpath('./td')]
                if len(tds) >= 5:
                    court, purpose, listing_dt, action, next_dt = tds[:5]
                    if not is_no_record_text(purpose) or not is_no_record_text(court):
                        proceedings.append({
                            "court": court,
                            "purpose": purpose,
                            "listing_date": parse_date_dmy(listing_dt),
                            "action": action,
                            "next_listing_date": parse_date_dmy(next_dt)
                        })

        return documents, ao_filings, orders, judgments, proceedings, form_tokens

    # Fallback: BeautifulSoup parser
    soup = BeautifulSoup(html_text, 'html.parser')

    doc_table = soup.find(id='ctl00_MainContent_gvCD')
    if doc_table:
        for tr in doc_table.find_all('tr')[1:]:
            tds = [clean_ws(td.get_text()) for td in tr.find_all('td')]
            if len(tds) >= 6:
                doc_type, letter_no, letter_dt, recv_dt, recv_from, hc_ref = tds[:6]
                if not is_no_record_text(doc_type):
                    documents.append({
                        "doc_type": doc_type,
                        "letter_no": letter_no,
                        "letter_date": parse_date_dmy(letter_dt),
                        "receiving_date": parse_date_dmy(recv_dt),
                        "received_from": recv_from,
                        "hc_ref_no": hc_ref,
                        "key": f"{hc_ref}_{recv_dt}_{doc_type}"
                    })

    ao_table = soup.find(id='ctl00_MainContent_gvAO')
    if ao_table:
        for tr in ao_table.find_all('tr')[1:]:
            tds = [clean_ws(td.get_text()) for td in tr.find_all('td')]
            if len(tds) >= 5:
                ao_no, filing_dt, filed_by, adv_name, doc_type = tds[:5]
                ao_no = ao_no.replace(' / ', '/').replace('/ ', '/').replace(' /', '/')
                if not is_no_record_text(ao_no):
                    ao_filings.append({
                        "ao_number": ao_no,
                        "filing_date": parse_date_dmy(filing_dt),
                        "filed_by": filed_by,
                        "advocate_name": adv_name,
                        "document_type": doc_type,
                        "key": ao_no
                    })

    orders_table = soup.find(id='ctl00_MainContent_gvOrders1')
    if orders_table:
        for tr in orders_table.find_all('tr')[1:]:
            tds = tr.find_all('td')
            if len(tds) >= 6:
                txts = [clean_ws(td.get_text()) for td in tds]
                if not is_no_record_text(txts[0]):
                    btn = tr.find('input', type='submit')
                    btn_name = btn.get('name', '') if btn else ""
                    ord_dt = parse_date_dmy(txts[4]) if len(txts) > 4 else ""
                    orders.append({
                        "order_number": txts[0],
                        "case_number": txts[1] if len(txts) > 1 else "",
                        "petitioner": txts[2] if len(txts) > 2 else "",
                        "respondent": txts[3] if len(txts) > 3 else "",
                        "order_date": ord_dt,
                        "email_sent": txts[5] if len(txts) > 5 else "",
                        "button_name": btn_name,
                        "key": f"ord_{txts[0]}_{ord_dt}"
                    })

    judg_table = soup.find(id='ctl00_MainContent_gvJudgment1')
    if judg_table:
        for tr in judg_table.find_all('tr')[1:]:
            tds = tr.find_all('td')
            if len(tds) >= 3:
                txts = [clean_ws(td.get_text()) for td in tds]
                if not is_no_record_text(txts[0]):
                    btn = tr.find('input', type='submit')
                    btn_name = btn.get('name', '') if btn else ""
                    jdg_dt = ""
                    for col_val in txts[1:]:
                        parsed = parse_date_dmy(col_val)
                        if re.match(r'^\d{4}-\d{2}-\d{2}$', parsed):
                            jdg_dt = parsed
                            break
                    judgments.append({
                        "judgment_number": txts[0],
                        "judgment_date": jdg_dt,
                        "button_name": btn_name,
                        "key": f"jdg_{txts[0]}_{jdg_dt}"
                    })

    proc_table = soup.find(id='ctl00_MainContent_gvProceedings')
    if proc_table:
        for tr in proc_table.find_all('tr')[1:]:
            tds = [clean_ws(td.get_text()) for td in tr.find_all('td')]
            if len(tds) >= 5:
                court, purpose, listing_dt, action, next_dt = tds[:5]
                if not is_no_record_text(purpose) or not is_no_record_text(court):
                    proceedings.append({
                        "court": court,
                        "purpose": purpose,
                        "listing_date": parse_date_dmy(listing_dt),
                        "action": action,
                        "next_listing_date": parse_date_dmy(next_dt)
                    })

    return documents, ao_filings, orders, judgments, proceedings, form_tokens

def download_order_pdf(session, page_url, form_tokens, button_name, output_path):
    """Submits ASP.NET postback to download the order/judgment PDF"""
    post_data = {
        '__EVENTTARGET': '',
        '__EVENTARGUMENT': '',
        '__VIEWSTATE': form_tokens.get('viewstate', ''),
        '__VIEWSTATEGENERATOR': form_tokens.get('viewstategen', ''),
        '__VIEWSTATEENCRYPTED': '',
        '__EVENTVALIDATION': form_tokens.get('eventvalidation', ''),
        'ctl00$txtSearch': '',
        button_name: 'VIEW'
    }
    try:
        post_hdrs = {**POST_HEADERS, "Referer": page_url}
        resp = session.post(page_url, data=post_data, headers=post_hdrs, verify=False, timeout=(10, 60))
        if resp.status_code == 200 and resp.content.startswith(b'%PDF'):
            with open(output_path, 'wb') as f:
                f.write(resp.content)
            return True
        else:
            print(f"  Warning: PDF response status {resp.status_code}, content length: {len(resp.content)}")
            return False
    except Exception as e:
        print(f"  Error downloading PDF: {e}")
        return False

def extract_pdf_text(pdf_path):
    try:
        doc = fitz.open(pdf_path)
        full_text = []
        for page in doc:
            full_text.append(page.get_text())
        return "\n".join(full_text).strip()
    except Exception as e:
        print(f"Error reading PDF {pdf_path}: {e}")
        return ""

def extract_coram(text):
    """Extract Hon'ble Judge / Coram name from Patna High Court order text."""
    if not text:
        return ""
    m = re.search(r'CORAM\s*:\s*([^\n]+)', text, re.IGNORECASE)
    if m:
        return clean_ws(m.group(1))
    m2 = re.search(r'(HONOURABLE\s+(?:MR\.|MRS\.|MS\.|DR\.)?\s*JUSTICE[^\n]+)', text, re.IGNORECASE)
    if m2:
        return clean_ws(m2.group(1))
    return ""

def prepare_order_body(text):
    """
    Isolate operative part of Patna High Court order (from Appearance/CORAM/ORAL ORDER onward)
    so long party-name blocks don't truncate or confuse analysis.
    """
    if not text:
        return ""
    m = re.search(r'(?:CORAM\s*:|ORAL\s+ORDER|JUDGMENT\s+AND\s+ORDER|C\.A\.V\.\s+JUDGMENT)', text, re.IGNORECASE)
    if m:
        # Keep brief case title + operative portion
        head = "\n".join(text[:m.start()].splitlines()[:4])
        return (head + "\n" + text[m.start():]).strip()
    return text.strip()

def is_recent_date(date_str, recent_days=7):
    """Returns True if YYYY-MM-DD date_str falls within the last recent_days."""
    if not date_str:
        return False
    try:
        dt = datetime.strptime(date_str.split('T')[0], '%Y-%m-%d')
        return (datetime.now() - dt).days <= recent_days
    except Exception:
        return False

def resolve_assistant_name(assistants_db, case_no, case_year, case_key=""):
    if not assistants_db:
        return ""
    candidates = [
        f"{case_no}/{case_year}" if case_no and case_year else "",
        str(case_no or ""),
        str(case_key or ""),
    ]
    for c in candidates:
        if c and assistants_db.get(c):
            return clean_ws(assistants_db[c])
    return ""

def load_priority_case_keys(existing_updates):
    """
    Collects high-priority case keys to check first on every run:
      1. Printed Patna HC Cause List cases (DD-Mon-YYYY rows in Supabase cause_lists, newest date first)
      2. Other recent Cause List entries in Supabase cause_lists (newest date first)
      3. Cases with pending Compliances (Supabase + shared/compliances_data.js)
      4. Cases already tracked in Case Updates
    """
    priority = []
    seen = set()

    def add_key(k):
        if not k:
            return
        k = str(k).strip().upper()
        if not re.match(r'^(FA|MA|SA)/\d+/\d+$', k):
            if re.match(r'^\d+/\d+$', k):
                k = f"FA/{k}"
            else:
                return
        if k not in seen:
            seen.add(k)
            priority.append(k)

    # 1 & 2. Recent Supabase cause_lists (printed Patna HC causelist DD-Mon-YYYY first, newest date first)
    try:
        supa_url, hdr = _get_supabase_config()
        if supa_url:
            r = requests.get(
                f"{supa_url}/rest/v1/cause_lists?select=id,date,cases&order=id.desc&limit=40",
                headers=hdr,
                timeout=10
            )
            if r.status_code == 200:
                rows = r.json() or []
                parsed_rows = []
                for row in rows:
                    raw_dt = clean_ws(row.get('date') or '')
                    iso_dt = parse_date_dmy(raw_dt)
                    sort_dt = iso_dt if re.match(r'^\d{4}-\d{2}-\d{2}$', iso_dt) else '0000-00-00'
                    is_printed = bool(re.match(r'^\d{1,2}-[A-Za-z]+-\d{4}$', raw_dt))
                    parsed_rows.append((is_printed, sort_dt, int(row.get('id') or 0), row.get('cases') or []))

                # Printed causelists first (newest date first), then non-printed causelists (newest date first)
                parsed_rows.sort(key=lambda item: (1 if item[0] else 0, item[1], item[2]), reverse=True)
                for _, _, _, cases_list in parsed_rows:
                    for c in cases_list:
                        if isinstance(c, dict):
                            cno = c.get('case_no') or ''
                            nat = c.get('nature') or 'FA'
                            if cno:
                                add_key(cno if '/' in cno and cno[:2].isalpha() else f"{nat}/{cno}")
    except Exception:
        pass

    def map_comp_type(raw_type):
        t = str(raw_type or '').strip().upper()
        if not t or 'FIRST APPEAL' in t or t == 'FA':
            return 'FA'
        if 'MISC' in t or t == 'MA':
            return 'MA'
        if 'SECOND' in t or t == 'SA':
            return 'SA'
        if 'CIVIL APPEAL' in t or t == 'CA':
            return 'CA'
        return 'FA'

    # 3. Active remote compliances (Supabase + compliances_data.js)
    remote_recs, _ = _fetch_remote_compliances()
    for c, _, _ in remote_recs:
        if c.get('status') != 'complied' and c.get('case_no') and c.get('case_year'):
            tcode = map_comp_type(c.get('case_type'))
            add_key(f"{tcode}/{c['case_no']}/{c['case_year']}")

    if os.path.exists(COMPLIANCES_JS_PATH):
        try:
            content = open(COMPLIANCES_JS_PATH, 'r', encoding='utf-8').read()
            parsed_comp = extract_js_json(content, 'COMPLIANCES_DATA')
            if isinstance(parsed_comp, list):
                for c in parsed_comp:
                    if c.get('status') != 'complied' and c.get('case_no') and c.get('case_year'):
                        tcode = map_comp_type(c.get('case_type'))
                        add_key(f"{tcode}/{c['case_no']}/{c['case_year']}")
        except Exception:
            pass

    # 4. Existing case updates
    for u in (existing_updates or []):
        add_key(u.get('case_key'))

    return priority

def rule_based_order_analyzer(text, order_date_str=""):
    """
    Heuristic legal parser as fallback or supplement to Gemini.
    Detects judicial directions, listings, deadlines, and benched orders.
    """
    coram = extract_coram(text)
    body = prepare_order_body(text)
    if not body or len(body.strip()) < 15:
        return {
            "gemini_summary": "Order PDF recorded (no selectable text found — may be a scanned order). Click 'View Order PDF' to inspect or 'AI Analyze' with Gemini.",
            "has_directions": False,
            "directions": "",
            "deadline_date": "",
            "coram": coram
        }

    directions_list = []
    has_directions = False
    deadline_date = ""

    # 1. Explicit next listing / compliance date patterns
    m_list = re.search(
        r'(?:list|put\s*up|place|adjourn(?:ed)?|post(?:ed)?|re-?list|next\s+date)\s+(?:this\s+(?:case|appeal|matter)|the\s+matter|it|under\s+the\s+heading[^0-9]{0,40})?\s*(?:on|to|for\s+hearing\s+on|again\s+on)?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})',
        body,
        re.IGNORECASE
    )
    if m_list:
        raw_dt = m_list.group(1)
        parsed_dt = parse_date_dmy(raw_dt)
        if re.match(r'^\d{4}-\d{2}-\d{2}$', parsed_dt) and (not order_date_str or parsed_dt >= order_date_str):
            has_directions = True
            deadline_date = parsed_dt
            directions_list.append(f"List / take up the case on {raw_dt}.")

    # 2. Duration-based deadline: "within four weeks", "after 2 weeks", "two weeks time is granted", etc.
    m_dur = re.search(
        r'(?:(?:within|after|period\s+of|returnable\s+(?:within|in)|time\s+of)\s+([a-zA-Z0-9]+)\s+(weeks?|days?|months?)|\b([a-zA-Z0-9]+)\s+(weeks?|days?|months?)(?:\s*[\'\u2019]?\s*time\b|\s+is\s+(?:hereby\s+)?granted\b|\s+to\s+(?:file|remove|comply|deposit|take)))',
        body,
        re.IGNORECASE
    )
    if m_dur:
        num_map = {
            'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5, 'six': 6,
            'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10, 'eleven': 11, 'twelve': 12
        }
        val_str = (m_dur.group(1) or m_dur.group(3) or '').lower()
        unit = (m_dur.group(2) or m_dur.group(4) or '').lower()
        n_val = int(val_str) if val_str.isdigit() else num_map.get(val_str)
        if n_val and order_date_str:
            try:
                base_dt = datetime.strptime(order_date_str, '%Y-%m-%d')
                delta_days = n_val * 7 if unit.startswith('week') else (n_val * 30 if unit.startswith('month') else n_val)
                comp_dt = base_dt + timedelta(days=delta_days)
                if not deadline_date:
                    deadline_date = comp_dt.strftime('%Y-%m-%d')
                has_directions = True
                directions_list.append(f"Compliance directed within {val_str} {unit} (by {comp_dt.strftime('%d-%m-%Y')}).")
            except Exception:
                pass

    # 3. Detect specific Patna High Court judicial directives
    actions_found = []
    directive_checks = [
        (r'\breconstruct(?:ed)?\s+paperbook', "Heard on reconstructed paperbooks", False),
        (r'\bcall\s+for\s+(?:the\s+)?(?:lower\s+court\s+records?|l\.?c\.?r\.?)\b', "Call for Lower Court Records (LCR)", True),
        (r'\bissue\s+(?:appeal\s+|show[- ]?cause\s+)?notice', "Issue notice to respondent(s)", True),
        (r'\b(?:talbana|requisites|registered\s+cover)\b', "File requisites / talbana / registered cover", True),
        (r'\bfile\s+(?:counter\s+affidavit|supplementary\s+affidavit|rejoinder|written\s+statement|reply)\b', "File affidavit / reply", True),
        (r'\b(?:deficit\s+court\s+fee|remove\s+(?:the\s+)?defects?|stamp\s+report|comply\s+(?:with\s+)?(?:the\s+)?office\s+(?:note|report))\b', "Comply with office note / remove defects", True),
        (r'\bsubstitut(?:e|ion)\b', "Substitution / legal heirs steps directed", True),
        (r'\b(?:limitation\s+petition|condonation\s+of\s+delay|I\.?A\.?\s*No\.?)\b', "Interlocutory / limitation application steps directed", True),
        (r'\b(?:interim\s+order|stay(?:ed)?|status\s+quo)\b', "Interim stay / status quo order passed", True),
        (r'\badmitted?\b', "Appeal admitted for hearing", False),
        (r'\b(?:dismissed|disposed\s+of|allowed)\b', "Matter disposed / final order passed", False),
    ]
    for pattern, label, requires_action in directive_checks:
        if re.search(pattern, body, re.IGNORECASE):
            actions_found.append(label)
            if requires_action:
                has_directions = True
                directions_list.append(label + ".")

    # 4. Extract clean operative sentences for summary (start after CORAM/ORAL ORDER header)
    m_op = re.search(r'(?:ORAL\s+ORDER|JUDGMENT(?:\s+AND\s+ORDER)?|C\.A\.V\.\s+JUDGMENT|\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b)\s*\n([\s\S]+)', body, re.IGNORECASE)
    op_source = m_op.group(1) if m_op else body
    op_lines = []
    for raw_line in op_source.splitlines():
        l = clean_ws(raw_line)
        if not l or len(l) < 8:
            continue
        if re.match(r'^[=\-_./\s]+$', l):
            continue
        if re.match(r'^(CORAM|ORAL\s+ORDER|JUDGMENT|IN\s+THE\s+HIGH\s+COURT|Patna\s+High\s+Court|\(\s*.*\s*,\s*J\.?\s*\)|[A-Za-z]+/-|\d{1,2}[-./]\d{1,2}[-./]\d{4}|\d+/\d+|\d+|U)$', l, re.IGNORECASE):
            continue
        if re.search(r'\b(FIRST\s+APPEAL|CNR\s+No\.|For\s+the\s+(Appellant|Respondent))\b', l, re.IGNORECASE):
            continue
        op_lines.append(l)

    operative_text = " ".join(op_lines)
    if operative_text:
        sentences = re.split(r'(?<=[a-zA-Z)]{2}[.!?])\s+', operative_text)
        summary = " ".join(sentences[:3])[:420].strip()
        if actions_found and len(summary) < 40:
            summary = "; ".join(actions_found) + ". " + summary
    elif actions_found:
        summary = "; ".join(actions_found) + "."
    else:
        summary = "Court order passed and recorded on proceedings."

    directions = " ".join(dict.fromkeys(directions_list)).strip()
    if has_directions and not directions:
        directions = "; ".join(actions_found) or "Compliance required as per court order."

    return {
        "gemini_summary": summary,
        "has_directions": has_directions,
        "directions": directions,
        "deadline_date": deadline_date,
        "coram": coram,
        "ai_engine": "Legal Rule Analyzer" if (text and len(text.strip()) >= 15) else "PDF Reader"
    }

def analyze_order_with_gemini(text, order_date_str, api_key=None, pdf_path=None):
    """
    Sends extracted order text—or the raw PDF via Multimodal OCR when scanned—
    to Gemini REST API (gemini-2.5-flash with fallback) using x-goog-api-key header.
    """
    coram = extract_coram(text)
    if not api_key:
        api_key = os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY')

    is_scanned = (not text or len(re.sub(r'\s+', '', text)) < 80)

    if not api_key:
        if is_scanned:
            return rule_based_order_analyzer(text or "", order_date_str)
        print("  [Gemini] No GEMINI_API_KEY provided; using enhanced legal analyzer.")
        return rule_based_order_analyzer(text, order_date_str)

    parts_payload = []
    engine_prefix = "Gemini AI"

    if is_scanned:
        if pdf_path and os.path.exists(pdf_path) and os.path.getsize(pdf_path) <= 4_500_000:
            try:
                with open(pdf_path, 'rb') as pf:
                    b64_pdf = base64.b64encode(pf.read()).decode('ascii')
                ocr_prompt = f"""You are a specialized legal clerk at the Patna High Court reading a scanned court order PDF.
Order Date: {order_date_str or 'Unknown'}

Read all printed or handwritten text in the attached court order PDF carefully and return ONLY a valid JSON object:
{{
  "coram": "Honourable Judge(s) / Bench name if visible, else empty string",
  "summary": "Clear, professional 2-3 sentence summary of what the court ordered or recorded.",
  "has_directions": true or false,
  "directions": "Exact directions issued by the Court (empty string if none).",
  "deadline_date": "YYYY-MM-DD deadline if stated or computable from Order Date, else null"
}}"""
                parts_payload = [
                    {"text": ocr_prompt},
                    {"inline_data": {"mime_type": "application/pdf", "data": b64_pdf}}
                ]
                engine_prefix = "Gemini Vision OCR"
            except Exception as e:
                print(f"  [Gemini OCR Prep Error]: {e}")
        if not parts_payload:
            return rule_based_order_analyzer(text or "", order_date_str)
    else:
        focused_text = prepare_order_body(text)[:14000]
        prompt = f"""You are a specialized legal clerk analyzing a court order from the High Court of Judicature at Patna.
Order Date: {order_date_str or 'Unknown'}

Here is the text of the court order:
\"\"\"
{focused_text}
\"\"\"

Please analyze this court order and return ONLY a valid JSON object with the following fields:
1. "summary": A clear, professional 2-3 sentence summary of what the court ordered or recorded.
2. "has_directions": Boolean true if the court gave any directions, compliance instructions, scheduled next hearing, called for records (LCR), directed filing/notice/talbana/deficit fee removal, or set conditions; false if purely disposed with no pending steps.
3. "directions": Specific text of the directions issued by the Court (e.g. "List this case on 03.11.2026 for hearing", "Issue notice returnable in 4 weeks", "Lower court records be requisitioned"). Empty string if none.
4. "deadline_date": The deadline date in YYYY-MM-DD format if a specific date or period is stated (calculate exact date if given as "within X weeks/days/months" from Order Date). If no date can be identified, set to null.

Output JSON format ONLY:
{{
  "summary": "...",
  "has_directions": true,
  "directions": "...",
  "deadline_date": "YYYY-MM-DD"
}}"""
        parts_payload = [{"text": prompt}]

    models_to_try = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
    for model_name in models_to_try:
        for attempt in range(3):
            try:
                endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
                hdrs = {"Content-Type": "application/json", "x-goog-api-key": api_key}
                body = {
                    "contents": [{"parts": parts_payload}],
                    "generationConfig": {
                        "responseMimeType": "application/json"
                    }
                }
                resp = requests.post(endpoint, headers=hdrs, json=body, timeout=45)
                if resp.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                    retry_hdr = resp.headers.get("Retry-After")
                    delay = min(15.0, float(retry_hdr)) if (retry_hdr and retry_hdr.isdigit()) else min(12.0, 2.5 * (2 ** attempt))
                    time.sleep(delay + (0.2 * (attempt + 1)))
                    continue
                if resp.status_code != 200:
                    print(f"  [Gemini REST {model_name} HTTP {resp.status_code}]: {resp.text[:180]}")
                    break
                data = resp.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    break
                parts = candidates[0].get("content", {}).get("parts", [])
                resp_text = "".join(
                    p.get("text", "") for p in parts
                    if not p.get("thought") and p.get("text")
                ).strip()
                if resp_text.startswith("```"):
                    resp_text = re.sub(r'^```(?:json)?\s*', '', resp_text)
                    resp_text = re.sub(r'\s*```$', '', resp_text)
                try:
                    parsed = json.loads(resp_text)
                except Exception:
                    first_brace = resp_text.find('{')
                    last_brace = resp_text.rfind('}')
                    if first_brace != -1 and last_brace > first_brace:
                        parsed = json.loads(resp_text[first_brace:last_brace + 1])
                    else:
                        raise
                raw_dl = str(parsed.get("deadline_date") or "").strip()
                if raw_dl.lower() in ('none', 'null', 'n/a') or not re.match(r'^\d{4}-\d{2}-\d{2}$', raw_dl):
                    raw_dl = ""
                elif order_date_str and re.match(r'^\d{4}-\d{2}-\d{2}$', str(order_date_str)) and raw_dl < str(order_date_str):
                    raw_dl = ""
                return {
                    "gemini_summary": clean_ws(parsed.get("summary", "")) or "Court order summarized.",
                    "has_directions": bool(parsed.get("has_directions", False)),
                    "directions": clean_ws(parsed.get("directions", "")),
                    "deadline_date": raw_dl,
                    "coram": clean_ws(parsed.get("coram", "")) or coram,
                    "ai_engine": f"{engine_prefix} ({model_name})"
                }
            except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
                print(f"  [Gemini REST {model_name} Retry {attempt + 1}]: {e.__class__.__name__}")
                if attempt < 2:
                    time.sleep(2.0 * (attempt + 1))
                    continue
                break
            except Exception as e:
                print(f"  [Gemini REST {model_name} Error]: {e.__class__.__name__}")
                break

    print("  [Gemini] Falling back to enhanced rule-based legal analyzer.")
    return rule_based_order_analyzer(text, order_date_str)

def scan_case(session, case_key, status_url, cases_db, snapshots, api_key=None, sample_html=None, assistants_db=None, init_snapshots=False, recent_days=7, min_date=BASELINE_MIN_DATE, shard_pdf_dir=None):
    """
    Scans a single case for changes against stored snapshot.
    Returns: (new_updates, updated_snapshot_dict)
    Safety: When scanning an un-snapshotted case (first time):
      - If init_snapshots=True: records baseline snapshot ONLY without downloading PDFs or emitting events.
      - If init_snapshots=False: only downloads/emits items dated >= min_date (and within recent_days),
        absorbing all older historical items into the baseline snapshot cleanly.
    """
    case_type = "First Appeal"
    case_code = "FA"
    case_no = ""
    case_year = ""
    m = re.match(r'(FA|MA|SA)/(\d+)/(\d+)', case_key)
    if m:
        case_code = m.group(1)
        case_type = "First Appeal" if case_code == "FA" else ("Misc. Appeal" if case_code == "MA" else "Second Appeal")
        case_no = m.group(2)
        case_year = m.group(3)

    da_name = resolve_assistant_name(assistants_db, case_no, case_year, case_key)

    db_entry = cases_db.get(case_key, {})
    appellant = db_entry.get('appellant', '')
    respondent = db_entry.get('respondent', '')

    html_text = ""
    if sample_html:
        with open(sample_html, 'r', encoding='utf-8') as f:
            html_text = f.read()
    else:
        try:
            resp = session.get(status_url, headers=HEADERS, verify=False, timeout=(10, 60))
            if resp.status_code == 200:
                html_text = resp.text
            else:
                print(f"  HTTP {resp.status_code} for {case_key}")
                return [], None
        except Exception as e:
            print(f"  Failed to fetch status page for {case_key}: {e}")
            return [], None

    documents, ao_filings, orders, judgments, proceedings, form_tokens = parse_status_page(html_text)

    # Guard against soft-error/maintenance/session-expired 200 HTML wiping existing snapshots
    low_html = html_text.lower()
    has_status_markers = (
        bool(documents or ao_filings or orders or judgments or proceedings)
        or ('ctl00_MainContent_' in html_text)
        or ('patna high court' in low_html and ('case status' in low_html or 'gvorders' in low_html or 'gvcd' in low_html))
    )
    if not has_status_markers:
        print(f"  [Skip Snapshot] Unrecognized or soft-error status page for {case_key}")
        return [], None

    is_first_snapshot = (case_key not in snapshots)
    case_snap = snapshots.get(case_key, {
        "documents": [],
        "ao_filings": [],
        "orders": [],
        "judgments": [],
        "last_listing_date": ""
    })

    known_doc_keys = set(case_snap.get("documents", []))
    known_ao_keys = set(case_snap.get("ao_filings", []))
    known_ord_keys = set(case_snap.get("orders", []))
    known_jdg_keys = set(case_snap.get("judgments", []))
    last_listing = case_snap.get("last_listing_date", "")

    new_updates = []
    now_iso = datetime.now(IST).isoformat()

    def should_emit_item(item_date):
        if init_snapshots:
            return False
        if not is_first_snapshot:
            return True
        if min_date and (not item_date or item_date < min_date):
            return False
        return is_recent_date(item_date, recent_days=recent_days)

    # 1. Check New Documents Received
    for doc in documents:
        if doc["key"] not in known_doc_keys and should_emit_item(doc.get("receiving_date")):
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_doc_{re.sub(r'[^a-zA-Z0-9]', '', doc['hc_ref_no'] or doc['receiving_date'])}"
            title = f"New Document Received: {doc['doc_type']}"
            details = f"{doc['doc_type']} received from {doc['received_from']} vide Letter No. {doc['letter_no']} dated {doc['letter_date']} (HC Ref: {doc['hc_ref_no']})"
            new_updates.append({
                "id": upd_id,
                "case_type": case_type,
                "case_code": case_code,
                "case_no": case_no,
                "case_year": case_year,
                "case_key": case_key,
                "dealing_assistant": da_name,
                "appellant": appellant,
                "respondent": respondent,
                "update_type": "document",
                "title": title,
                "doc_type": doc['doc_type'],
                "letter_no": doc['letter_no'],
                "letter_date": doc['letter_date'],
                "receiving_date": doc['receiving_date'],
                "received_from": doc['received_from'],
                "hc_ref_no": doc['hc_ref_no'],
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "has_directions": False,
                "directions": "",
                "deadline_date": "",
                "details": details
            })

    # 2. Check New AO Filings
    for ao in ao_filings:
        if ao["key"] not in known_ao_keys and should_emit_item(ao.get("filing_date")):
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_ao_{re.sub(r'[^a-zA-Z0-9]', '', ao['ao_number'])}"
            title = f"New AO Filing: {ao['document_type'] or 'Filing'}"
            details = f"AO No: {ao['ao_number']} filed by {ao['filed_by']} through Advocate {ao['advocate_name']}. Document: {ao['document_type']}"
            new_updates.append({
                "id": upd_id,
                "case_type": case_type,
                "case_code": case_code,
                "case_no": case_no,
                "case_year": case_year,
                "case_key": case_key,
                "dealing_assistant": da_name,
                "appellant": appellant,
                "respondent": respondent,
                "update_type": "ao_filing",
                "title": title,
                "ao_number": ao['ao_number'],
                "ao_filing_date": ao['filing_date'],
                "filed_by": ao['filed_by'],
                "advocate_name": ao['advocate_name'],
                "document_type": ao['document_type'],
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "has_directions": False,
                "directions": "",
                "deadline_date": "",
                "details": details
            })

    # 3. Check New Orders
    failed_order_keys = set()
    for ord_idx, ord_item in enumerate(orders):
        if ord_item["key"] not in known_ord_keys and should_emit_item(ord_item.get("order_date")):
            print(f"  [Order Detected]: {case_key} Order No. {ord_item['order_number']} dt. {ord_item['order_date']}")
            safe_ord_no = re.sub(r'[^A-Za-z0-9._-]', '_', str(ord_item['order_number'] or f'r{ord_idx + 1}'))
            safe_ord_dt = re.sub(r'[^0-9A-Za-z_-]', '', str(ord_item.get('order_date') or ''))
            pdf_fname = f"{case_code}_{case_no}_{case_year}_Order_{safe_ord_no}_{safe_ord_dt or ord_idx + 1}.pdf"
            pdf_path = os.path.join(PDF_DIR, pdf_fname)
            
            extracted_text = ""
            downloaded_now = False
            if not os.path.exists(pdf_path) and ord_item.get("button_name"):
                downloaded_now = download_order_pdf(session, status_url, form_tokens, ord_item["button_name"], pdf_path)
            
            has_pdf = os.path.exists(pdf_path)
            if has_pdf:
                if downloaded_now and shard_pdf_dir:
                    os.makedirs(shard_pdf_dir, exist_ok=True)
                    shutil.copy2(pdf_path, os.path.join(shard_pdf_dir, pdf_fname))
                extracted_text = extract_pdf_text(pdf_path)
            elif ord_item.get("button_name"):
                failed_order_keys.add(ord_item["key"])

            analysis = analyze_order_with_gemini(extracted_text, ord_item['order_date'], api_key, pdf_path=pdf_path if has_pdf else None)
            
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_ord{safe_ord_no}_{safe_ord_dt or ord_idx + 1}"
            title = f"New Court Order Passed (Order No. {ord_item['order_number']})"
            details = f"Order No: {ord_item['order_number']}, Date: {ord_item['order_date']}, Case: {case_key}"
            
            new_updates.append({
                "id": upd_id,
                "case_type": case_type,
                "case_code": case_code,
                "case_no": case_no,
                "case_year": case_year,
                "case_key": case_key,
                "dealing_assistant": da_name,
                "appellant": appellant or ord_item.get('petitioner', ''),
                "respondent": respondent or ord_item.get('respondent', ''),
                "update_type": "order",
                "title": title,
                "order_number": ord_item['order_number'],
                "order_date": ord_item['order_date'],
                "coram": analysis.get("coram") or "Patna High Court",
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "pdf_filename": pdf_fname if has_pdf else "",
                "gemini_summary": analysis["gemini_summary"],
                "has_directions": analysis["has_directions"],
                "directions": analysis["directions"],
                "deadline_date": analysis["deadline_date"],
                "ai_engine": analysis.get("ai_engine", "Legal Rule Analyzer"),
                "action_required": "Compliance / Next Listing Registration" if analysis["has_directions"] else "Review",
                "details": details
            })

    # 4. Check New Judgments
    failed_jdg_keys = set()
    order_fallback_pet = next((o.get('petitioner', '') for o in orders if o.get('petitioner')), '')
    order_fallback_res = next((o.get('respondent', '') for o in orders if o.get('respondent')), '')
    for jdg_idx, jdg in enumerate(judgments):
        if jdg["key"] not in known_jdg_keys and should_emit_item(jdg.get("judgment_date")):
            safe_jdg_no = re.sub(r'[^A-Za-z0-9._-]', '_', str(jdg['judgment_number'] or f'r{jdg_idx + 1}'))
            safe_jdg_dt = re.sub(r'[^0-9A-Za-z_-]', '', str(jdg.get('judgment_date') or ''))
            pdf_fname = f"{case_code}_{case_no}_{case_year}_Judgment_{safe_jdg_no}_{safe_jdg_dt or jdg_idx + 1}.pdf"
            pdf_path = os.path.join(PDF_DIR, pdf_fname)
            extracted_text = ""
            downloaded_now = False
            if not os.path.exists(pdf_path) and jdg.get("button_name"):
                downloaded_now = download_order_pdf(session, status_url, form_tokens, jdg["button_name"], pdf_path)
            has_pdf = os.path.exists(pdf_path)
            if has_pdf:
                if downloaded_now and shard_pdf_dir:
                    os.makedirs(shard_pdf_dir, exist_ok=True)
                    shutil.copy2(pdf_path, os.path.join(shard_pdf_dir, pdf_fname))
                extracted_text = extract_pdf_text(pdf_path)
            elif jdg.get("button_name"):
                failed_jdg_keys.add(jdg["key"])

            analysis = analyze_order_with_gemini(extracted_text, jdg['judgment_date'], api_key, pdf_path=pdf_path if has_pdf else None)

            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_jdg{safe_jdg_no}_{safe_jdg_dt or jdg_idx + 1}"
            new_updates.append({
                "id": upd_id,
                "case_type": case_type,
                "case_code": case_code,
                "case_no": case_no,
                "case_year": case_year,
                "case_key": case_key,
                "dealing_assistant": da_name,
                "appellant": appellant or order_fallback_pet,
                "respondent": respondent or order_fallback_res,
                "update_type": "judgment",
                "title": f"New Judgment Passed ({jdg['judgment_number']})",
                "judgment_number": jdg['judgment_number'],
                "judgment_date": jdg['judgment_date'],
                "order_date": jdg['judgment_date'],
                "coram": analysis.get("coram") or "Patna High Court",
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "pdf_filename": pdf_fname if has_pdf else "",
                "gemini_summary": analysis["gemini_summary"],
                "has_directions": analysis["has_directions"],
                "directions": analysis["directions"],
                "deadline_date": analysis["deadline_date"],
                "ai_engine": analysis.get("ai_engine", "Legal Rule Analyzer"),
                "action_required": "Compliance Review" if analysis["has_directions"] else "Information",
                "details": f"Judgment No: {jdg['judgment_number']}, Date: {jdg['judgment_date']}"
            })

    updated_snap = {
        "documents": [d["key"] for d in documents],
        "ao_filings": [a["key"] for a in ao_filings],
        "orders": [o["key"] for o in orders if o["key"] not in failed_order_keys],
        "judgments": [j["key"] for j in judgments if j["key"] not in failed_jdg_keys],
        "last_listing_date": proceedings[-1]["next_listing_date"] if proceedings else last_listing,
        "last_scanned_at": now_iso
    }

    return new_updates, updated_snap

def merge_shards_and_publish(args, rolling_min_date, run_start_ts):
    """Merge sharded scan JSON outputs, update stores, and run compliance pruning."""
    shard_paths = []
    for pattern in (args.merge_shards or []):
        matched = sorted(glob.glob(pattern))
        shard_paths.extend(matched if matched else ([pattern] if os.path.exists(pattern) else []))

    # Deduplicate preserving order
    seen_paths = set()
    unique_paths = []
    for p in shard_paths:
        ap = os.path.abspath(p)
        if ap not in seen_paths and os.path.exists(ap):
            seen_paths.add(ap)
            unique_paths.append(ap)

    if not unique_paths:
        print("Error: No shard JSON files found to merge.")
        sys.exit(1)

    case_urls = fetch_supabase_extra_case_urls(load_case_urls())
    assistants_db = load_assistants_db()
    snapshots = load_snapshots()
    existing_updates = load_existing_updates(min_date=args.min_date)
    updates_map = {u["id"]: u for u in existing_updates}

    total_selected = 0
    total_scanned = 0
    total_errors = 0
    total_new = 0
    max_shard_duration = 0.0

    for spath in unique_paths:
        with open(spath, 'r', encoding='utf-8') as f:
            payload = json.load(f)
        shard_snaps = payload.get("snapshots") or {}
        shard_upds = payload.get("updates") or []
        stats = payload.get("stats") or {}

        for ckey, snap in shard_snaps.items():
            snapshots[ckey] = snap

        for upd in shard_upds:
            uid = upd.get("id")
            if uid and uid not in updates_map:
                updates_map[uid] = upd
                existing_updates.append(upd)
                total_new += 1

        total_selected += int(stats.get("cases_selected", 0))
        total_scanned += int(stats.get("cases_scanned", 0))
        total_errors += int(stats.get("errors", 0))
        try:
            max_shard_duration = max(max_shard_duration, float(stats.get("duration_seconds", 0.0)))
        except Exception:
            pass

    print(f"Merged {len(unique_paths)} shard(s): scanned={total_scanned}/{total_selected}, errors={total_errors}, new_updates={total_new}")

    if total_selected > 0 and total_scanned == 0:
        print("Error: Zero cases succeeded across all shards; aborting publish to preserve last valid state.")
        sys.exit(1)

    for upd in existing_updates:
        if not upd.get("dealing_assistant"):
            upd["dealing_assistant"] = resolve_assistant_name(
                assistants_db, upd.get("case_no"), upd.get("case_year"), upd.get("case_key")
            )

    existing_updates = filter_post_baseline_updates(existing_updates, min_date=args.min_date)
    existing_updates.sort(key=lambda u: str(u.get("detected_at") or ""), reverse=True)
    existing_updates = existing_updates[:300]

    if len(case_urls) > 100:
        snapshots = {k: v for k, v in snapshots.items() if k in case_urls}

    duration_sec = round(max_shard_duration or (time.time() - run_start_ts), 1)
    now_ist = datetime.now(IST)
    meta = {
        "baseline_epoch": BASELINE_EPOCH,
        "baseline_mode": "rolling",
        "rolling_baseline_at": now_ist.isoformat(),
        "min_date": rolling_min_date,
        "last_updated_at": now_ist.isoformat(),
        "last_updated_ist": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
        "cases_scanned": total_scanned,
        "total_cases": len(case_urls),
        "snapshots_count": len(snapshots),
        "new_updates_added": total_new,
        "total_updates": len(existing_updates),
        "duration_seconds": duration_sec,
        "status": "completed"
    }
    save_snapshots(snapshots)
    save_updates(existing_updates, meta=meta, min_date=args.min_date)
    prune_completed_compliances()
    print(f"\nMerge & publish complete! Scanned: {total_scanned}/{total_selected}. Snapshots stored: {len(snapshots)}. Added {total_new} new update(s). Errors: {total_errors}.")


def main():
    run_start_ts = time.time()
    parser = argparse.ArgumentParser(description="Patna High Court Case Status Monitor & Order AI")
    parser.add_argument('--single-case', type=str, help="Specific case key to scan (e.g. FA/227/1966)")
    parser.add_argument('--limit', type=int, default=120, help="Maximum number of cases to check in this run")
    parser.add_argument('--recent-days', type=int, default=7, help="For newly snapshotted cases, only emit updates within this many days")
    parser.add_argument('--rolling-days', type=int, default=2, help="Rolling baseline lookback days for newly discovered un-snapshotted cases")
    parser.add_argument('--min-date', type=str, default=BASELINE_MIN_DATE, help="Floor reset date YYYY-MM-DD (never emit or keep items prior to this)")
    parser.add_argument('--test-sample', type=str, help="Path to offline HTML sample file for verification")
    parser.add_argument('--api-key', type=str, help="Google Gemini API key")
    parser.add_argument('--init-snapshots', action='store_true', help="Initialize baseline snapshots without downloading PDFs or creating events")
    parser.add_argument('--workers', type=int, default=1, help="Concurrent browser sessions (default: 1 = human sequential browsing)")
    parser.add_argument('--delay-min', type=float, default=0.05, help="Minimum human-like pause in seconds between case requests (default: 0.05)")
    parser.add_argument('--delay-max', type=float, default=0.2, help="Maximum human-like pause in seconds between case requests (default: 0.2)")
    parser.add_argument('--max-minutes', type=float, default=0.0, help="Soft time budget in minutes; stops cleanly and saves progress when reached (0 = no limit)")
    parser.add_argument('--active-only', action='store_true', help="Scan priority cases plus active cases (2026/2027 activity or filed >=2024) only")
    parser.add_argument('--all', action='store_true', help="Scan all mapped cases")
    parser.add_argument('--prune-only', action='store_true', help="Only run compliance 15-day auto-pruning maintenance and exit")
    parser.add_argument('--shards', type=int, default=1, help="Total parallel shard count (default: 1)")
    parser.add_argument('--shard-index', type=int, default=0, help="0-based index of this shard")
    parser.add_argument('--shard-out', type=str, help="Write shard scan output JSON here instead of modifying shared repo stores")
    parser.add_argument('--shard-pdf-dir', type=str, help="Copy newly downloaded PDFs into this staging directory for artifact upload")
    parser.add_argument('--merge-shards', nargs='+', help="Merge one or more shard JSON files and publish updated stores")
    args = parser.parse_args()

    if args.shards < 1 or args.shard_index < 0 or args.shard_index >= args.shards:
        print(f"Error: invalid shard config --shards {args.shards} --shard-index {args.shard_index}")
        sys.exit(1)

    now_start_ist = datetime.now(IST)
    rolling_floor = (now_start_ist - timedelta(days=max(0, args.rolling_days))).strftime("%Y-%m-%d")
    rolling_min_date = max(args.min_date, rolling_floor) if args.min_date else rolling_floor

    print("============================================================")
    print("Patna High Court Case Status & Order AI Background Monitor")
    print(f"Parser: {'lxml (fast)' if HAS_LXML else 'html.parser'} | Rolling Min Date: {rolling_min_date} (Reset Floor: {args.min_date})")
    print("============================================================")

    if args.merge_shards:
        merge_shards_and_publish(args, rolling_min_date, run_start_ts)
        return

    is_shard_mode = bool(args.shard_out or args.shards > 1)

    # 1. Run remote compliance 15-day pruning maintenance (skip in shard workers; merge job handles it once)
    if not is_shard_mode:
        prune_completed_compliances()
        if args.prune_only:
            print("Prune-only mode complete.")
            return

    case_urls = fetch_supabase_extra_case_urls(load_case_urls())
    cases_db = load_cases_db()
    assistants_db = load_assistants_db()
    snapshots = load_snapshots()
    existing_updates = load_existing_updates(min_date=args.min_date)
    updates_map = {u["id"]: u for u in existing_updates}

    for upd in existing_updates:
        if not upd.get("dealing_assistant"):
            upd["dealing_assistant"] = resolve_assistant_name(
                assistants_db, upd.get("case_no"), upd.get("case_year"), upd.get("case_key")
            )

    session = requests.Session()
    session.headers.update(HEADERS)

    if args.test_sample:
        sample_path = args.test_sample
        print(f"Running in offline TEST mode using sample: {sample_path}")
        target_case = args.single_case or "FA/227/1966"
        sample_updates, _ = scan_case(
            session, target_case, "https://patnahighcourt.gov.in/",
            cases_db, snapshots, args.api_key,
            sample_html=sample_path, assistants_db=assistants_db,
            init_snapshots=args.init_snapshots, recent_days=args.recent_days,
            min_date=args.min_date
        )
        print(f"Test run completed. Detected {len(sample_updates)} potential updates.")
        for u in sample_updates:
            print(f"  [{u['update_type'].upper()}] {u['title']} (DA: {u.get('dealing_assistant')})")
            if u.get('has_directions'):
                print(f"     Direction: {u.get('directions')}")
                print(f"     Deadline:  {u.get('deadline_date')}")
        return

    cases_to_scan = []
    if args.single_case:
        if args.single_case in case_urls:
            cases_to_scan = [(args.single_case, case_urls[args.single_case])]
        else:
            print(f"Error: {args.single_case} not found in shared/case_urls.js")
            sys.exit(1)
    else:
        priority_keys = [k for k in load_priority_case_keys(existing_updates) if k in case_urls]
        priority_set = set(priority_keys)

        def is_active_case_key(k):
            snap = snapshots.get(k)
            if not snap:
                return True
            m_yr = re.search(r'/(\d{4})$', k)
            if m_yr and int(m_yr.group(1)) >= 2024:
                return True
            if str(snap.get("last_listing_date") or "") >= "2026-01-01":
                return True
            for field in ("orders", "judgments", "ao_filings", "documents"):
                for item in (snap.get(field) or []):
                    if "2026" in str(item) or "2027" in str(item):
                        return True
            return False

        remaining_keys = [k for k in case_urls.keys() if k not in priority_set]
        active_rest = sorted(
            [k for k in remaining_keys if is_active_case_key(k)],
            key=lambda k: (snapshots.get(k) or {}).get("last_scanned_at") or "1970-01-01"
        )
        dormant_rest = sorted(
            [k for k in remaining_keys if not is_active_case_key(k)],
            key=lambda k: (snapshots.get(k) or {}).get("last_scanned_at") or "1970-01-01"
        )
        ordered_keys = priority_keys + active_rest + ([] if args.active_only else dormant_rest)
        selected_keys = ordered_keys if (args.all or args.active_only) else ordered_keys[:args.limit]
        print(f"Queue breakdown: {len(priority_keys)} priority (printed causelists/compliances/updates) + {len(active_rest)} active (2026+) + {0 if args.active_only else len(dormant_rest)} dormant.")
        if args.shards > 1:
            # Consistent per-key hashing ensures strictly disjoint, non-shifting shard slices
            for k in selected_keys:
                if (zlib.crc32(k.encode('utf-8')) % args.shards) == args.shard_index:
                    cases_to_scan.append((k, case_urls[k]))
        else:
            for k in selected_keys:
                cases_to_scan.append((k, case_urls[k]))

    shard_info = f" | Shard {args.shard_index}/{args.shards}" if args.shards > 1 else ""
    budget_info = f" | Max Budget: {args.max_minutes}m" if args.max_minutes > 0 else ""
    print(f"Selected {len(cases_to_scan)} cases to scan out of {len(case_urls)} total mapped cases (Workers: {args.workers}, Delay: {args.delay_min}-{args.delay_max}s, Baseline Init: {args.init_snapshots}{shard_info}{budget_info}).")

    from concurrent.futures import ThreadPoolExecutor, as_completed, FIRST_COMPLETED, wait
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry
    import urllib3.util.connection as urllib3_conn_util
    import urllib3.connection as urllib3_conn_mod
    import socket
    import threading

    lock = threading.Lock()
    thread_local = threading.local()

    def discover_phc_ips():
        """Discover reachable IPv4 backends for patnahighcourt.gov.in to balance load 50/50 across servers."""
        ips = []
        try:
            infos = socket.getaddrinfo('patnahighcourt.gov.in', 443, socket.AF_INET, socket.SOCK_STREAM)
            for info in infos:
                ip = info[4][0]
                if ip not in ips:
                    ips.append(ip)
        except Exception:
            pass
        if len(ips) < 2:
            for candidate in ('117.244.242.24', '164.100.130.28'):
                if candidate not in ips:
                    try:
                        with socket.create_connection((candidate, 443), timeout=3):
                            ips.append(candidate)
                    except Exception:
                        pass
        return ips

    phc_ips = discover_phc_ips() if args.workers > 1 else []
    if len(phc_ips) > 1:
        print(f"  [Dual-Server Balance] Distributing {args.workers} workers across {len(phc_ips)} Patna HC servers: {', '.join(phc_ips)}")
        _orig_create_connection = urllib3_conn_util.create_connection

        def _balanced_create_connection(address, *cargs, **ckwargs):
            host, port = address
            pinned = getattr(thread_local, 'pinned_ip', None)
            if pinned and host == 'patnahighcourt.gov.in':
                try:
                    return _orig_create_connection((pinned, port), *cargs, **ckwargs)
                except Exception:
                    thread_local.pinned_ip = None
            return _orig_create_connection(address, *cargs, **ckwargs)

        urllib3_conn_util.create_connection = _balanced_create_connection
        if hasattr(urllib3_conn_mod, 'create_connection'):
            urllib3_conn_mod.create_connection = _balanced_create_connection

    worker_counter = 0
    total_new = 0
    completed_count = 0
    success_count = 0
    error_count = 0
    consecutive_errors = 0
    shard_snapshots = {}
    shard_updates = []
    save_every = 1500 if len(cases_to_scan) > 1500 else (250 if len(cases_to_scan) > 500 else 25)
    quiet_progress = len(cases_to_scan) > 200
    delay_low = max(0.0, min(args.delay_min, args.delay_max))
    delay_high = max(delay_low, args.delay_max)
    deadline_ts = (run_start_ts + args.max_minutes * 60.0) if args.max_minutes and args.max_minutes > 0 else None

    def make_browser_session(warm=True):
        s = requests.Session()
        s.headers.update(HEADERS)
        retry = Retry(total=1, connect=1, read=0, status=1, backoff_factor=0.3, status_forcelist=[500, 502, 503, 504])
        adapter = HTTPAdapter(pool_connections=4, pool_maxsize=4, max_retries=retry)
        s.mount('https://', adapter)
        s.mount('http://', adapter)
        if warm:
            warmup_browser_session(s)
        return s

    def get_thread_session():
        nonlocal worker_counter
        s = getattr(thread_local, 'session', None)
        if s is None:
            with lock:
                w_idx = worker_counter
                worker_counter += 1
            if phc_ips:
                thread_local.pinned_ip = phc_ips[w_idx % len(phc_ips)]
            s = make_browser_session(warm=(args.workers <= 2))
            thread_local.session = s
        return s

    def record_case_result(ckey, updates, new_snap, is_initial, err):
        nonlocal total_new, completed_count, success_count, error_count, consecutive_errors
        completed_count += 1
        if err or new_snap is None:
            error_count += 1
            consecutive_errors += 1
            if err and error_count <= 20:
                print(f"[{completed_count}/{len(cases_to_scan)}] Error scanning {ckey}: {err}")
            return False

        consecutive_errors = 0
        success_count += 1
        snap_copy = None
        upd_copy = None
        with lock:
            snapshots[ckey] = new_snap
            if is_shard_mode:
                shard_snapshots[ckey] = new_snap

            if args.init_snapshots and is_initial:
                if not quiet_progress or completed_count % 250 == 0 or completed_count == len(cases_to_scan):
                    print(f"[{completed_count}/{len(cases_to_scan)}] Baseline initialized ({round(time.time()-run_start_ts,1)}s).")
            else:
                new_for_case = 0
                for upd in updates:
                    if upd["id"] not in updates_map:
                        updates_map[upd["id"]] = upd
                        existing_updates.insert(0, upd)
                        if is_shard_mode:
                            shard_updates.append(upd)
                        total_new += 1
                        new_for_case += 1
                        print(f"  + NEW: [{ckey}] {upd['title']}")
                if not quiet_progress or new_for_case > 0 or completed_count % 200 == 0 or completed_count == len(cases_to_scan):
                    print(f"[{completed_count}/{len(cases_to_scan)}] Elapsed {round(time.time()-run_start_ts,1)}s | {ckey} (+{new_for_case}, total new: {total_new})")

            if not is_shard_mode and success_count % save_every == 0:
                snap_copy = dict(snapshots)
                upd_copy = list(existing_updates[:300])

        if snap_copy is not None:
            save_snapshots(snap_copy)
            save_updates(upd_copy, min_date=args.min_date)
        return True

    if args.workers <= 1:
        browser_session = make_browser_session(warm=True)
        for idx, (ckey, curl) in enumerate(cases_to_scan):
            if deadline_ts and time.time() >= deadline_ts:
                print(f"\n[Budget] Soft time budget of {args.max_minutes}m reached after {completed_count}/{len(cases_to_scan)} cases. Saving progress cleanly.")
                break
            if consecutive_errors >= 12:
                print(f"\n[Circuit Breaker] {consecutive_errors} consecutive errors; stopping early to avoid overloading Patna High Court server and saving progress.")
                break
            if idx > 0 and delay_high > 0:
                time.sleep(random.uniform(delay_low, delay_high))

            is_initial = (ckey not in snapshots)
            single_snap = {ckey: dict(snapshots[ckey])} if ckey in snapshots else {}
            try:
                updates, new_snap = scan_case(
                    browser_session, ckey, curl, cases_db, single_snap,
                    args.api_key, assistants_db=assistants_db,
                    init_snapshots=args.init_snapshots,
                    recent_days=args.recent_days,
                    min_date=rolling_min_date,
                    shard_pdf_dir=args.shard_pdf_dir
                )
                ok = record_case_result(ckey, updates, new_snap, is_initial, None)
            except Exception as exc:
                ok = record_case_result(ckey, [], None, is_initial, exc)

            if not ok:
                if consecutive_errors in (3, 6, 9):
                    pause_s = 10.0 if consecutive_errors == 3 else 25.0
                    print(f"  [Backoff] {consecutive_errors} consecutive errors; pausing {pause_s:.0f}s and refreshing browser session...")
                    time.sleep(pause_s)
                    browser_session = make_browser_session(warm=True)
    else:
        def process_case(ckey, curl, single_snap, is_initial):
            if delay_high > 0:
                time.sleep(random.uniform(delay_low, delay_high))
            s = get_thread_session()
            try:
                updates, new_snap = scan_case(
                    s, ckey, curl, cases_db, single_snap,
                    args.api_key, assistants_db=assistants_db,
                    init_snapshots=args.init_snapshots,
                    recent_days=args.recent_days,
                    min_date=rolling_min_date,
                    shard_pdf_dir=args.shard_pdf_dir
                )
                return ckey, updates, new_snap, is_initial, None
            except Exception as exc:
                return ckey, [], None, False, exc

        max_inflight = max(1, args.workers)
        cb_limit = max(40, args.workers * 2)
        pending = set()
        case_iter = iter(cases_to_scan)
        exhausted = False
        stopped_early = False

        with ThreadPoolExecutor(max_workers=args.workers) as executor:
            while pending or (not exhausted and not stopped_early):
                while not exhausted and not stopped_early and len(pending) < max_inflight:
                    if deadline_ts and time.time() >= deadline_ts:
                        print(f"\n[Budget] Soft time budget of {args.max_minutes}m reached after {completed_count}/{len(cases_to_scan)} cases. Finishing in-flight requests and saving progress.")
                        stopped_early = True
                        break
                    if consecutive_errors >= cb_limit:
                        print(f"\n[Circuit Breaker] {consecutive_errors} consecutive errors; stopping new requests to avoid overloading Patna High Court server and saving progress.")
                        stopped_early = True
                        break
                    try:
                        ckey, curl = next(case_iter)
                    except StopIteration:
                        exhausted = True
                        break
                    is_init = (ckey not in snapshots)
                    s_snap = {ckey: dict(snapshots[ckey])} if not is_init else {}
                    pending.add(executor.submit(process_case, ckey, curl, s_snap, is_init))

                if not pending:
                    break

                done, pending = wait(pending, return_when=FIRST_COMPLETED)
                for future in done:
                    ckey, updates, new_snap, is_initial, err = future.result()
                    record_case_result(ckey, updates, new_snap, is_initial, err)

    duration_sec = round(time.time() - run_start_ts, 1)

    if args.shard_out:
        shard_payload = {
            "snapshots": shard_snapshots,
            "updates": shard_updates,
            "stats": {
                "shard_index": args.shard_index,
                "shards": args.shards,
                "cases_selected": len(cases_to_scan),
                "cases_scanned": success_count,
                "errors": error_count,
                "new_updates_added": total_new,
                "duration_seconds": duration_sec,
            }
        }
        atomic_write_json(args.shard_out, shard_payload, ensure_ascii=False)
        print(f"\nShard {args.shard_index}/{args.shards} done in {duration_sec}s! Scanned: {success_count}/{len(cases_to_scan)}. New updates: {total_new}. Errors: {error_count}.")
        return

    if len(cases_to_scan) > 0 and success_count == 0:
        print(f"\nAborted in {duration_sec}s: 0/{len(cases_to_scan)} cases succeeded (Errors: {error_count}). Preserving last valid snapshot/update metadata.")
        sys.exit(1)

    if args.all and len(case_urls) > 100:
        snapshots = {k: v for k, v in snapshots.items() if k in case_urls}

    existing_updates = existing_updates[:300]
    now_ist = datetime.now(IST)
    meta = {
        "baseline_epoch": BASELINE_EPOCH,
        "baseline_mode": "rolling",
        "rolling_baseline_at": now_ist.isoformat(),
        "min_date": rolling_min_date,
        "last_updated_at": now_ist.isoformat(),
        "last_updated_ist": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
        "cases_scanned": success_count,
        "total_cases": len(case_urls),
        "snapshots_count": len(snapshots),
        "new_updates_added": total_new,
        "total_updates": len(existing_updates),
        "duration_seconds": duration_sec,
        "status": "completed"
    }
    save_snapshots(snapshots)
    save_updates(existing_updates, meta=meta, min_date=args.min_date)
    prune_completed_compliances()
    print(f"\nDone in {duration_sec}s! Scanned: {success_count}/{len(cases_to_scan)}. Snapshots stored: {len(snapshots)}. Added {total_new} new update(s). Errors: {error_count}.")

if __name__ == "__main__":
    main()

