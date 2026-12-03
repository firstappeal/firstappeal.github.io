"""
Causelist Scraper for Patna High Court
---------------------------------------
1. Opens the causelist page. Server sets 'CaptchaImageText' cookie.
2. Gets dates from dropdown. Filters to keep only dates from within the last 30 days.
3. Fetches missing dates AND re-verifies any date with 0 cases or within [-3d, +7d].
4. Supports ASP.NET ddlType postbacks, row-sorted PDF text extraction, and scanned/OCR hints.
5. Upserts into Supabase (never overwrites non-empty cases with 0) and prunes >30 days old scraped rows.
"""

import requests
from bs4 import BeautifulSoup
import os, re, sys, time
import fitz
from datetime import datetime, timedelta, timezone
IST = timezone(timedelta(hours=5, minutes=30))
import urllib3
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    with open(os.path.join(BASE_DIR, 'shared', 'db.js'), 'r', encoding='utf-8') as f:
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
    r"(?<![A-Za-z])(?:F\.?\s*A\.?|FIRST\s+APPEAL)(?:\s*No\.?)?\s*[/\- ]*\s*(\d{1,5})\s*(?:/|-|\bof\b)\s*(\d{4})\b",
    re.IGNORECASE,
)
PARTIAL_FA_TAIL_RE = re.compile(
    r"(?<![A-Za-z])(?:F\.?\s*A\.?|FIRST\s+APPEAL)(?:\s*No\.?)?\s*[/\- ]*(?:\d{1,5}\s*[/\-]*)?$",
    re.IGNORECASE,
)


def _scan_lines(lines, page_idx, seen_per_page, results, current_judge):
    for j, line in enumerate(lines):
        if "court no." in line.lower() or "court no " in line.lower():
            bench_parts = []
            for k in range(j + 1, min(j + 12, len(lines))):
                low_k = lines[k].lower()
                if any(kw in low_k for kw in ("sno", "sl. no", "sl no", "sr. no", "sr no", "case no", "lt party", "serial")):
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
    return current_judge


def extract_fa_cases(pdf_bytes):
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    results = []
    seen_per_page = set()
    current_judge = "Unknown Bench"
    total_text_chars = 0
    sample_fa_hints = []

    for page_idx, page in enumerate(doc):
        page_text = page.get_text("text") or ""
        total_text_chars += len(page_text.strip())
        lines = [l.strip() for l in page_text.split('\n')]
        prev_count = len(results)
        current_judge = _scan_lines(lines, page_idx, seen_per_page, results, current_judge)

        # Also try spatially sorted text (joins split table columns like "FA" | "149/2026")
        if len(results) == prev_count:
            sorted_text = page.get_text("text", sort=True) or ""
            sorted_lines = [l.strip() for l in sorted_text.split('\n')]
            current_judge = _scan_lines(sorted_lines, page_idx, seen_per_page, results, current_judge)

        if len(sample_fa_hints) < 5:
            for m in re.finditer(r'.{0,20}(?:\bFA\b|F\.A\.|FIRST\s+APPEAL).{0,25}', page_text, re.IGNORECASE):
                sample_fa_hints.append(m.group(0).replace('\n', ' ').strip())
                if len(sample_fa_hints) >= 5:
                    break

    return results, len(doc), total_text_chars, sample_fa_hints


def get_existing_scraped():
    existing = {}
    offset = 0
    page_size = 500
    while True:
        hdrs = dict(HEADERS_SB)
        hdrs['Range'] = f"{offset}-{offset + page_size - 1}"
        r = requests.get(
            f"{SUPA_URL}/rest/v1/cause_lists?select=id,date,header,cases&or=(header.is.null,header-%3E%3Ehead_court.is.null)&order=id.desc",
            headers=hdrs,
            timeout=20,
        )
        if r.status_code == 416:
            break
        if r.status_code not in (200, 206):
            print(f"Warning: could not fetch existing cause_lists: HTTP {r.status_code}")
            break
        rows = r.json()
        if not rows:
            break
        for row in rows:
            hdr = row.get('header') or {}
            if hdr.get('head_court'):
                continue
            d = (row.get('date') or hdr.get('date') or '').strip()
            if not d:
                continue
            existing.setdefault(d, []).append(row)
        if len(rows) < page_size:
            break
        offset += page_size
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


def save_diag_snapshot(diag):
    key = "__PHC_CAUSELIST_DIAG__"
    try:
        r = requests.get(f"{SUPA_URL}/rest/v1/notice_forms?caseNo=eq.{key}&select=id", headers=HEADERS_SB, timeout=15)
        rows = r.json() if r.status_code == 200 else []
        if rows:
            requests.patch(f"{SUPA_URL}/rest/v1/notice_forms?id=eq.{rows[0]['id']}", json={"data": diag}, headers=HEADERS_SB, timeout=15)
        else:
            requests.post(f"{SUPA_URL}/rest/v1/notice_forms", json={"caseNo": key, "data": diag}, headers=HEADERS_SB, timeout=15)
    except Exception as e:
        print("Diag save skipped:", e)


def _parse_any_cl_date(date_str):
    for fmt in ('%d-%b-%Y', '%d-%B-%Y', '%Y-%m-%d', '%d-%m-%Y', '%d/%m/%Y'):
        try:
            return datetime.strptime(date_str, fmt)
        except Exception:
            pass
    return None

def delete_old_records():
    r = requests.get(
        f"{SUPA_URL}/rest/v1/cause_lists?select=id,date,header&or=(header.is.null,header-%3E%3Ehead_court.is.null)&limit=1000",
        headers=HEADERS_SB,
        timeout=15
    )
    if r.status_code != 200:
        print("Warning: could not fetch records for deletion:", r.status_code)
        return

    cutoff_date = datetime.now(IST).replace(tzinfo=None) - timedelta(days=31)
    deleted_count = 0

    for row in r.json():
        hdr = row.get('header') or {}
        if hdr.get('head_court'):
            continue
        row_id = row.get('id')
        date_str = (row.get('date') or hdr.get('date') or '').strip()
        row_date = _parse_any_cl_date(date_str)
        if row_date and row_date < cutoff_date:
            try:
                requests.delete(f"{SUPA_URL}/rest/v1/cause_lists?id=eq.{row_id}", headers=HEADERS_SB, timeout=15)
                deleted_count += 1
            except Exception:
                pass
    if deleted_count > 0:
        print(f"✓ Deleted {deleted_count} scraped records older than 30 days.")
    else:
        print("✓ No scraped records older than 30 days found.")


def _collect_form_fields(soup):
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
    return form_data


def _post_for_pdf(date_val, date_text, list_type_val, primary_type):
    for attempt in range(1, 5):
        try:
            sess = requests.Session()
            sess.verify = False
            r = sess.get(HC_URL, timeout=20)
            soup = BeautifulSoup(r.text, 'html.parser')

            target_date_val = date_val
            if list_type_val != primary_type:
                # Perform ASP.NET AutoPostBack when switching ddlType so ddlDate and ViewState refresh cleanly
                pb_data = _collect_form_fields(soup)
                pb_data['__EVENTTARGET'] = 'ctl00$MainContent$ddlType'
                pb_data['__EVENTARGUMENT'] = ''
                pb_data['ctl00$MainContent$ddlType'] = list_type_val
                pb_data.pop('ctl00$MainContent$btnSearch', None)
                pb_resp = sess.post(HC_URL, data=pb_data, timeout=20)
                soup = BeautifulSoup(pb_resp.text, 'html.parser')
                date_sel = soup.find('select', {'name': 'ctl00$MainContent$ddlDate'})
                if date_sel:
                    matched = [o.get('value', '') for o in date_sel.find_all('option') if o.text.strip() == date_text]
                    if not matched:
                        return None, f"date {date_text} absent in {list_type_val}"
                    target_date_val = matched[0]

            captcha_answer = sess.cookies.get('CaptchaImageText', '')
            if not re.match(r'^\d+$', captcha_answer):
                time.sleep(1.5)
                continue

            form_data = _collect_form_fields(soup)
            form_data['ctl00$MainContent$ddlType'] = list_type_val
            form_data['ctl00$MainContent$ddlDate'] = target_date_val
            form_data['ctl00$MainContent$txtCaptcha'] = captcha_answer
            form_data['ctl00$MainContent$btnSearch'] = 'Show'

            resp = sess.post(HC_URL, data=form_data, timeout=45)
            ct = resp.headers.get('Content-Type', '').lower()
            is_pdf = ('pdf' in ct) or resp.content[:5] == b'%PDF-'
            if is_pdf and len(resp.content) > 100:
                return resp.content, ct
        except Exception as e:
            if attempt == 4:
                return None, str(e)
        time.sleep(1.5)
    return None, "non-pdf or captcha retry exhausted"


def _pick_type_values(soup):
    type_sel = soup.find('select', {'name': 'ctl00$MainContent$ddlType'})
    if not type_sel:
        return ['Entire Cause List'], []
    opts = []
    for opt in type_sel.find_all('option'):
        val = (opt.get('value') or opt.text or '').strip()
        txt = opt.text.strip()
        if not val or 'select' in txt.lower():
            continue
        opts.append((val, txt))
    primary = [v for v, t in opts if 'entire' in t.lower() or 'entire' in v.lower()]
    others = [v for v, t in opts if v not in primary]
    return ((primary + others) or ['Entire Cause List']), opts


def fetch_date(date_val, date_text, type_values, existing_rows):
    primary_type = type_values[0]
    diag_entry = {"date": date_text, "attempts": []}

    pdf_bytes, info = _post_for_pdf(date_val, date_text, primary_type, primary_type)
    if not pdf_bytes:
        print(f"  ✗ Failed to fetch PDF for {date_text} ({primary_type}): {info}")
        diag_entry["attempts"].append({"type": primary_type, "error": info})
        return False, diag_entry

    cases, pages, text_chars, fa_hints = extract_fa_cases(pdf_bytes)
    print(f"  [PDF] {date_text} ({primary_type}): {len(pdf_bytes)} bytes, {pages} pages, {text_chars} chars, {len(cases)} FA cases")
    diag_entry["attempts"].append({
        "type": primary_type,
        "bytes": len(pdf_bytes),
        "pages": pages,
        "text_chars": text_chars,
        "cases": len(cases),
        "fa_hints": fa_hints,
    })

    if len(cases) == 0 and len(type_values) > 1:
        merged = []
        seen = set()
        for alt_type in type_values[1:]:
            alt_pdf, alt_info = _post_for_pdf(date_val, date_text, alt_type, primary_type)
            if not alt_pdf:
                diag_entry["attempts"].append({"type": alt_type, "error": alt_info})
                continue
            alt_cases, alt_pages, alt_chars, alt_hints = extract_fa_cases(alt_pdf)
            print(f"  [PDF Fallback] {date_text} ({alt_type}): {len(alt_pdf)} bytes, {alt_pages} pages, {alt_chars} chars, {len(alt_cases)} FA cases")
            diag_entry["attempts"].append({
                "type": alt_type,
                "bytes": len(alt_pdf),
                "pages": alt_pages,
                "text_chars": alt_chars,
                "cases": len(alt_cases),
                "fa_hints": alt_hints,
            })
            for c in alt_cases:
                key = (c['case_no'], c['judge'])
                if key not in seen:
                    seen.add(key)
                    merged.append(c)
        if merged:
            cases = merged

    upsert_to_supabase(date_text, cases, existing_rows)
    diag_entry["final_cases"] = len(cases)
    return True, diag_entry


def run():
    print("=== Causelist Scraper Started ===")
    r = requests.get(HC_URL, verify=False, timeout=20)
    soup = BeautifulSoup(r.text, 'html.parser')
    sel = soup.find('select', {'name': 'ctl00$MainContent$ddlDate'})
    if not sel:
        print("ERROR: Could not find ddlDate dropdown on Patna HC page.")
        sys.exit(1)

    type_values, raw_type_opts = _pick_type_values(soup)
    print(f"Available ddlType options: {type_values}")

    now = datetime.now(IST).replace(tzinfo=None)
    cutoff = datetime(2026, 8, 1)
    rolling_cutoff = now - timedelta(days=31)
    effective_cutoff = max(cutoff, rolling_cutoff)
    reverify_since = (now - timedelta(days=3)).replace(hour=0, minute=0, second=0, microsecond=0)

    all_options = []
    for opt in sel.find_all('option'):
        text = opt.text.strip()
        val = opt.get('value', '')
        if re.match(r'^\d{1,2}-[A-Za-z]+-\d{4}$', text):
            dt = _parse_any_cl_date(text)
            if dt and dt >= effective_cutoff:
                all_options.append({'value': val, 'text': text, 'dt': dt})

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

    diag_log = {
        "ran_at": datetime.now(IST).isoformat(),
        "ddl_types": raw_type_opts,
        "ddl_dates": [o['text'] for o in all_options],
        "fetched": [],
    }

    if to_fetch:
        print(f"\nFetching/re-verifying {len(to_fetch)} date(s)...")
        for o, reason, rows_for_date in to_fetch:
            print(f"→ Fetching {o['text']} ({reason})...")
            _, diag_entry = fetch_date(o['value'], o['text'], type_values, rows_for_date)
            diag_entry["reason"] = reason
            diag_log["fetched"].append(diag_entry)
    else:
        print("All dates already fetched and verified.")

    delete_old_records()
    print("\n=== Done ===")


if __name__ == '__main__':
    run()
