"""
Causelist Scraper for Patna High Court
---------------------------------------
1. Opens the causelist page. Server sets 'CaptchaImageText' cookie.
2. Gets dates from dropdown. Filters to keep only dates from within the last 30 days.
3. Fetches missing dates AND re-verifies any date with 0 cases or within [-3d, +7d].
4. Upserts into Supabase (never overwrites non-empty cases with 0) and prunes >30 days old scraped rows.
"""

import requests
from bs4 import BeautifulSoup
import re, sys, time
import fitz
from datetime import datetime, timedelta
import urllib3
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

try:
    with open('shared/db.js', 'r', encoding='utf-8') as f:
        _js = f.read()
    SUPA_URL = re.search(r"SUPA_URL\s*=\s*'([^']+)'", _js).group(1)
    SUPA_KEY = re.search(r"SUPA_KEY\s*=\s*'([^']+)'", _js).group(1)
except Exception as e:
    print("ERROR: Failed to read Supabase credentials:", e)
    sys.exit(1)

HEADERS_SB = {
    'apikey':        SUPA_KEY,
    'Authorization': f'Bearer {SUPA_KEY}',
    'Content-Type':  'application/json',
    'Prefer':        'return=representation',
}
HC_URL = "https://patnahighcourt.gov.in/causelists/entire/clist"

FA_CASE_RE = re.compile(
    r"(?<![A-Za-z])F\.?\s*A\.?(?:\s*No\.?)?\s*[/\- ]+\s*(\d{1,5})\s*(?:/|-|\bof\b)\s*(\d{4})\b",
    re.IGNORECASE,
)
PARTIAL_FA_TAIL_RE = re.compile(
    r"(?<![A-Za-z])F\.?\s*A\.?(?:\s*No\.?)?\s*[/\- ]*(?:\d{1,5}\s*[/\-]*)?$",
    re.IGNORECASE,
)


def extract_fa_cases(pdf_bytes):
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    results = []
    seen_per_page = set()
    current_judge = "Unknown Bench"
    total_text_chars = 0

    for page_idx, page in enumerate(doc):
        page_text = page.get_text() or ""
        total_text_chars += len(page_text.strip())
        lines = [l.strip() for l in page_text.split('\n')]

        for j, line in enumerate(lines):
            if "court no." in line.lower() or "court no " in line.lower():
                bench_parts = []
                for k in range(j + 1, min(j + 12, len(lines))):
                    if any(kw in lines[k] for kw in ("SNo", "Case No", "LT Party", "Serial")):
                        break
                    if lines[k]:
                        bench_parts.append(lines[k])
                if bench_parts:
                    current_judge = " ".join(bench_parts).strip()
            elif re.match(r"^hon'?ble\b", line, re.IGNORECASE):
                bench_parts = [line]
                for k in range(j + 1, min(j + 6, len(lines))):
                    if re.match(r"^&?\s*hon'?ble\b", lines[k], re.IGNORECASE):
                        bench_parts.append(lines[k])
                    else:
                        break
                current_judge = " ".join(bench_parts).strip()

            line_matches = list(FA_CASE_RE.finditer(line))
            for m in line_matches:
                case_no = f"FA/{m.group(1)}/{m.group(2)}"
                key = (page_idx, case_no, current_judge)
                if key not in seen_per_page:
                    seen_per_page.add(key)
                    results.append({"case_no": case_no, "judge": current_judge})

            # Handle line-wrapped case numbers across two lines (e.g. "FA/\n149/2026" or "FA/149/\n2026")
            if j + 1 < len(lines) and lines[j + 1] and PARTIAL_FA_TAIL_RE.search(line):
                combined = f"{line} {lines[j + 1]}"
                line_spans = {f"FA/{m.group(1)}/{m.group(2)}" for m in line_matches}
                for m in FA_CASE_RE.finditer(combined):
                    case_no = f"FA/{m.group(1)}/{m.group(2)}"
                    if case_no in line_spans:
                        continue
                    key = (page_idx, case_no, current_judge)
                    if key not in seen_per_page:
                        seen_per_page.add(key)
                        results.append({"case_no": case_no, "judge": current_judge})

    return results, len(doc), total_text_chars


def get_existing_scraped():
    r = requests.get(
        f"{SUPA_URL}/rest/v1/cause_lists?select=id,date,header,cases&order=id.desc&limit=500",
        headers=HEADERS_SB,
        timeout=20,
    )
    existing = {}
    if r.status_code == 200:
        for row in r.json():
            hdr = row.get('header') or {}
            if hdr.get('head_court'):
                continue  # Ignore manual Listing Form records
            d = (row.get('date') or hdr.get('date') or '').strip()
            if not d:
                continue
            existing.setdefault(d, []).append(row)
    else:
        print(f"Warning: could not fetch existing cause_lists: HTTP {r.status_code}")
    return existing


def upsert_to_supabase(date_str, cases, existing_rows):
    if not existing_rows:
        payload = {"date": date_str, "header": {"date": date_str}, "cases": cases}
        r = requests.post(f"{SUPA_URL}/rest/v1/cause_lists", json=payload, headers=HEADERS_SB, timeout=20)
        if r.status_code in (200, 201):
            print(f"  ✓ Saved {len(cases)} FA cases for {date_str}.")
        else:
            print(f"  ✗ Supabase insert error {r.status_code}: {r.text[:300]}")
        return

    # Sort so row with the most cases (then latest id) is primary
    sorted_rows = sorted(
        existing_rows,
        key=lambda row: (len(row.get('cases') or []), int(row.get('id') or 0)),
        reverse=True,
    )
    primary = sorted_rows[0]
    old_cases = primary.get('cases') or []

    if len(old_cases) > 0 and len(cases) == 0:
        print(f"  ! Preserving existing {len(old_cases)} FA cases for {date_str} (new fetch returned 0).")
        return

    if len(old_cases) == len(cases) and old_cases == cases and len(sorted_rows) == 1:
        print(f"  ✓ Verified {len(cases)} FA cases unchanged for {date_str}.")
        return

    patch_payload = {"header": {"date": date_str}, "cases": cases}
    r = requests.patch(
        f"{SUPA_URL}/rest/v1/cause_lists?id=eq.{primary['id']}",
        json=patch_payload,
        headers=HEADERS_SB,
        timeout=20,
    )
    if r.status_code in (200, 204):
        print(f"  ✓ Updated {date_str} (id={primary['id']}): {len(old_cases)} -> {len(cases)} FA cases.")
        for dup in sorted_rows[1:]:
            try:
                requests.delete(f"{SUPA_URL}/rest/v1/cause_lists?id=eq.{dup['id']}", headers=HEADERS_SB, timeout=15)
            except Exception:
                pass
    else:
        print(f"  ✗ Supabase update error {r.status_code}: {r.text[:300]}")


def delete_old_records():
    r = requests.get(f"{SUPA_URL}/rest/v1/cause_lists?select=id,date,header&limit=1000", headers=HEADERS_SB, timeout=15)
    if r.status_code != 200:
        print("Warning: could not fetch records for deletion:", r.status_code)
        return

    cutoff_date = datetime.now() - timedelta(days=31)
    deleted_count = 0

    for row in r.json():
        hdr = row.get('header') or {}
        if hdr.get('head_court'):
            continue
        row_id = row.get('id')
        date_str = (row.get('date') or '').strip()
        try:
            row_date = datetime.strptime(date_str, '%d-%b-%Y')
            if row_date < cutoff_date:
                requests.delete(f"{SUPA_URL}/rest/v1/cause_lists?id=eq.{row_id}", headers=HEADERS_SB, timeout=15)
                deleted_count += 1
        except Exception:
            pass
    if deleted_count > 0:
        print(f"✓ Deleted {deleted_count} scraped records older than 30 days.")
    else:
        print("✓ No scraped records older than 30 days found.")


def _post_for_pdf(date_val, list_type_val):
    for attempt in range(1, 11):
        try:
            sess = requests.Session()
            sess.verify = False
            r = sess.get(HC_URL, timeout=20)
            soup = BeautifulSoup(r.text, 'html.parser')
            captcha_answer = sess.cookies.get('CaptchaImageText', '')
            if not re.match(r'^\d+$', captcha_answer):
                time.sleep(2)
                continue

            form_data = {}
            for inp in soup.find_all('input'):
                if inp.get('name'):
                    form_data[inp.get('name')] = inp.get('value', '')
            for sel in soup.find_all('select'):
                name = sel.get('name')
                if not name:
                    continue
                selected = sel.find('option', selected=True) or sel.find('option')
                if selected is not None:
                    form_data[name] = selected.get('value', selected.text.strip())

            form_data['ctl00$MainContent$ddlType'] = list_type_val
            form_data['ctl00$MainContent$ddlDate'] = date_val
            form_data['ctl00$MainContent$txtCaptcha'] = captcha_answer
            form_data['ctl00$MainContent$btnSearch'] = 'Show'

            resp = sess.post(HC_URL, data=form_data, timeout=45)
            ct = resp.headers.get('Content-Type', '').lower()
            is_pdf = ('pdf' in ct) or resp.content[:5] == b'%PDF-'
            if is_pdf and len(resp.content) > 100:
                return resp.content, ct
        except Exception as e:
            if attempt == 10:
                print(f"    (attempt {attempt} exception: {e})")
        time.sleep(2)
    return None, None


def _pick_type_values(soup):
    type_sel = soup.find('select', {'name': 'ctl00$MainContent$ddlType'})
    if not type_sel:
        return ['Entire Cause List']
    opts = []
    for opt in type_sel.find_all('option'):
        val = (opt.get('value') or opt.text or '').strip()
        txt = opt.text.strip()
        if not val or 'select' in txt.lower():
            continue
        opts.append((val, txt))
    # Prioritize Entire Cause List first, then any other list types as fallback if 0 cases
    primary = [v for v, t in opts if 'entire' in t.lower() or 'entire' in v.lower()]
    others = [v for v, t in opts if v not in primary]
    return (primary + others) or ['Entire Cause List']


def fetch_date(date_val, date_text, type_values, existing_rows):
    primary_type = type_values[0]
    pdf_bytes, ct = _post_for_pdf(date_val, primary_type)
    if not pdf_bytes:
        print(f"  ✗ Failed to fetch PDF for {date_text} ({primary_type}).")
        return False

    cases, pages, text_chars = extract_fa_cases(pdf_bytes)
    print(f"  [PDF] {date_text} ({primary_type}): {len(pdf_bytes)} bytes, {pages} pages, {text_chars} chars, {len(cases)} FA cases")

    # If Entire Cause List had 0 FA matches and there are alternate list types, check them as fallback
    if len(cases) == 0 and len(type_values) > 1:
        merged = []
        seen = set()
        for alt_type in type_values[1:]:
            alt_pdf, _ = _post_for_pdf(date_val, alt_type)
            if not alt_pdf:
                continue
            alt_cases, alt_pages, alt_chars = extract_fa_cases(alt_pdf)
            print(f"  [PDF Fallback] {date_text} ({alt_type}): {len(alt_pdf)} bytes, {alt_pages} pages, {alt_chars} chars, {len(alt_cases)} FA cases")
            for c in alt_cases:
                key = (c['case_no'], c['judge'])
                if key not in seen:
                    seen.add(key)
                    merged.append(c)
        if merged:
            cases = merged

    upsert_to_supabase(date_text, cases, existing_rows)
    return True


def run():
    print("=== Causelist Scraper Started ===")
    r = requests.get(HC_URL, verify=False, timeout=20)
    soup = BeautifulSoup(r.text, 'html.parser')
    sel = soup.find('select', {'name': 'ctl00$MainContent$ddlDate'})
    if not sel:
        print("ERROR: Could not find ddlDate dropdown on Patna HC page.")
        sys.exit(1)

    type_values = _pick_type_values(soup)
    print(f"Available ddlType options: {type_values}")

    now = datetime.now()
    cutoff = datetime(2026, 8, 1)
    rolling_cutoff = now - timedelta(days=31)
    effective_cutoff = max(cutoff, rolling_cutoff)
    reverify_since = (now - timedelta(days=3)).replace(hour=0, minute=0, second=0, microsecond=0)

    all_options = []
    for opt in sel.find_all('option'):
        text = opt.text.strip()
        val = opt.get('value', '')
        if re.match(r'^\d{1,2}-[A-Za-z]+-\d{4}$', text):
            try:
                dt = datetime.strptime(text, '%d-%b-%Y')
                if dt >= effective_cutoff:
                    all_options.append({'value': val, 'text': text, 'dt': dt})
            except Exception:
                pass

    print(f"Found {len(all_options)} dates in dropdown (>= {effective_cutoff.strftime('%d-%b-%Y')}): {[o['text'] for o in all_options]}")

    existing = get_existing_scraped()
    to_fetch = []
    for o in all_options:
        rows_for_date = existing.get(o['text'], [])
        best_count = max((len(row.get('cases') or []) for row in rows_for_date), default=0)
        is_missing = len(rows_for_date) == 0
        is_empty = best_count == 0
        is_recent = o['dt'] >= reverify_since
        if is_missing or is_empty or is_recent:
            reason = "missing" if is_missing else ("0-cases reverify" if is_empty else "recent reverify")
            to_fetch.append((o, reason, rows_for_date))

    if to_fetch:
        print(f"\nFetching/re-verifying {len(to_fetch)} date(s)...")
        for o, reason, rows_for_date in to_fetch:
            print(f"→ Fetching {o['text']} ({reason})...")
            fetch_date(o['value'], o['text'], type_values, rows_for_date)
    else:
        print("All dates already fetched and verified.")

    delete_old_records()
    print("\n=== Done ===")


if __name__ == '__main__':
    run()
