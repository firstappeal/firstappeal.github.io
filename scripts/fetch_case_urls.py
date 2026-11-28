#!/usr/bin/env python3
"""
Patna High Court Case Status URL Harvester
Queries patnahighcourt.gov.in in parallel to obtain the permanent direct case status URLs
for all cases in shared/cases_db.js and outputs shared/case_urls.js.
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

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CASES_DB_PATH = os.path.join(BASE_DIR, 'shared', 'cases_db.js')
PROGRESS_PATH = os.path.join(BASE_DIR, 'scripts', 'case_urls_progress.json')
OUTPUT_JS_PATH = os.path.join(BASE_DIR, 'shared', 'case_urls.js')

# SSL context ignoring verification for NIC/gov site
CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
    "Referer": "https://patnahighcourt.gov.in/",
    "Origin": "https://patnahighcourt.gov.in",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
}

def load_cases():
    with open(CASES_DB_PATH, 'r', encoding='utf-8') as f:
        content = f.read()
    case_keys = re.findall(r'"(FA/(\d+)/(\d+))"', content)
    cases = []
    for full_key, case_no, case_year in case_keys:
        cases.append((full_key, int(case_no), int(case_year)))
    return cases

def fetch_single_case_url(case_no, case_year, max_retries=3):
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
                
            vs_match = re.search(r'id="__VIEWSTATE" value="([^"]+)"', html)
            ev_match = re.search(r'id="__EVENTVALIDATION" value="([^"]+)"', html)
            vsg_match = re.search(r'id="__VIEWSTATEGENERATOR" value="([^"]+)"', html)
            
            if not vs_match or not ev_match or not vsg_match:
                time.sleep(0.5)
                continue
                
            post_data = {
                "__EVENTTARGET": "",
                "__EVENTARGUMENT": "",
                "__VIEWSTATE": vs_match.group(1),
                "__VIEWSTATEGENERATOR": vsg_match.group(1),
                "__VIEWSTATEENCRYPTED": "",
                "__EVENTVALIDATION": ev_match.group(1),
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
        except Exception as e:
            if attempt < max_retries - 1:
                time.sleep(1.0)
            else:
                return None
    return None

def write_output_js(urls_map):
    js_content = """/* ============================================================
   PATNA HIGH COURT CASE STATUS DIRECT URL LOOKUP
   Auto-generated permanent URLs for official Case Status pages.
   Bypasses captcha & search form directly in new browser tabs.
   ============================================================ */

const CASE_STATUS_URLS = """ + json.dumps(urls_map, indent=2) + """;

/**
 * Returns the permanent Patna High Court direct Case Status URL for a given case.
 * Falls back to the main portal if the specific case status URL is not indexed.
 */
function getCaseStatusUrl(caseType, caseNo, caseYear) {
  if (!caseNo) return "https://patnahighcourt.gov.in/";
  const str = String(caseNo).replace(/^(FA|MA|SA|CA)\\/?/i, '').trim();
  let cleanNo = str;
  let cleanYear = String(caseYear || '').trim();
  
  if (str.includes('/')) {
    const parts = str.split('/');
    cleanNo = parts[0].trim();
    if (!cleanYear && parts[1]) {
      cleanYear = parts[1].trim();
    }
  }
  
  const key = cleanYear ? `FA/${cleanNo}/${cleanYear}` : `FA/${cleanNo}`;
  
  if (typeof CASE_STATUS_URLS !== 'undefined' && CASE_STATUS_URLS[key]) {
    return CASE_STATUS_URLS[key];
  }
  return "https://patnahighcourt.gov.in/";
}

/**
 * Generates an HTML anchor tag that opens the official Case Status page in a new tab.
 */
function getCaseStatusLinkHtml(caseType, caseNo, caseYear, label, extraClass) {
  const url = getCaseStatusUrl(caseType, caseNo, caseYear);
  const text = label || `FA ${caseNo}/${caseYear}`;
  const cls = extraClass || 'case-status-link';
  const isDirect = url.includes('/CaseStatus/');
  const title = isDirect 
    ? 'Open official Patna High Court Case Status in new tab' 
    : 'Open Patna High Court portal in new tab';
  return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="${cls}" title="${title}">${text} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.75em;margin-left:3px;"></i></a>`;
}

// Global exposure
if (typeof window !== 'undefined') {
  window.CASE_STATUS_URLS = CASE_STATUS_URLS;
  window.getCaseStatusUrl = getCaseStatusUrl;
  window.getCaseStatusLinkHtml = getCaseStatusLinkHtml;
}
"""
    with open(OUTPUT_JS_PATH, 'w', encoding='utf-8') as f:
        f.write(js_content)
    print(f"Successfully wrote {len(urls_map)} URLs to {OUTPUT_JS_PATH}")

def main():
    cases = load_cases()
    print(f"Loaded {len(cases)} cases from cases_db.js")
    
    # Load progress if exists
    progress = {}
    if os.path.exists(PROGRESS_PATH):
        try:
            with open(PROGRESS_PATH, 'r', encoding='utf-8') as f:
                progress = json.load(f)
            print(f"Loaded existing progress: {len(progress)} cases already processed")
        except Exception as e:
            print(f"Warning: Could not read progress file ({e}), starting fresh")
            progress = {}
            
    # Filter pending cases
    pending = [c for c in cases if c[0] not in progress]
    print(f"{len(pending)} cases remaining to query")
    
    if not pending:
        valid_urls = {k: v for k, v in progress.items() if v}
        write_output_js(valid_urls)
        print("All cases already processed!")
        return

    workers = 15
    print(f"Starting parallel fetching with {workers} workers...")
    
    count = 0
    start_time = time.time()
    
    with ThreadPoolExecutor(max_workers=workers) as executor:
        future_to_case = {
            executor.submit(fetch_single_case_url, case_no, case_year): full_key
            for full_key, case_no, case_year in pending
        }
        
        for future in as_completed(future_to_case):
            full_key = future_to_case[future]
            try:
                url = future.result()
            except Exception as e:
                url = None
                
            progress[full_key] = url
            count += 1
            
            if count % 50 == 0 or count == len(pending):
                elapsed = time.time() - start_time
                rate = count / elapsed if elapsed > 0 else 0
                remaining = (len(pending) - count) / rate if rate > 0 else 0
                valid_count = sum(1 for v in progress.values() if v)
                print(f"[{count}/{len(pending)}] {valid_count} valid URLs found | {rate:.1f} cases/s | ~{remaining/60:.1f}m remaining", flush=True)
                
                # Checkpoint progress
                with open(PROGRESS_PATH, 'w', encoding='utf-8') as pf:
                    json.dump(progress, pf)
                
                # Update shared/case_urls.js periodically
                valid_urls = {k: v for k, v in progress.items() if v}
                write_output_js(valid_urls)

    # Final save
    with open(PROGRESS_PATH, 'w', encoding='utf-8') as pf:
        json.dump(progress, pf)
        
    valid_urls = {k: v for k, v in progress.items() if v}
    write_output_js(valid_urls)
    total_time = time.time() - start_time
    print(f"\nFinished processing! Total elapsed: {total_time:.1f}s. Valid URLs: {len(valid_urls)}/{len(cases)}")

if __name__ == '__main__':
    main()
