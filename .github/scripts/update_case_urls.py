#!/usr/bin/env python3
"""
Patna High Court Case Status URL & Database Sync
------------------------------------------------
1. Connects to Supabase and retrieves all case_records.
2. Identifies any newly added cases not yet indexed in shared/case_urls.js.
3. Automatically queries patnahighcourt.gov.in for their status URLs.
4. Updates data_json.case_status_url in Supabase for each new case.
5. Updates shared/case_urls.js with the new permanent direct status URLs.
"""

import os
import sys
import re
import json
import time
import ssl
import http.cookiejar
import urllib.request
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SHARED_DIR = os.path.join(BASE_DIR, 'shared')
DB_JS_PATH = os.path.join(SHARED_DIR, 'db.js')
CASE_URLS_PATH = os.path.join(SHARED_DIR, 'case_urls.js')

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
    "Referer": "https://patnahighcourt.gov.in/",
    "Origin": "https://patnahighcourt.gov.in",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
}

def get_supabase_credentials():
    with open(DB_JS_PATH, 'r', encoding='utf-8') as f:
        js = f.read()
    supa_url = re.search(r"SUPA_URL\s*=\s*['\"]([^'\"]+)['\"]", js).group(1)
    supa_key = re.search(r"SUPA_KEY\s*=\s*['\"]([^'\"]+)['\"]", js).group(1)
    return supa_url, supa_key

def fetch_supabase_records(supa_url, supa_key):
    headers = {
        'apikey': supa_key,
        'Authorization': f'Bearer {supa_key}',
        'Content-Type': 'application/json'
    }
    records = []
    limit = 1000
    offset = 0
    while True:
        url = f"{supa_url}/rest/v1/case_records?select=id,case_type,case_no,case_year,appellant,respondent,data_json&order=id.desc&limit={limit}&offset={offset}"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, context=CTX) as resp:
            data = json.loads(resp.read().decode('utf-8'))
            if not data:
                break
            records.extend(data)
            if len(data) < limit:
                break
            offset += limit
    return records

def _extract_js_object(content, var_name):
    m = re.search(rf'(?:const|let|var)\s+{re.escape(var_name)}\s*=\s*\{{', content)
    if not m:
        return None
    start = m.end() - 1
    depth = 0
    in_str = False
    str_ch = ''
    escaped = False
    for i in range(start, len(content)):
        ch = content[i]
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
            elif ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(content[start:i + 1])
                    except Exception:
                        return None
    return None

def load_case_urls():
    if not os.path.exists(CASE_URLS_PATH):
        return {}
    with open(CASE_URLS_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    parsed = _extract_js_object(content, 'CASE_STATUS_URLS')
    if isinstance(parsed, dict):
        return parsed
    m = re.search(r'const CASE_STATUS_URLS = ({[\s\S]*?});', content)
    if not m:
        return {}
    entries = re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1))
    return dict(entries)

def _extract_hidden_field(soup, field_id, html):
    el = soup.find(id=field_id) if soup else None
    if el and el.get('value') is not None:
        return el.get('value')
    m = re.search(rf'id="{re.escape(field_id)}"[^>]*value="([^"]*)"', html)
    return m.group(1) if m else None

def fetch_single_case_url(case_no, case_year, max_retries=3):
    try:
        from bs4 import BeautifulSoup
    except ImportError:
        BeautifulSoup = None
    for attempt in range(max_retries):
        try:
            cj = http.cookiejar.CookieJar()
            opener = urllib.request.build_opener(
                urllib.request.HTTPCookieProcessor(cj),
                urllib.request.HTTPSHandler(context=CTX)
            )
            # Step 1: GET homepage to retrieve Session, ViewState, and Captcha cookie
            req = urllib.request.Request("https://patnahighcourt.gov.in/", headers=HEADERS)
            html = opener.open(req, timeout=12).read().decode("utf-8", "ignore")
            
            captcha = ""
            for c in cj:
                if "captcha" in c.name.lower():
                    captcha = c.value
                    break
                    
            if not captcha:
                time.sleep(0.5)
                continue
                
            soup = BeautifulSoup(html, "html.parser") if BeautifulSoup else None
            vs_val = _extract_hidden_field(soup, "__VIEWSTATE", html)
            ev_val = _extract_hidden_field(soup, "__EVENTVALIDATION", html)
            vsg_val = _extract_hidden_field(soup, "__VIEWSTATEGENERATOR", html)
            
            if not vs_val or not ev_val or not vsg_val:
                time.sleep(0.5)
                continue
                
            post_data = {
                "__EVENTTARGET": "",
                "__EVENTARGUMENT": "",
                "__VIEWSTATE": vs_val,
                "__VIEWSTATEGENERATOR": vsg_val,
                "__VIEWSTATEENCRYPTED": "",
                "__EVENTVALIDATION": ev_val,
                "ctl00$txtSearch": "",
                "ctl00$MainContent$ddlCTypeCivil": "1", # First Appeal
                "ctl00$MainContent$txtCaseNoCivil": str(case_no),
                "ctl00$MainContent$txtCaseYear": str(case_year),
                "ctl00$MainContent$txtCaptchaCv": captcha,
                "ctl00$MainContent$btnSearchCivil": "Search"
            }
            
            encoded = urllib.parse.urlencode(post_data).encode("utf-8")
            post_req = urllib.request.Request("https://patnahighcourt.gov.in/", data=encoded, headers=HEADERS)
            resp = opener.open(post_req, timeout=15)
            final_url = resp.geturl()
            
            if "CaseStatus" in final_url:
                return final_url
            elif "case_not_found" in final_url or "error.htm" in final_url:
                return None
            else:
                return None
        except Exception:
            time.sleep(0.6)
    return None

def update_supabase_record(supa_url, supa_key, record_id, data_json):
    headers = {
        'apikey': supa_key,
        'Authorization': f'Bearer {supa_key}',
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
    }
    url = f"{supa_url}/rest/v1/case_records?id=eq.{record_id}"
    req = urllib.request.Request(
        url,
        data=json.dumps({'data_json': data_json}).encode('utf-8'),
        headers=headers,
        method='PATCH'
    )
    with urllib.request.urlopen(req, context=CTX, timeout=15) as resp:
        return resp.status in (200, 204)

def save_case_urls(urls_dict):
    formatted_entries = []
    for k in sorted(urls_dict.keys(), key=lambda x: (
        int(x.split('/')[2]) if len(x.split('/')) == 3 and x.split('/')[2].isdigit() else 0,
        int(x.split('/')[1]) if len(x.split('/')) >= 2 and x.split('/')[1].isdigit() else 0
    )):
        formatted_entries.append(f'  "{k}": "{urls_dict[k]}"')
        
    entries_str = ",\n".join(formatted_entries)
    js_content = f"""/* ============================================================
   PATNA HIGH COURT CASE STATUS DIRECT URL LOOKUP
   Auto-generated permanent URLs for official Case Status pages.
   Bypasses captcha & search form directly in new browser tabs.
   ============================================================ */

const CASE_STATUS_URLS = {{
{entries_str}
}};

/**
 * Returns the permanent Patna High Court direct Case Status URL for a given case.
 * Falls back to the main portal if the specific case status URL is not indexed.
 */
function normalizeUrlTypeCode(caseType) {{
  const s = String(caseType || '').trim().toUpperCase();
  if (!s || s === 'FA' || s.includes('FIRST APPEAL')) return 'FA';
  if (s === 'MA' || s.includes('MISC')) return 'MA';
  if (s === 'SA' || s.includes('SECOND APPEAL')) return 'SA';
  if (s === 'CA' || s.includes('CIVIL APPEAL')) return 'CA';
  if (s.includes('REVIEW')) return 'C.R.';
  if (s.includes('REVISION')) return 'CR';
  return s.replace(/\\s+/g, '');
}}

function escUrlAttr(str) {{
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}}

function getCaseStatusUrl(caseType, caseNo, caseYear) {{
  if (!caseNo) return "https://patnahighcourt.gov.in/";
  const code = normalizeUrlTypeCode(caseType);
  const cleanNo = String(caseNo).replace(/^(FA|MA|SA|CA|C\\.R\\.|CR)[\\/\\s-]*/i, '').trim();
  const cleanYear = String(caseYear || '').trim();
  const primaryKey = cleanYear ? `${{code}}/${{cleanNo}}/${{cleanYear}}` : `${{code}}/${{cleanNo}}`;
  const faFallbackKey = cleanYear ? `FA/${{cleanNo}}/${{cleanYear}}` : `FA/${{cleanNo}}`;
  const candidates = primaryKey === faFallbackKey ? [primaryKey] : [primaryKey, faFallbackKey];
  
  if (typeof CASE_STATUS_URLS !== 'undefined') {{
    for (const k of candidates) {{
      if (CASE_STATUS_URLS[k]) return CASE_STATUS_URLS[k];
    }}
  }}

  // Check dynamic localStorage cache (populated from Supabase case_records or recent additions)
  try {{
    const dynUrls = JSON.parse(localStorage.getItem('phc_case_status_urls') || '{{}}');
    for (const k of candidates) {{
      if (dynUrls[k]) return dynUrls[k];
    }}
  }} catch(e) {{}}

  return "https://patnahighcourt.gov.in/";
}}

/**
 * Registers a case status URL into both the runtime memory dictionary and local storage cache.
 */
function registerCaseStatusUrl(caseType, caseNo, caseYear, url) {{
  if (!caseNo || !url || !/^https?:\\/\\//i.test(String(url).trim())) return;
  const code = normalizeUrlTypeCode(caseType);
  const cleanNo = String(caseNo).replace(/^(FA|MA|SA|CA|C\\.R\\.|CR)[\\/\\s-]*/i, '').trim();
  const cleanYear = String(caseYear || '').trim();
  const key = cleanYear ? `${{code}}/${{cleanNo}}/${{cleanYear}}` : `${{code}}/${{cleanNo}}`;
  if (typeof CASE_STATUS_URLS !== 'undefined') {{
    CASE_STATUS_URLS[key] = url;
  }}
  try {{
    const dynUrls = JSON.parse(localStorage.getItem('phc_case_status_urls') || '{{}}');
    dynUrls[key] = url;
    localStorage.setItem('phc_case_status_urls', JSON.stringify(dynUrls));
  }} catch(e) {{}}
}}

/**
 * Generates an HTML anchor tag that opens the official Case Status page in a new tab.
 */
function getCaseStatusLinkHtml(caseType, caseNo, caseYear, label, extraClass) {{
  const rawUrl = getCaseStatusUrl(caseType, caseNo, caseYear);
  const url = /^https?:\\/\\//i.test(rawUrl) ? rawUrl : 'https://patnahighcourt.gov.in/';
  const code = normalizeUrlTypeCode(caseType);
  const text = label || `${{code}} ${{caseNo}}/${{caseYear}}`;
  const cls = extraClass || 'case-status-link';
  const isDirect = url.includes('/CaseStatus/');
  const title = isDirect 
    ? 'Open official Patna High Court Case Status in new tab' 
    : 'Open Patna High Court portal in new tab';
  return `<a href="${{escUrlAttr(url)}}" target="_blank" rel="noopener noreferrer" class="${{escUrlAttr(cls)}}" title="${{escUrlAttr(title)}}">${{escUrlAttr(text)}} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.75em;margin-left:3px;"></i></a>`;
}}

// Global exposure
if (typeof window !== 'undefined') {{
  window.CASE_STATUS_URLS = CASE_STATUS_URLS;
  window.getCaseStatusUrl = getCaseStatusUrl;
  window.registerCaseStatusUrl = registerCaseStatusUrl;
  window.getCaseStatusLinkHtml = getCaseStatusLinkHtml;
}}
"""
    with open(CASE_URLS_PATH, 'w', encoding='utf-8') as f:
        f.write(js_content)

CASES_DB_PATH = os.path.join(SHARED_DIR, 'cases_db.js')

def sync_cases_db(records):
    if not os.path.exists(CASES_DB_PATH):
        return
    with open(CASES_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    cases = _extract_js_object(content, 'CASES_DB')
    if not isinstance(cases, dict):
        return
    valid_keys = set()
    added = 0
    for r in records:
        c_type = 'FA' if (r.get('case_type') or 'First Appeal') == 'First Appeal' else r.get('case_type')
        if c_type != 'FA': continue
        c_no = str(r.get('case_no') or '').strip()
        c_year = str(r.get('case_year') or '').strip()
        if not c_no or not c_year: continue
        key = f"FA/{c_no}/{c_year}"
        valid_keys.add(key)
        if key not in cases:
            cases[key] = {
                'appellant': r.get('appellant') or '',
                'respondent': r.get('respondent') or ''
            }
            added += 1
    removed = 0
    if len(valid_keys) > 100:
        stale = [k for k in list(cases.keys()) if k not in valid_keys]
        for k in stale:
            del cases[k]
            removed += 1
    if added > 0 or removed > 0:
        formatted = []
        for k in sorted(cases.keys(), key=lambda x: (
            int(x.split('/')[2]) if len(x.split('/')) == 3 and x.split('/')[2].isdigit() else 0,
            int(x.split('/')[1]) if len(x.split('/')) >= 2 and x.split('/')[1].isdigit() else 0
        )):
            val = json.dumps(cases[k], ensure_ascii=False)
            formatted.append(f'  "{k}": {val}')
        entries_str = ',\n'.join(formatted)
        new_js = f"const CASES_DB = {{\n{entries_str}\n}};\n\nif (typeof window !== 'undefined') {{\n  window.CASES_DB = CASES_DB;\n}}\n"
        with open(CASES_DB_PATH, 'w', encoding='utf-8') as f:
            f.write(new_js)
        print(f"✓ Synced shared/cases_db.js (+{added}, -{removed}, Total: {len(cases)}).")

def main():
    print("=== Starting Patna High Court Case Status URL Sync ===")
    supa_url, supa_key = get_supabase_credentials()
    print("Connecting to Supabase to fetch all case records...")
    records = fetch_supabase_records(supa_url, supa_key)
    print(f"Total case records in Supabase: {len(records)}")

    sync_cases_db(records)

    known_urls = load_case_urls()
    print(f"Existing URLs in shared/case_urls.js: {len(known_urls)}")

    valid_fa_keys = set()
    to_fetch = []
    seen_fetch_keys = set()
    for r in records:
        c_type = 'FA' if (r.get('case_type') or 'First Appeal') == 'First Appeal' else r.get('case_type')
        if c_type != 'FA':
            continue
        c_no = str(r.get('case_no') or '').strip()
        c_year = str(r.get('case_year') or '').strip()
        if not c_no or not c_year:
            continue
            
        key = f"FA/{c_no}/{c_year}"
        valid_fa_keys.add(key)
        raw_dj = r.get('data_json')
        data_json = dict(raw_dj) if isinstance(raw_dj, dict) else {}
        has_url_in_dict = key in known_urls

        # Only process cases not yet registered in shared/case_urls.js
        if not has_url_in_dict and key not in seen_fetch_keys:
            seen_fetch_keys.add(key)
            to_fetch.append((key, c_no, c_year, r['id'], data_json))

    base_urls = (
        {k: v for k, v in known_urls.items() if k in valid_fa_keys}
        if len(valid_fa_keys) > 100
        else dict(known_urls)
    )
    pruned_count = len(known_urls) - len(base_urls)

    if not to_fetch:
        if pruned_count > 0:
            save_case_urls(base_urls)
            print(f"✓ Pruned {pruned_count} removed cases from {CASE_URLS_PATH} (Total: {len(base_urls)}).")
        else:
            print("✓ All cases already have status URLs indexed! Everything is up to date.")
        return

    print(f"\nFound {len(to_fetch)} new cases needing URL retrieval:")
    for k, _, _, rid, _ in to_fetch[:10]:
        print(f"  → {k} (Record ID: {rid})")
    if len(to_fetch) > 10:
        print(f"  ... and {len(to_fetch) - 10} more.")

    print(f"\nFetching URLs from patnahighcourt.gov.in using parallel workers...")
    success_count = 0
    updated_dict = dict(base_urls)

    def process_case(item):
        key, c_no, c_year, r_id, d_json = item
        url = fetch_single_case_url(c_no, c_year)
        return key, r_id, d_json, url

    with ThreadPoolExecutor(max_workers=8) as executor:
        futures = {executor.submit(process_case, item): item for item in to_fetch}
        for fut in as_completed(futures):
            try:
                key, r_id, d_json, url = fut.result()
            except Exception as e:
                print(f"✗ Worker error: {e}")
                continue
            if url:
                success_count += 1
                updated_dict[key] = url
                d_json['case_status_url'] = url
                try:
                    update_supabase_record(supa_url, supa_key, r_id, d_json)
                except Exception as e:
                    print(f"Warning: Failed to update Supabase record {r_id}: {e}")
                print(f"✓ {key} -> {url}")
            else:
                print(f"✗ {key} -> Not found on High Court website")

    print(f"\nUpdating {CASE_URLS_PATH}...")
    save_case_urls(updated_dict)
    print(f"✓ Saved {len(updated_dict)} URLs to {CASE_URLS_PATH}.")
    print(f"Successfully synced {success_count}/{len(to_fetch)} new cases.")
    print("=== Sync Complete ===")

if __name__ == '__main__':
    main()
