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
import argparse
from datetime import datetime, timedelta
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
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
    "Referer": "https://patnahighcourt.gov.in/",
    "Origin": "https://patnahighcourt.gov.in",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"
}

def load_case_urls():
    if not os.path.exists(CASE_URLS_PATH):
        return {}
    with open(CASE_URLS_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    m = re.search(r'const CASE_STATUS_URLS = ({[\s\S]*?});', content)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except Exception:
        entries = re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1))
        return dict(entries)

def load_cases_db():
    if not os.path.exists(CASES_DB_PATH):
        return {}
    with open(CASES_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    m = re.search(r'const CASES_DB = ({[\s\S]*?});', content)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except Exception:
        return {}

def load_assistants_db():
    if not os.path.exists(ASSISTANTS_DB_PATH):
        return {}
    with open(ASSISTANTS_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    m = re.search(r'const ASSISTANTS_DB\s*=\s*({[\s\S]*?});', content)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except Exception:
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
    with open(SNAPSHOTS_PATH, 'w', encoding='utf-8') as f:
        json.dump(snapshots, f, indent=2, ensure_ascii=False)

def load_existing_updates():
    if os.path.exists(OUTPUT_JS_PATH):
        try:
            with open(OUTPUT_JS_PATH, 'r', encoding='utf-8') as f:
                text = f.read()
            m = re.search(r'const CASE_UPDATES_DATA = (\[[\s\S]*?\]);', text)
            if m:
                return json.loads(m.group(1))
        except Exception:
            pass
    if os.path.exists(PROGRESS_PATH):
        try:
            with open(PROGRESS_PATH, 'r', encoding='utf-8') as f:
                return json.load(f)
        except Exception:
            pass
    return []

def save_updates(updates):
    # 1. Save JSON progress
    with open(PROGRESS_PATH, 'w', encoding='utf-8') as f:
        json.dump(updates, f, indent=2, ensure_ascii=False)
    
    # 2. Save JavaScript bundle
    js_content = f"""/* ============================================================
   PATNA HIGH COURT CASE UPDATES MASTER STORE
   Auto-synced repository of case updates detected by the
   daily background case status monitoring process.
   ============================================================ */

const CASE_UPDATES_DATA = {json.dumps(updates, indent=2, ensure_ascii=False)};

if (typeof window !== 'undefined') {{
  window.CASE_UPDATES_DATA = CASE_UPDATES_DATA;
}}
if (typeof module !== 'undefined' && module.exports) {{
  module.exports = {{ CASE_UPDATES_DATA }};
}}
"""
    with open(OUTPUT_JS_PATH, 'w', encoding='utf-8') as f:
        f.write(js_content)

def prune_completed_compliances(shared_compliances_path=COMPLIANCES_JS_PATH):
    """
    15-Day Auto-Pruning Rule:
    Reads court_portal/shared/compliances_data.js.
    Removes any compliance record marked 'complied' where the completion date
    is older than 15 days, keeping the remote dataset fast and lightweight.
    """
    if not os.path.exists(shared_compliances_path):
        return 0
    try:
        with open(shared_compliances_path, 'r', encoding='utf-8') as f:
            content = f.read()
        m = re.search(r'const COMPLIANCES_DATA = (\[[\s\S]*?\]);', content)
        if not m:
            return 0
        records = json.loads(m.group(1))
    except Exception as e:
        print(f"Warning: could not parse compliances_data.js: {e}")
        return 0

    now = datetime.now()
    cutoff_days = 15
    kept = []
    pruned_count = 0

    for r in records:
        if r.get('status') == 'complied':
            c_date_str = r.get('compliance_date') or r.get('completed_at')
            if c_date_str:
                try:
                    c_date = datetime.strptime(c_date_str.split('T')[0], '%Y-%m-%d')
                    if (now - c_date).total_seconds() > (cutoff_days * 86400):
                        pruned_count += 1
                        continue
                except Exception:
                    pass
        kept.append(r)

    if pruned_count > 0:
        header = """/* ============================================================
   PATNA HIGH COURT COMPLIANCE MASTER REPOSITORY
   Remote cloud-backed store for active time-bound court order
   compliances. Automatically maintained by the daily cloud workflow.
   Completed orders are pruned 15 days after completion to keep data light.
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
        with open(shared_compliances_path, 'w', encoding='utf-8') as f:
            f.write(header + json.dumps(kept, indent=2, ensure_ascii=False) + footer)
        print(f"[Remote Compliance Maintenance] Pruned {pruned_count} completed order(s) older than 15 days. Remaining active: {len(kept)}")
    else:
        print(f"[Remote Compliance Maintenance] Checked {len(records)} compliance record(s). All completed records are within 15-day retention window.")
    return pruned_count

def parse_date_dmy(raw):
    """Parses date string like '28-Oct-2026', '03-11-2026', '28/10/2026' into YYYY-MM-DD"""
    if not raw:
        return ""
    raw = raw.strip()
    month_names = {
        'jan': 1, 'feb': 2, 'mar': 3, 'apr': 4, 'may': 5, 'jun': 6,
        'jul': 7, 'aug': 8, 'sep': 9, 'oct': 10, 'nov': 11, 'dec': 12
    }
    # 28-Oct-2026 or 28-October-2026
    m = re.match(r'^(\d{1,2})[-/ ]([A-Za-z]+)[-/ ](\d{4})$', raw)
    if m:
        day, mon_str, year = int(m.group(1)), m.group(2)[:3].lower(), int(m.group(3))
        if mon_str in month_names:
            return f"{year:04d}-{month_names[mon_str]:02d}-{day:02d}"
    
    # 28-10-2026 or 28/10/2026
    m = re.match(r'^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$', raw)
    if m:
        d, mon, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mon <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mon:02d}-{d:02d}"
    
    # YYYY-MM-DD
    m = re.match(r'^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$', raw)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    
    return raw

def parse_status_page(html_text):
    """
    Parses a Patna High Court Case Status page HTML.
    Returns:
      documents: list of dicts
      ao_filings: list of dicts
      orders: list of dicts (with button submit names)
      judgments: list of dicts
      proceedings: list of dicts
      metadata: dict of case header info
    """
    soup = BeautifulSoup(html_text, 'html.parser')
    
    # Hidden form fields
    viewstate = ""
    eventvalidation = ""
    viewstategen = ""
    vs_el = soup.find('input', id='__VIEWSTATE')
    if vs_el: viewstate = vs_el.get('value', '')
    ev_el = soup.find('input', id='__EVENTVALIDATION')
    if ev_el: eventvalidation = ev_el.get('value', '')
    vsg_el = soup.find('input', id='__VIEWSTATEGENERATOR')
    if vsg_el: viewstategen = vsg_el.get('value', '')

    # 1. Documents Received (ctl00_MainContent_gvCD)
    documents = []
    doc_table = soup.find(id='ctl00_MainContent_gvCD')
    if doc_table:
        for tr in doc_table.find_all('tr')[1:]:
            tds = [td.get_text(strip=True) for td in tr.find_all('td')]
            if len(tds) >= 6:
                doc_type, letter_no, letter_dt, recv_dt, recv_from, hc_ref = tds[:6]
                if doc_type and doc_type != 'NO RECORDS':
                    documents.append({
                        "doc_type": doc_type,
                        "letter_no": letter_no,
                        "letter_date": parse_date_dmy(letter_dt),
                        "receiving_date": parse_date_dmy(recv_dt),
                        "received_from": recv_from,
                        "hc_ref_no": hc_ref,
                        "key": f"{hc_ref}_{recv_dt}_{doc_type}"
                    })

    # 2. AO Filings (ctl00_MainContent_gvAO)
    ao_filings = []
    ao_table = soup.find(id='ctl00_MainContent_gvAO')
    if ao_table:
        for tr in ao_table.find_all('tr')[1:]:
            tds = [td.get_text(strip=True) for td in tr.find_all('td')]
            if len(tds) >= 5:
                ao_no, filing_dt, filed_by, adv_name, doc_type = tds[:5]
                if ao_no and ao_no != 'NO RECORDS':
                    ao_filings.append({
                        "ao_number": ao_no,
                        "filing_date": parse_date_dmy(filing_dt),
                        "filed_by": filed_by,
                        "advocate_name": adv_name,
                        "document_type": doc_type,
                        "key": ao_no
                    })

    # 3. Orders (ctl00_MainContent_gvOrders1)
    orders = []
    orders_table = soup.find(id='ctl00_MainContent_gvOrders1')
    if orders_table:
        for tr in orders_table.find_all('tr')[1:]:
            tds = tr.find_all('td')
            if len(tds) >= 6:
                txts = [td.get_text(strip=True) for td in tds]
                if txts[0] and 'no record' not in txts[0].lower():
                    btn = tr.find('input', type='submit')
                    btn_name = btn['name'] if btn else ""
                    orders.append({
                        "order_number": txts[0],
                        "case_number": txts[1] if len(txts) > 1 else "",
                        "petitioner": txts[2] if len(txts) > 2 else "",
                        "respondent": txts[3] if len(txts) > 3 else "",
                        "order_date": parse_date_dmy(txts[4]) if len(txts) > 4 else "",
                        "email_sent": txts[5] if len(txts) > 5 else "",
                        "button_name": btn_name,
                        "key": f"ord_{txts[0]}_{parse_date_dmy(txts[4])}"
                    })

    # 4. Judgments (ctl00_MainContent_gvJudgment1)
    judgments = []
    judg_table = soup.find(id='ctl00_MainContent_gvJudgment1')
    if judg_table:
        for tr in judg_table.find_all('tr')[1:]:
            tds = tr.find_all('td')
            if len(tds) >= 3:
                txts = [td.get_text(strip=True) for td in tds]
                if txts[0] and 'record not found' not in txts[0].lower():
                    btn = tr.find('input', type='submit')
                    btn_name = btn['name'] if btn else ""
                    judgments.append({
                        "judgment_number": txts[0],
                        "judgment_date": parse_date_dmy(txts[1]) if len(txts) > 1 else "",
                        "button_name": btn_name,
                        "key": f"jdg_{txts[0]}_{parse_date_dmy(txts[1])}"
                    })

    # 5. Proceedings / Next Listing (ctl00_MainContent_gvProceedings)
    proceedings = []
    proc_table = soup.find(id='ctl00_MainContent_gvProceedings')
    if proc_table:
        for tr in proc_table.find_all('tr')[1:]:
            tds = [td.get_text(strip=True) for td in tr.find_all('td')]
            if len(tds) >= 5:
                court, purpose, listing_dt, action, next_dt = tds[:5]
                proceedings.append({
                    "court": court,
                    "purpose": purpose,
                    "listing_date": parse_date_dmy(listing_dt),
                    "action": action,
                    "next_listing_date": parse_date_dmy(next_dt)
                })

    form_tokens = {
        "viewstate": viewstate,
        "eventvalidation": eventvalidation,
        "viewstategen": viewstategen
    }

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
        resp = session.post(page_url, data=post_data, headers=HEADERS, verify=False, timeout=25)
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

def rule_based_order_analyzer(text, order_date_str=""):
    """
    Heuristic legal parser as fallback or supplement to Gemini.
    Detects judicial directions, listings, deadlines, and benched orders.
    """
    summary = "Court order recorded on proceedings."
    directions = ""
    has_directions = False
    deadline_date = ""

    lines = [l.strip() for l in text.splitlines() if l.strip()]
    
    # 1. Search for listing directions e.g. "List this case on 03.11.2026", "put up on 15-12-2026"
    m_list = re.search(r'(?:list|put\s*up|place)\s+(?:this\s+case|the\s+matter|under\s+the\s+heading)?\s*(?:on|for\s+hearing\s+on)?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})', text, re.IGNORECASE)
    if m_list:
        has_directions = True
        raw_dt = m_list.group(1)
        deadline_date = parse_date_dmy(raw_dt)
        directions = f"List this case on {raw_dt} for further hearing."

    # 2. Search for weeks duration e.g. "within four weeks", "within 4 weeks"
    m_weeks = re.search(r'within\s+([a-zA-Z0-9]+)\s+weeks?', text, re.IGNORECASE)
    if m_weeks and not deadline_date and order_date_str:
        num_map = {'one':1, 'two':2, 'three':3, 'four':4, 'six':6, 'eight':8}
        w_val = m_weeks.group(1).lower()
        w_int = num_map.get(w_val, None)
        if not w_int and w_val.isdigit():
            w_int = int(w_val)
        if w_int:
            try:
                base_dt = datetime.strptime(order_date_str, '%Y-%m-%d')
                comp_dt = base_dt + timedelta(weeks=w_int)
                deadline_date = comp_dt.strftime('%Y-%m-%d')
                has_directions = True
                directions += f" Compliance directed within {w_val} weeks (by {deadline_date})."
            except Exception:
                pass

    # 3. Detect key judicial actions
    actions_found = []
    if re.search(r'\breconstruct(?:ed)?\s+paperbook', text, re.IGNORECASE):
        actions_found.append("Heard on reconstructed paperbooks")
    if re.search(r'\bcall\s+for\s+(?:the\s+)?(?:lower\s+court\s+records?|lcr)\b', text, re.IGNORECASE):
        actions_found.append("Call for Lower Court Records (LCR)")
        has_directions = True
    if re.search(r'\bissue\s+notice\b', text, re.IGNORECASE):
        actions_found.append("Issue notice to respondent(s)")
        has_directions = True
    if re.search(r'\bfile\s+(?:counter\s+affidavit|rejoinder|written\s+statement)\b', text, re.IGNORECASE):
        actions_found.append("File affidavit / counter statement")
        has_directions = True

    if actions_found:
        summary = "; ".join(actions_found) + "."
    elif lines:
        # Pick relevant paragraph
        for para in lines[-8:]:
            if len(para) > 30 and not para.startswith("=") and not para.startswith("CORAM"):
                summary = para
                break

    return {
        "gemini_summary": summary,
        "has_directions": has_directions,
        "directions": directions.strip() or ("Action required as directed in court order." if has_directions else ""),
        "deadline_date": deadline_date
    }

def analyze_order_with_gemini(text, order_date_str, api_key=None):
    """
    Sends the extracted order text to Gemini for professional legal summarization,
    directive identification, and deadline calculation.
    """
    if not api_key:
        api_key = os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY')

    if not api_key:
        print("  [Gemini] No GEMINI_API_KEY provided; using rule-based legal analyzer.")
        return rule_based_order_analyzer(text, order_date_str)

    prompt = f"""You are a specialized legal clerk analyzing a court order from the High Court of Judicature at Patna.
Order Date: {order_date_str or 'Unknown'}

Here is the full text of the court order:
\"\"\"
{text[:12000]}
\"\"\"

Please analyze this court order and return ONLY a valid JSON object with the following fields:
1. "summary": A clear, professional 2-3 sentence summary of what the court ordered or recorded.
2. "has_directions": Boolean true if the court gave any directions, compliance instructions, scheduled next hearing, called for records, directed filing, or set conditions; false if purely disposed/adjourned with no orders.
3. "directions": Specific text of the directions issued by the Court (e.g. "List this case on 03.11.2026 for hearing", "Issue notice returnable in 4 weeks", "Lower court records be requisitioned").
4. "deadline_date": The deadline date in YYYY-MM-DD format if a specific date or period is stated (calculate date if given as "within X weeks" from order date). If no date can be identified, set to null.

Output JSON format ONLY:
{{
  "summary": "...",
  "has_directions": true,
  "directions": "...",
  "deadline_date": "YYYY-MM-DD"
}}"""

    try:
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        model = genai.GenerativeModel('gemini-1.5-flash')
        response = model.generate_content(prompt)
        resp_text = response.text.strip()
        
        # Clean JSON markdown if wrapped
        if resp_text.startswith("```"):
            resp_text = re.sub(r'^```(?:json)?\s*', '', resp_text)
            resp_text = re.sub(r'\s*```$', '', resp_text)
        
        parsed = json.loads(resp_text)
        return {
            "gemini_summary": parsed.get("summary", ""),
            "has_directions": bool(parsed.get("has_directions", False)),
            "directions": parsed.get("directions", ""),
            "deadline_date": parsed.get("deadline_date") or ""
        }
    except Exception as e:
        print(f"  [Gemini API Error]: {e}. Falling back to rule-based parser.")
        return rule_based_order_analyzer(text, order_date_str)

def scan_case(session, case_key, status_url, cases_db, snapshots, api_key=None, sample_html=None, assistants_db=None):
    """
    Scans a single case for changes against stored snapshot.
    Returns: list of new update events.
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

    da_name = ""
    if assistants_db:
        da_name = assistants_db.get(f"{case_no}/{case_year}", "") or assistants_db.get(case_no, "")

    db_entry = cases_db.get(case_key, {})
    appellant = db_entry.get('appellant', '')
    respondent = db_entry.get('respondent', '')

    html_text = ""
    if sample_html:
        with open(sample_html, 'r', encoding='utf-8') as f:
            html_text = f.read()
    else:
        try:
            resp = session.get(status_url, headers=HEADERS, verify=False, timeout=15)
            if resp.status_code == 200:
                html_text = resp.text
            else:
                print(f"  HTTP {resp.status_code} for {case_key}")
                return []
        except Exception as e:
            print(f"  Failed to fetch status page for {case_key}: {e}")
            return []

    documents, ao_filings, orders, judgments, proceedings, form_tokens = parse_status_page(html_text)

    # Load existing snapshot for this case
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
    now_iso = datetime.now().isoformat()

    # 1. Check New Documents Received
    for doc in documents:
        if doc["key"] not in known_doc_keys:
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_doc_{int(time.time()*1000)%1000000}"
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
                "has_directions": False,
                "directions": "",
                "deadline_date": "",
                "details": details
            })

    # 2. Check New AO Filings
    for ao in ao_filings:
        if ao["key"] not in known_ao_keys:
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_ao_{int(time.time()*1000)%1000000}"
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
                "has_directions": False,
                "directions": "",
                "deadline_date": "",
                "details": details
            })

    # 3. Check New Orders
    for ord_item in orders:
        if ord_item["key"] not in known_ord_keys:
            print(f"  [Order Detected]: {case_key} Order No. {ord_item['order_number']} dt. {ord_item['order_date']}")
            pdf_fname = f"{case_code}_{case_no}_{case_year}_Order_{ord_item['order_number']}.pdf"
            pdf_path = os.path.join(PDF_DIR, pdf_fname)
            
            # Download PDF if button name is available and not already downloaded
            extracted_text = ""
            if not os.path.exists(pdf_path) and ord_item.get("button_name"):
                download_order_pdf(session, status_url, form_tokens, ord_item["button_name"], pdf_path)
            
            if os.path.exists(pdf_path):
                extracted_text = extract_pdf_text(pdf_path)

            # Analyze order text with Gemini
            analysis = analyze_order_with_gemini(extracted_text, ord_item['order_date'], api_key)
            
            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_ord{ord_item['order_number']}"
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
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "pdf_filename": pdf_fname if os.path.exists(pdf_path) else "",
                "gemini_summary": analysis["gemini_summary"],
                "has_directions": analysis["has_directions"],
                "directions": analysis["directions"],
                "deadline_date": analysis["deadline_date"],
                "action_required": "Compliance / Next Listing Registration" if analysis["has_directions"] else "Review",
                "details": details
            })

    # 4. Check New Judgments
    for jdg in judgments:
        if jdg["key"] not in known_jdg_keys:
            pdf_fname = f"{case_code}_{case_no}_{case_year}_Judgment_{jdg['judgment_number']}.pdf"
            pdf_path = os.path.join(PDF_DIR, pdf_fname)
            extracted_text = ""
            if not os.path.exists(pdf_path) and jdg.get("button_name"):
                download_order_pdf(session, status_url, form_tokens, jdg["button_name"], pdf_path)
            if os.path.exists(pdf_path):
                extracted_text = extract_pdf_text(pdf_path)

            analysis = analyze_order_with_gemini(extracted_text, jdg['judgment_date'], api_key)

            upd_id = f"upd_{case_code.lower()}{case_no}_{case_year}_jdg{jdg['judgment_number']}"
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
                "update_type": "judgment",
                "title": f"New Judgment Passed ({jdg['judgment_number']})",
                "judgment_number": jdg['judgment_number'],
                "judgment_date": jdg['judgment_date'],
                "detected_at": now_iso,
                "status": "new",
                "order_url": status_url,
                "pdf_filename": pdf_fname if os.path.exists(pdf_path) else "",
                "gemini_summary": analysis["gemini_summary"],
                "has_directions": analysis["has_directions"],
                "directions": analysis["directions"],
                "deadline_date": analysis["deadline_date"],
                "action_required": "Compliance Review" if analysis["has_directions"] else "Information",
                "details": f"Judgment No: {jdg['judgment_number']}, Date: {jdg['judgment_date']}"
            })

    # Update snapshot for this case
    snapshots[case_key] = {
        "documents": [d["key"] for d in documents],
        "ao_filings": [a["key"] for a in ao_filings],
        "orders": [o["key"] for o in orders],
        "judgments": [j["key"] for j in judgments],
        "last_listing_date": proceedings[0]["next_listing_date"] if proceedings else last_listing,
        "last_scanned_at": now_iso
    }

    return new_updates

def main():
    parser = argparse.ArgumentParser(description="Patna High Court Case Status Monitor & Order AI")
    parser.add_argument('--single-case', type=str, help="Specific case key to scan (e.g. FA/227/1966)")
    parser.add_argument('--limit', type=int, default=10, help="Maximum number of cases to check in this run")
    parser.add_argument('--test-sample', type=str, help="Path to offline HTML sample file for verification")
    parser.add_argument('--api-key', type=str, help="Google Gemini API key")
    parser.add_argument('--init-snapshots', action='store_true', help="Initialize baseline snapshots without creating duplicate events")
    parser.add_argument('--workers', type=int, default=4, help="Concurrent worker threads (default: 4)")
    parser.add_argument('--all', action='store_true', help="Scan all mapped cases")
    parser.add_argument('--prune-only', action='store_true', help="Only run compliance 15-day auto-pruning maintenance and exit")
    args = parser.parse_args()

    print("============================================================")
    print("Patna High Court Case Status & Order AI Background Monitor")
    print("============================================================")

    # 1. Always run remote compliance 15-day pruning maintenance
    prune_completed_compliances()
    if args.prune_only:
        print("Prune-only mode complete.")
        return

    case_urls = load_case_urls()
    cases_db = load_cases_db()
    assistants_db = load_assistants_db()
    snapshots = load_snapshots()
    existing_updates = load_existing_updates()
    updates_map = {u["id"]: u for u in existing_updates}

    session = requests.Session()
    session.headers.update(HEADERS)

    if args.test_sample:
        sample_path = args.test_sample
        print(f"Running in offline TEST mode using sample: {sample_path}")
        target_case = args.single_case or "FA/227/1966"
        sample_updates = scan_case(session, target_case, "https://patnahighcourt.gov.in/", cases_db, snapshots, args.api_key, sample_html=sample_path, assistants_db=assistants_db)
        print(f"Test run completed. Detected {len(sample_updates)} potential updates.")
        for u in sample_updates:
            print(f"  [{u['update_type'].upper()}] {u['title']} (DA: {u.get('dealing_assistant')})")
            if u.get('has_directions'):
                print(f"     Direction: {u.get('directions')}")
                print(f"     Deadline:  {u.get('deadline_date')}")
        return

    # Normal execution against mapped cases
    cases_to_scan = []
    if args.single_case:
        if args.single_case in case_urls:
            cases_to_scan = [(args.single_case, case_urls[args.single_case])]
        else:
            print(f"Error: {args.single_case} not found in shared/case_urls.js")
            sys.exit(1)
    elif args.all:
        cases_to_scan = list(case_urls.items())
    else:
        # Prioritize cases that haven't been scanned recently
        sorted_keys = sorted(
            case_urls.keys(),
            key=lambda k: snapshots.get(k, {}).get("last_scanned_at", "1970-01-01")
        )
        for k in sorted_keys[:args.limit]:
            cases_to_scan.append((k, case_urls[k]))

    print(f"Selected {len(cases_to_scan)} cases to scan (Workers: {args.workers}, Baseline Init: {args.init_snapshots}).")

    from concurrent.futures import ThreadPoolExecutor, as_completed
    import threading

    lock = threading.Lock()
    total_new = 0
    completed_count = 0

    def process_case(ckey, curl):
        s = requests.Session()
        s.headers.update(HEADERS)
        try:
            with lock:
                is_initial = (ckey not in snapshots)
                # Pass a copy of the case snapshot
                snap_copy = dict(snapshots.get(ckey, {}))
            
            # Run scan
            updates = scan_case(s, ckey, curl, cases_db, snapshots, args.api_key, assistants_db=assistants_db)
            return ckey, updates, is_initial, None
        except Exception as exc:
            return ckey, [], False, exc

    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = {executor.submit(process_case, ckey, curl): ckey for (ckey, curl) in cases_to_scan}
        for future in as_completed(futures):
            completed_count += 1
            ckey, updates, is_initial, err = future.result()
            
            if err:
                print(f"[{completed_count}/{len(cases_to_scan)}] Error scanning {ckey}: {err}")
                continue

            with lock:
                if args.init_snapshots and is_initial:
                    print(f"[{completed_count}/{len(cases_to_scan)}] Baseline snapshot initialized for {ckey} ({len(snapshots.get(ckey,{}).get('orders',[]))} orders, {len(snapshots.get(ckey,{}).get('documents',[]))} docs).")
                else:
                    new_for_case = 0
                    for upd in updates:
                        if upd["id"] not in updates_map:
                            updates_map[upd["id"]] = upd
                            existing_updates.insert(0, upd)
                            total_new += 1
                            new_for_case += 1
                            print(f"  + NEW: {upd['title']}")
                    print(f"[{completed_count}/{len(cases_to_scan)}] Scanned {ckey} ({new_for_case} new updates).")

                # Periodically save snapshots every 20 cases
                if completed_count % 20 == 0:
                    save_snapshots(snapshots)
                    save_updates(existing_updates)

    # Final save
    save_snapshots(snapshots)
    save_updates(existing_updates)
    prune_completed_compliances()
    print(f"\nDone! Baseline snapshots saved ({len(snapshots)} cases). Added {total_new} new case update(s). Total updates in store: {len(existing_updates)}")

if __name__ == "__main__":
    main()

