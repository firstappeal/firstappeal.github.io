#!/usr/bin/env python3
"""
Patna High Court — Fast Sharded Last-Order Compiler & Excel Exporter
====================================================================
Compiles the latest (last) court order / judgment across all ~5,777 mapped
cases using today's snapshots + fast Legal Rule Analyzer, with sharded parallel
execution so all cases complete in a few minutes and export to a styled .xlsx
workbook highlighting deadlines and court directions.
"""

import os
import sys
import re
import json
import time
import base64
import tempfile
import argparse
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor, as_completed
import threading

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import scan_case_updates as scu  # noqa: E402


def pick_latest_order(orders, judgments):
    """Return ('order'|'judgment', dict) for the newest order/judgment entry."""
    candidates = []
    for idx, o in enumerate(orders or []):
        dt = str(o.get('order_date') or '').strip()
        iso = dt if re.match(r'^\d{4}-\d{2}-\d{2}$', dt) else '0000-00-00'
        num_digits = re.sub(r'\D+', '', str(o.get('order_number') or ''))
        num = int(num_digits) if num_digits else 0
        candidates.append((iso, num, -idx, 'order', o))
    for idx, j in enumerate(judgments or []):
        dt = str(j.get('judgment_date') or '').strip()
        iso = dt if re.match(r'^\d{4}-\d{2}-\d{2}$', dt) else '0000-00-00'
        num_digits = re.sub(r'\D+', '', str(j.get('judgment_number') or ''))
        num = int(num_digits) if num_digits else 0
        candidates.append((iso, num, -(len(orders or []) + idx), 'judgment', j))
    if not candidates:
        return None, None
    candidates.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
    _, _, _, kind, chosen = candidates[0]
    return kind, chosen


def make_base_row(case_key, status_url, cases_db, assistants_db):
    case_type = 'First Appeal'
    case_code = 'FA'
    case_no = ''
    case_year = ''
    m = re.match(r'^(FA|MA|SA|CA)/(\d+)/(\d+)$', case_key)
    if m:
        case_code, case_no, case_year = m.group(1), m.group(2), m.group(3)
        case_type = {'FA': 'First Appeal', 'MA': 'Misc. Appeal', 'SA': 'Second Appeal', 'CA': 'Civil Appeal'}.get(case_code, 'First Appeal')

    c_info = cases_db.get(case_key) or cases_db.get(f"{case_no}/{case_year}") or {}
    return {
        'case_key': case_key,
        'case_type': case_type,
        'case_code': case_code,
        'case_no': case_no,
        'case_year': case_year,
        'dealing_assistant': scu.resolve_assistant_name(assistants_db, case_no, case_year, case_key) or 'Unassigned',
        'appellant': scu.clean_ws(c_info.get('appellant', '')),
        'respondent': scu.clean_ws(c_info.get('respondent', '')),
        'status_url': status_url,
    }


def no_order_row(base_row, note='No uploaded order or judgment listed on case status page.'):
    return {
        'case_key': base_row['case_key'],
        'dealing_assistant': base_row['dealing_assistant'],
        'appellant': base_row['appellant'],
        'respondent': base_row['respondent'],
        'order_type': 'No Order Found',
        'order_no': '',
        'order_date': '',
        'coram': '',
        'has_directions': False,
        'directions': '',
        'deadline_date': '',
        'summary': note,
        'analyzer': 'Snapshot / None',
        'status_url': base_row['status_url'],
    }


_MODEL_LOCK = threading.Lock()
_MODEL_COOLDOWN = {}
_GEMINI_SEMAPHORE = threading.Semaphore(6)
_FAST_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']


def fast_analyze_with_gemini(session, text, order_date_str, api_key, pdf_path=None):
    """Gemini-first order analyzer with fast per-model cooldown failover for high-throughput shards."""
    coram = scu.extract_coram(text)
    if not api_key:
        return scu.rule_based_order_analyzer(text, order_date_str)

    is_scanned = (not text or len(re.sub(r'\s+', '', text)) < 80)
    engine_prefix = 'Gemini AI'
    parts_payload = []

    if is_scanned:
        if pdf_path and os.path.exists(pdf_path) and os.path.getsize(pdf_path) <= 4_500_000:
            try:
                with open(pdf_path, 'rb') as pf:
                    b64_pdf = base64.b64encode(pf.read()).decode('ascii')
                ocr_prompt = (
                    f"You are a legal clerk at Patna High Court reading a scanned order PDF.\n"
                    f"Order Date: {order_date_str or 'Unknown'}\n\n"
                    "Extract exact court directions and compliance deadline as JSON ONLY:\n"
                    '{"coram": "...", "summary": "2-sentence summary", "has_directions": true/false, '
                    '"directions": "Exact directions issued by the Court (empty string if none)", '
                    '"deadline_date": "YYYY-MM-DD if stated or computable from Order Date, else null"}'
                )
                parts_payload = [
                    {"text": ocr_prompt},
                    {"inline_data": {"mime_type": "application/pdf", "data": b64_pdf}},
                ]
                engine_prefix = 'Gemini Vision OCR'
            except Exception:
                parts_payload = []
        if not parts_payload:
            return scu.rule_based_order_analyzer(text or '', order_date_str)
    else:
        focused_text = scu.prepare_order_body(text)[:12000]
        prompt = (
            "You are a legal clerk extracting court directions and compliance deadlines from a Patna High Court order.\n"
            f"Order Date: {order_date_str or 'Unknown'}\n\n"
            f'Order Text:\n"""\n{focused_text}\n"""\n\n'
            "Return ONLY a JSON object with:\n"
            '1. "summary": Clear 2-sentence summary of what the court ordered.\n'
            '2. "has_directions": true if the Court issued any direction, compliance step, notice, LCR call, defect removal, filing, stay condition, or next date; false if purely disposed/adjourned with no compliance steps.\n'
            '3. "directions": Exact court directions issued (concise, faithful to order text; empty string if none).\n'
            '4. "deadline_date": YYYY-MM-DD deadline (if a duration like "within 4 weeks" or "two weeks time" is given, calculate exact date from Order Date; if explicit next listing/compliance date is given, return YYYY-MM-DD; otherwise null).\n'
            "Output valid JSON ONLY:"
        )
        parts_payload = [{"text": prompt}]

    body = {
        "contents": [{"parts": parts_payload}],
        "generationConfig": {"responseMimeType": "application/json"},
    }
    hdrs = {"Content-Type": "application/json", "x-goog-api-key": api_key}

    with _GEMINI_SEMAPHORE:
        for idx_m, model_name in enumerate(_FAST_GEMINI_MODELS):
            now_ts = time.time()
            with _MODEL_LOCK:
                cd_until = _MODEL_COOLDOWN.get(model_name, 0)
            if now_ts < cd_until and idx_m < len(_FAST_GEMINI_MODELS) - 1:
                continue

            max_tries = 2 if idx_m == len(_FAST_GEMINI_MODELS) - 1 else 1
            for attempt in range(max_tries):
                try:
                    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
                    resp = session.post(endpoint, headers=hdrs, json=body, timeout=25)
                    if resp.status_code in (429, 503):
                        with _MODEL_LOCK:
                            _MODEL_COOLDOWN[model_name] = time.time() + 30.0
                        if attempt < max_tries - 1:
                            time.sleep(1.5)
                            continue
                        break
                    if resp.status_code != 200:
                        break
                    data = resp.json()
                    cands = data.get("candidates") or []
                    if not cands:
                        break
                    parts = cands[0].get("content", {}).get("parts", [])
                    resp_text = "".join(
                        p.get("text", "") for p in parts if not p.get("thought") and p.get("text")
                    ).strip()
                    if resp_text.startswith("```"):
                        resp_text = re.sub(r'^```(?:json)?\s*', '', resp_text)
                        resp_text = re.sub(r'\s*```$', '', resp_text)
                    try:
                        parsed = json.loads(resp_text)
                    except Exception:
                        fb = resp_text.find('{')
                        lb = resp_text.rfind('}')
                        if fb != -1 and lb > fb:
                            parsed = json.loads(resp_text[fb:lb + 1])
                        else:
                            raise
                    dl_val = str(parsed.get("deadline_date") or "").strip()
                    if dl_val.lower() in ('none', 'null', 'n/a'):
                        dl_val = ''
                    return {
                        "gemini_summary": scu.clean_ws(parsed.get("summary", "")) or "Court order summarized.",
                        "has_directions": bool(parsed.get("has_directions", False)),
                        "directions": scu.clean_ws(parsed.get("directions", "")),
                        "deadline_date": dl_val,
                        "coram": scu.clean_ws(parsed.get("coram", "")) or coram,
                        "ai_engine": f"{engine_prefix} ({model_name})",
                    }
                except Exception:
                    if attempt < max_tries - 1:
                        time.sleep(0.8)
                        continue
                    break

    return scu.rule_based_order_analyzer(text, order_date_str)


def process_case(session, case_key, status_url, cases_db, assistants_db, snapshots, tmp_dir, use_gemini=False, api_key=''):
    base = make_base_row(case_key, status_url, cases_db, assistants_db)

    snap = snapshots.get(case_key)
    if snap is not None and not snap.get('orders') and not snap.get('judgments'):
        return no_order_row(base)

    resp = session.get(status_url, headers=scu.HEADERS, verify=False, timeout=10)
    if resp.status_code != 200 or not resp.text:
        raise RuntimeError(f"HTTP {resp.status_code}")

    html_text = resp.text
    _, _, orders, judgments, _, form_tokens = scu.parse_status_page(html_text)
    if ('ctl00_MainContent_' not in html_text) and not (orders or judgments):
        raise RuntimeError("Unrecognized HTML")

    kind, item = pick_latest_order(orders, judgments)
    if not item:
        return no_order_row(base)

    if kind == 'order':
        ord_no = scu.clean_ws(item.get('order_number', ''))
        ord_dt = str(item.get('order_date') or '')
        if not base['appellant'] and item.get('petitioner'):
            base['appellant'] = scu.clean_ws(item.get('petitioner', ''))
        if not base['respondent'] and item.get('respondent'):
            base['respondent'] = scu.clean_ws(item.get('respondent', ''))
        kind_tag = 'Order'
    else:
        ord_no = scu.clean_ws(item.get('judgment_number', ''))
        ord_dt = str(item.get('judgment_date') or '')
        if not base['appellant'] and orders:
            base['appellant'] = scu.clean_ws(orders[0].get('petitioner', ''))
        if not base['respondent'] and orders:
            base['respondent'] = scu.clean_ws(orders[0].get('respondent', ''))
        kind_tag = 'Judgment'

    extracted_text = ''
    has_pdf = False
    pdf_path = None
    if item.get('button_name'):
        safe_key = re.sub(r'[^A-Za-z0-9._-]', '_', case_key)
        pdf_path = os.path.join(tmp_dir, f"{safe_key}.pdf")
        scu.download_order_pdf(session, status_url, form_tokens, item['button_name'], pdf_path)
        if os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0:
            has_pdf = True
            extracted_text = scu.extract_pdf_text(pdf_path)

    try:
        if use_gemini and api_key:
            analysis = fast_analyze_with_gemini(session, extracted_text, ord_dt, api_key, pdf_path=pdf_path if has_pdf else None)
        else:
            analysis = scu.rule_based_order_analyzer(extracted_text, ord_dt)
    finally:
        if pdf_path and os.path.exists(pdf_path):
            try:
                os.remove(pdf_path)
            except Exception:
                pass
    return {
        'case_key': base['case_key'],
        'dealing_assistant': base['dealing_assistant'],
        'appellant': base['appellant'],
        'respondent': base['respondent'],
        'order_type': kind_tag,
        'order_no': ord_no,
        'order_date': ord_dt,
        'coram': analysis.get('coram') or '',
        'has_directions': bool(analysis.get('has_directions')),
        'directions': scu.clean_ws(analysis.get('directions', '')),
        'deadline_date': str(analysis.get('deadline_date') or '').strip(),
        'summary': scu.clean_ws(analysis.get('gemini_summary', '')),
        'analyzer': analysis.get('ai_engine') or ('Legal Rule Analyzer' if has_pdf else 'PDF Unavailable'),
        'status_url': base['status_url'],
        'order_text': scu.prepare_order_body(extracted_text)[:2800] if extracted_text else '',
    }


def run_scan_shard(args):
    case_urls = scu.fetch_supabase_extra_case_urls(scu.load_case_urls())
    cases_db = scu.load_cases_db()
    assistants_db = scu.load_assistants_db()
    snapshots = scu.load_snapshots()

    all_items = sorted(case_urls.items(), key=lambda x: x[0])
    if args.limit and args.limit > 0:
        all_items = all_items[:args.limit]

    shard_items = [
        pair for idx, pair in enumerate(all_items)
        if idx % args.shards == args.shard_index
    ]
    api_key = (os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY') or '').strip()
    use_gemini = bool(args.use_gemini and api_key)
    print(f"Shard {args.shard_index}/{args.shards}: {len(shard_items)} cases (of {len(all_items)} total), workers={args.workers}, use_gemini={use_gemini}")

    tmp_dir = tempfile.mkdtemp(prefix=f"phc_shard_{args.shard_index}_")
    thread_local = threading.local()

    def get_session():
        s = getattr(thread_local, 'session', None)
        if s is None:
            s = requests.Session()
            s.headers.update(scu.HEADERS)
            retry = Retry(total=1, backoff_factor=0.2, status_forcelist=[500, 502, 503, 504])
            adapter = HTTPAdapter(pool_connections=4, pool_maxsize=4, max_retries=retry)
            s.mount('https://', adapter)
            s.mount('http://', adapter)
            thread_local.session = s
        return s

    rows = []
    errors = 0
    t0 = time.time()

    def worker(pair):
        ckey, curl = pair
        try:
            return process_case(get_session(), ckey, curl, cases_db, assistants_db, snapshots, tmp_dir, use_gemini=use_gemini, api_key=api_key), None
        except Exception as exc:
            base = make_base_row(ckey, curl, cases_db, assistants_db)
            row = no_order_row(base, note=f"Fetch error: {str(exc)[:120]}")
            row['order_type'] = 'Fetch Error'
            row['analyzer'] = 'Error'
            return row, exc

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = [pool.submit(worker, pair) for pair in shard_items]
        for done, fut in enumerate(as_completed(futs), start=1):
            row, exc = fut.result()
            rows.append(row)
            if exc is not None:
                errors += 1
            if done % 150 == 0 or done == len(shard_items):
                print(f"  [{done}/{len(shard_items)}] elapsed={round(time.time() - t0, 1)}s errors={errors}")

    scu.atomic_write_json(args.shard_out, rows, ensure_ascii=False)
    print(f"Shard {args.shard_index} wrote {len(rows)} rows to {args.shard_out} in {round(time.time() - t0, 1)}s (errors={errors})")


def classify_deadline(deadline_str, today_str, next_30_str):
    """Return ('passed'|'next30'|'future'|'none') for YYYY-MM-DD deadline."""
    dl = str(deadline_str or '').strip()
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', dl):
        return 'none'
    if dl < today_str:
        return 'passed'
    if dl <= next_30_str:
        return 'next30'
    return 'future'


def sanitize_sheet_title(name, used_titles):
    """Sanitize Excel worksheet title to <= 31 chars with unique case-insensitive name."""
    cleaned = re.sub(r'[\\/*?:\[\]]', ' ', str(name or 'Unassigned')).strip() or 'Unassigned'
    base = cleaned[:31]
    cand = base
    suffix = 2
    while cand.lower() in used_titles:
        tag = f" ({suffix})"
        cand = f"{cleaned[:31 - len(tag)]}{tag}"
        suffix += 1
    used_titles.add(cand.lower())
    return cand


def sort_key_urgency(r, today_str, next_30_str):
    """Sort Next-30-Day Red deadlines first, then Yellow Passed (newest first), then Future/Directions."""
    dl = str(r.get('deadline_date') or '').strip()
    kind = classify_deadline(dl, today_str, next_30_str)
    if kind == 'next30':
        # Earliest upcoming deadline first
        return (0, dl, str(r.get('order_date') or ''), str(r.get('case_key') or ''))
    if kind == 'passed':
        # Invert YYYYMMDD so most recent passed deadlines appear before historical 2008 ones
        ymd_int = int(dl.replace('-', ''))
        return (1, f"{99999999 - ymd_int:08d}", str(r.get('case_key') or ''))
    if kind == 'future':
        return (2, dl, str(r.get('order_date') or ''), str(r.get('case_key') or ''))
    has_dir = bool(r.get('has_directions') or str(r.get('directions') or '').strip())
    if has_dir:
        return (3, str(r.get('order_date') or ''), str(r.get('case_key') or ''))
    if r.get('order_type') in ('Order', 'Judgment'):
        return (4, str(r.get('order_date') or ''), str(r.get('case_key') or ''))
    return (5, '', str(r.get('case_key') or ''))


def write_excel_workbook(rows, output_path):
    """Build highlighted workbook with Summary, Master sheets, and per-DA sheets."""
    assistants_db = scu.load_assistants_db()
    for r in rows:
        ck = str(r.get('case_key') or '')
        m = re.match(r'^(?:FA|MA|SA|CA)/(\d+)/(\d+)$', ck)
        cno, cyr = (m.group(1), m.group(2)) if m else ('', '')
        resolved_da = scu.resolve_assistant_name(assistants_db, cno, cyr, ck)
        r['dealing_assistant'] = resolved_da or r.get('dealing_assistant') or 'Unassigned'

    now_ist = datetime.now(scu.IST)
    today_str = now_ist.strftime('%Y-%m-%d')
    next_30_str = (now_ist + timedelta(days=30)).strftime('%Y-%m-%d')

    wb = openpyxl.Workbook()
    ws_summary = wb.active
    ws_summary.title = 'Summary'
    ws_deadlines = wb.create_sheet('Deadlines & Directions')
    ws_all = wb.create_sheet('All Cases (Last Order)')
    used_titles = {'summary', 'deadlines & directions', 'all cases (last order)'}

    headers = [
        'Sl. No.', 'Case Number', 'Dealing Assistant', 'Appellant', 'Respondent',
        'Order Type', 'Last Order No.', 'Last Order Date', 'Bench / Coram',
        'Has Directions', 'Court Directions', 'Compliance Deadline', 'Deadline Status',
        'Order Summary', 'Analyzer', 'Case Status URL'
    ]
    col_widths = [8, 16, 22, 26, 26, 14, 14, 14, 26, 14, 44, 17, 20, 50, 20, 44]

    thin_side = Side(border_style='thin', color='CBD5E1')
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    header_fill = PatternFill(start_color='1E3A8A', end_color='1E3A8A', fill_type='solid')
    header_font = Font(name='Calibri', size=10, bold=True, color='FFFFFF')

    # User-specified highlighting:
    # - Passed deadlines (< today) -> YELLOW (#FEF08A)
    # - Next 30 days deadlines (today .. today+30d) -> RED (#FECACA)
    passed_fill = PatternFill(start_color='FEF08A', end_color='FEF08A', fill_type='solid')
    passed_font = Font(name='Calibri', size=10, bold=True, color='854D0E')

    next30_fill = PatternFill(start_color='FECACA', end_color='FECACA', fill_type='solid')
    next30_font = Font(name='Calibri', size=10, bold=True, color='991B1B')

    future_fill = PatternFill(start_color='E0F2FE', end_color='E0F2FE', fill_type='solid')
    future_font = Font(name='Calibri', size=10, bold=True, color='075985')

    alt_fill = PatternFill(start_color='F8FAFC', end_color='F8FAFC', fill_type='solid')
    normal_font = Font(name='Calibri', size=10, color='0F172A')
    link_font = Font(name='Calibri', size=10, color='1D4ED8', underline='single')

    def populate_sheet(ws, sheet_rows):
        ws.append(headers)
        ws.row_dimensions[1].height = 24
        for c_idx in range(1, len(headers) + 1):
            c = ws.cell(row=1, column=c_idx)
            c.fill = header_fill
            c.font = header_font
            c.alignment = Alignment(vertical='center', wrap_text=True)
            c.border = cell_border
            ws.column_dimensions[get_column_letter(c_idx)].width = col_widths[c_idx - 1]
        ws.freeze_panes = 'A2'

        url_col = len(headers)
        for r_idx, item in enumerate(sheet_rows, start=2):
            dl_str = str(item.get('deadline_date') or '').strip()
            dl_kind = classify_deadline(dl_str, today_str, next_30_str)
            has_dir = bool(item.get('has_directions') or str(item.get('directions') or '').strip())

            dl_label = (
                'ALREADY PASSED' if dl_kind == 'passed'
                else ('DUE IN NEXT 30 DAYS' if dl_kind == 'next30'
                else ('FUTURE (>30 DAYS)' if dl_kind == 'future'
                else ('DIRECTION ONLY' if has_dir else '')))
            )
            status_url = str(item.get('status_url') or '').strip()

            ws.append([
                r_idx - 1,
                item.get('case_key', ''),
                item.get('dealing_assistant', ''),
                item.get('appellant', ''),
                item.get('respondent', ''),
                item.get('order_type', ''),
                item.get('order_no', ''),
                item.get('order_date', ''),
                item.get('coram', ''),
                'YES' if has_dir else 'NO',
                item.get('directions', ''),
                dl_str,
                dl_label,
                item.get('summary', ''),
                item.get('analyzer', ''),
                status_url,
            ])

            if dl_kind == 'passed':
                row_fill, emph_font = passed_fill, passed_font
            elif dl_kind == 'next30':
                row_fill, emph_font = next30_fill, next30_font
            elif dl_kind == 'future':
                row_fill, emph_font = future_fill, future_font
            else:
                row_fill = alt_fill if r_idx % 2 == 0 else None
                emph_font = normal_font

            for c_idx in range(1, len(headers) + 1):
                c = ws.cell(row=r_idx, column=c_idx)
                c.border = cell_border
                if row_fill is not None:
                    c.fill = row_fill
                if c_idx == url_col and status_url.startswith('http'):
                    c.hyperlink = status_url
                    c.font = link_font
                elif c_idx in (2, 10, 12, 13):
                    c.font = emph_font
                else:
                    c.font = normal_font
                c.alignment = Alignment(vertical='top', wrap_text=True)

        ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, len(sheet_rows) + 1)}"

    sorted_all = sorted(rows, key=lambda r: sort_key_urgency(r, today_str, next_30_str))
    action_rows = [
        r for r in sorted_all
        if classify_deadline(r.get('deadline_date'), today_str, next_30_str) != 'none'
        or r.get('has_directions')
        or str(r.get('directions') or '').strip()
    ]

    populate_sheet(ws_deadlines, action_rows)
    populate_sheet(ws_all, sorted_all)

    # Group by Dealing Assistant & create a dedicated sheet per DA
    by_da = {}
    for r in sorted_all:
        da = r.get('dealing_assistant') or 'Unassigned'
        by_da.setdefault(da, []).append(r)

    da_names = sorted([k for k in by_da if k != 'Unassigned']) + (['Unassigned'] if 'Unassigned' in by_da else [])
    da_sheet_stats = []
    for da in da_names:
        da_rows = by_da[da]
        sheet_title = sanitize_sheet_title(da, used_titles)
        ws_da = wb.create_sheet(sheet_title)
        populate_sheet(ws_da, da_rows)

        da_passed = sum(1 for r in da_rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'passed')
        da_next30 = sum(1 for r in da_rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'next30')
        da_future = sum(1 for r in da_rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'future')
        da_orders = sum(1 for r in da_rows if r.get('order_type') in ('Order', 'Judgment'))
        da_sheet_stats.append((da, sheet_title, len(da_rows), da_orders, da_passed, da_next30, da_future))

    with_orders = sum(1 for r in rows if r.get('order_type') in ('Order', 'Judgment'))
    gemini_count = sum(1 for r in rows if str(r.get('analyzer') or '').startswith('Gemini'))
    rule_count = sum(1 for r in rows if r.get('analyzer') == 'Legal Rule Analyzer')
    passed_count = sum(1 for r in rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'passed')
    next30_count = sum(1 for r in rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'next30')
    future_count = sum(1 for r in rows if classify_deadline(r.get('deadline_date'), today_str, next_30_str) == 'future')
    fetch_errors = sum(1 for r in rows if r.get('order_type') == 'Fetch Error')

    summary_rows = [
        ('Patna High Court — Last Order & Deadlines Workbook (By Dealing Assistant)', 'Value', 'Notes / Legend'),
        ('Generated On (IST)', now_ist.strftime('%d %b %Y, %I:%M %p IST'), f'Reference Date: {today_str} | Next 30 Days through {next_30_str}'),
        ('Total Cases Compiled', len(rows), 'All mapped database cases (every Case Status URL is hyperlinked)'),
        ('Dealing Assistant Sheets Created', len(da_sheet_stats), 'Separate worksheet for every Dealing Assistant (plus Unassigned if any)'),
        ('Cases With Orders / Judgments', with_orders, f'Gemini AI: {gemini_count} | Legal Rule Analyzer fallback: {rule_count}'),
        ('Cases Without Uploaded Orders', sum(1 for r in rows if r.get('order_type') == 'No Order Found'), 'No order/judgment listed on Patna HC status page'),
        ('Fetch Errors', fetch_errors, 'Transient Patna HC timeout/HTTP errors during crawl'),
        ('Passed Deadlines (< ' + today_str + ')', passed_count, 'Highlighted in YELLOW (#FEF08A)'),
        ('Deadlines in Next 30 Days (' + today_str + ' .. ' + next_30_str + ')', next30_count, 'Highlighted in RED (#FECACA)'),
        ('Future Deadlines (> ' + next_30_str + ')', future_count, 'Highlighted in Light Blue (#E0F2FE)'),
        ('Total Action Rows (Directions / Deadlines)', len(action_rows), 'Listed in Deadlines & Directions sheet'),
    ]
    ws_summary.column_dimensions['A'].width = 44
    ws_summary.column_dimensions['B'].width = 20
    ws_summary.column_dimensions['C'].width = 56
    for idx, srow in enumerate(summary_rows, start=1):
        ws_summary.append(list(srow))
        for c_idx in range(1, 4):
            cell = ws_summary.cell(row=idx, column=c_idx)
            cell.border = cell_border
            if idx == 1:
                cell.fill = header_fill
                cell.font = header_font
            elif idx == 8:
                cell.fill = passed_fill
                cell.font = passed_font
            elif idx == 9:
                cell.fill = next30_fill
                cell.font = next30_font
            elif idx == 10:
                cell.fill = future_fill
                cell.font = future_font
            else:
                cell.font = normal_font

    # Append Per-Dealing-Assistant breakdown table with clickable sheet links
    start_da_row = len(summary_rows) + 3
    da_headers = ['Dealing Assistant (Click to Open Sheet)', 'Total Cases', 'With Orders', 'Passed Deadlines (Yellow)', 'Next 30 Days (Red)', 'Future (>30d)', 'No Order']
    for c_idx in range(1, len(da_headers) + 1):
        col_let = get_column_letter(c_idx)
        c = ws_summary.cell(row=start_da_row, column=c_idx, value=da_headers[c_idx - 1])
        c.fill = header_fill
        c.font = header_font
        c.border = cell_border
        if c_idx >= 4 and ws_summary.column_dimensions[col_let].width is None:
            ws_summary.column_dimensions[col_let].width = 22
    ws_summary.column_dimensions['D'].width = 24
    ws_summary.column_dimensions['E'].width = 22
    ws_summary.column_dimensions['F'].width = 16
    ws_summary.column_dimensions['G'].width = 14

    for offset, (da_name, sheet_title, tot, w_ord, n_pass, n_30, n_fut) in enumerate(da_sheet_stats, start=1):
        r_num = start_da_row + offset
        no_ord = tot - w_ord
        vals = [da_name, tot, w_ord, n_pass, n_30, n_fut, no_ord]
        for c_idx, val in enumerate(vals, start=1):
            cell = ws_summary.cell(row=r_num, column=c_idx, value=val)
            cell.border = cell_border
            if c_idx == 1:
                safe_t = sheet_title.replace("'", "''")
                cell.hyperlink = f"#'{safe_t}'!A1"
                cell.font = link_font
            elif c_idx == 4 and n_pass > 0:
                cell.fill = passed_fill
                cell.font = passed_font
            elif c_idx == 5 and n_30 > 0:
                cell.fill = next30_fill
                cell.font = next30_font
            else:
                cell.font = normal_font

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    wb.save(output_path)
    return {
        'total': len(rows),
        'with_orders': with_orders,
        'with_directions': len(action_rows),
        'passed_deadlines': passed_count,
        'next30_deadlines': next30_count,
        'future_deadlines': future_count,
        'da_sheets': len(da_sheet_stats),
        'errors': fetch_errors,
    }


_BATCH_GEMINI_MODELS = [
    'gemini-3.5-flash',
    'gemini-3.6-flash',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
]


def _extract_retry_seconds(resp):
    """Extract RetryInfo seconds from a 429 Gemini API error body if present."""
    try:
        data = resp.json()
        for d in (data.get('error', {}).get('details') or []):
            rd = str(d.get('retryDelay') or '')
            m = re.match(r'^(\d+(?:\.\d+)?)s$', rd.strip())
            if m:
                return float(m.group(1))
    except Exception:
        pass
    return 30.0


def _clamp_deadline(dl_str, order_date_str):
    s = str(dl_str or '').strip()
    if s.lower() in ('none', 'null', 'n/a'):
        return ''
    if not re.match(r'^\d{4}-\d{2}-\d{2}$', s):
        return ''
    if order_date_str and re.match(r'^\d{4}-\d{2}-\d{2}$', str(order_date_str)) and s < str(order_date_str):
        return ''
    return s


def batch_analyze_rows_with_gemini(rows, api_key, batch_size=15, workers=2):
    """Run multi-order batched Gemini analysis across all eligible rows cleanly without bursts."""
    if not api_key:
        return 0
    targets = [
        r for r in rows
        if r.get('order_type') in ('Order', 'Judgment')
        and len(re.sub(r'\s+', '', str(r.get('order_text') or ''))) >= 80
        and not str(r.get('analyzer') or '').startswith('Gemini')
    ]
    if not targets:
        return 0

    chunks = [targets[i:i + batch_size] for i in range(0, len(targets), batch_size)]
    print(f"Batch Gemini: analyzing {len(targets)} orders across {len(chunks)} batches (batch_size={batch_size}, workers={workers})")

    lock = threading.Lock()
    cooldowns = {}
    exhausted = set()
    strip_thinking = set()
    upgraded = 0
    t0 = time.time()

    def pick_model_or_wait():
        while True:
            now = time.time()
            with lock:
                available = [
                    m for m in _BATCH_GEMINI_MODELS
                    if m not in exhausted and cooldowns.get(m, 0) <= now
                ]
                if available:
                    return available[0]
                waiting = [
                    cooldowns[m] - now for m in _BATCH_GEMINI_MODELS
                    if m not in exhausted and m in cooldowns
                ]
                if not waiting:
                    return None
                soonest = min(waiting)
            if soonest > 90:
                return None
            time.sleep(max(0.5, min(soonest + 0.5, 65.0)))

    def process_chunk(chunk_idx, chunk):
        payload_items = [
            {
                'id': r['case_key'],
                'order_date': str(r.get('order_date') or ''),
                'text': str(r.get('order_text') or '')[:2400],
            }
            for r in chunk
        ]
        prompt = (
            "You are a senior legal clerk at the Patna High Court extracting court directions and compliance deadlines.\n"
            "Analyze EVERY order in the input JSON array independently and return a JSON array of objects preserving exact `id`.\n"
            "Rules:\n"
            "- Preserve the exact `id` string for every item.\n"
            "- Never output `deadline_date` earlier than `order_date` (ignore historical reference dates).\n"
            "- Compute exact `deadline_date` (YYYY-MM-DD) from `order_date` when a duration ('within two weeks', 'four weeks time', '15 days', 'one month', 'six weeks', '10 days') or future hearing/returnable date >= order_date is given; else null.\n"
            "- Set `has_directions` true if there is ANY compliance step, filing, defect removal, deficit fee deposit, notice, LCR call, trace report, stay direction, or fixed future listing date; false only if purely dismissed/disposed with no pending action.\n"
            "- Output empty string \"\" (never null) for string fields (`coram`, `directions`, `summary`).\n\n"
            "Schema: [{\"id\":\"...\",\"coram\":\"...\",\"has_directions\":true,\"directions\":\"...\",\"deadline_date\":\"YYYY-MM-DD or null\",\"summary\":\"1-2 sentence summary\"}]\n\n"
            f"Input:\n{json.dumps(payload_items, ensure_ascii=False)}"
        )

        row_by_id = {r['case_key']: r for r in chunk}
        sess = requests.Session()
        headers = {'Content-Type': 'application/json', 'x-goog-api-key': api_key}

        for _ in range(len(_BATCH_GEMINI_MODELS) + 3):
            model_name = pick_model_or_wait()
            if model_name is None:
                return 0
            gen_cfg = {'responseMimeType': 'application/json'}
            if model_name not in strip_thinking:
                gen_cfg['thinkingConfig'] = {'thinkingBudget': 0}

            try:
                endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
                resp = sess.post(
                    endpoint,
                    headers=headers,
                    json={'contents': [{'parts': [{'text': prompt}]}], 'generationConfig': gen_cfg},
                    timeout=55,
                )
                if resp.status_code == 400 and 'thinking' in resp.text.lower() and model_name not in strip_thinking:
                    with lock:
                        strip_thinking.add(model_name)
                    continue
                if resp.status_code in (429, 503):
                    retry_s = _extract_retry_seconds(resp) if resp.status_code == 429 else 15.0
                    with lock:
                        if retry_s > 180 and resp.status_code == 429:
                            exhausted.add(model_name)
                        else:
                            cooldowns[model_name] = time.time() + min(max(retry_s, 10.0), 70.0)
                    continue
                if resp.status_code == 404:
                    with lock:
                        exhausted.add(model_name)
                    continue
                if resp.status_code != 200:
                    with lock:
                        cooldowns[model_name] = time.time() + 15.0
                    continue

                data = resp.json()
                cands = data.get('candidates') or []
                if not cands:
                    continue
                parts = cands[0].get('content', {}).get('parts', [])
                raw_txt = "".join(p.get('text', '') for p in parts if not p.get('thought') and p.get('text')).strip()
                if raw_txt.startswith('```'):
                    raw_txt = re.sub(r'^```(?:json)?\s*', '', raw_txt)
                    raw_txt = re.sub(r'\s*```$', '', raw_txt)
                arr = json.loads(raw_txt)
                if not isinstance(arr, list):
                    continue

                local_up = 0
                for idx_res, item in enumerate(arr):
                    if not isinstance(item, dict):
                        continue
                    rid = str(item.get('id') or '')
                    target_row = row_by_id.get(rid)
                    if target_row is None and idx_res < len(chunk):
                        target_row = chunk[idx_res]
                    if target_row is None:
                        continue
                    ord_dt = str(target_row.get('order_date') or '')
                    dl_clean = _clamp_deadline(item.get('deadline_date'), ord_dt)
                    dirs_clean = scu.clean_ws(item.get('directions') or '')
                    has_dirs = bool(item.get('has_directions', False) or dirs_clean or dl_clean)
                    summ = scu.clean_ws(item.get('summary') or '')
                    cor = scu.clean_ws(item.get('coram') or '')

                    target_row['has_directions'] = has_dirs
                    target_row['directions'] = dirs_clean
                    target_row['deadline_date'] = dl_clean
                    if summ:
                        target_row['summary'] = summ
                    if cor:
                        target_row['coram'] = cor
                    target_row['analyzer'] = f"Gemini AI ({model_name})"
                    local_up += 1
                return local_up
            except Exception:
                with lock:
                    cooldowns[model_name] = time.time() + 5.0
                continue
        return 0

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futs = {pool.submit(process_chunk, idx, ch): idx for idx, ch in enumerate(chunks)}
        for done, fut in enumerate(as_completed(futs), start=1):
            upgraded += fut.result()
            if done % 10 == 0 or done == len(chunks):
                print(f"  Batch Gemini progress: [{done}/{len(chunks)}] upgraded={upgraded}/{len(targets)} elapsed={round(time.time()-t0,1)}s exhausted={sorted(exhausted)}")

    return upgraded


def merge_shards_to_excel(args):
    rows = []
    for path in args.inputs:
        with open(path, 'r', encoding='utf-8') as f:
            part = json.load(f)
        if isinstance(part, list):
            rows.extend(part)
    # Deduplicate by case_key cleanly
    seen = {}
    for r in rows:
        ck = r.get('case_key')
        if ck:
            seen[ck] = r
    merged_rows = list(seen.values())
    api_key = (os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY') or '').strip()
    if getattr(args, 'batch_gemini', False) and api_key:
        batch_analyze_rows_with_gemini(
            merged_rows,
            api_key=api_key,
            batch_size=getattr(args, 'batch_size', 15),
            workers=getattr(args, 'workers', 2),
        )
    # Clamp any historical rule deadlines < order_date
    for r in merged_rows:
        r['deadline_date'] = _clamp_deadline(r.get('deadline_date'), r.get('order_date'))
        r.pop('order_text', None)
    stats = write_excel_workbook(merged_rows, args.output)
    print(f"MERGED_EXCEL_OK: {args.output} | stats={stats}")


def rebuild_from_excel(args):
    wb = openpyxl.load_workbook(args.input, read_only=True)
    ws = wb['All Cases (Last Order)']
    raw_rows = list(ws.iter_rows(values_only=True))
    wb.close()
    if not raw_rows:
        raise RuntimeError("No rows in input workbook")
    hdr = [str(h or '').strip() for h in raw_rows[0]]
    col_map = {name: i for i, name in enumerate(hdr)}

    def get_col(row, name):
        idx = col_map.get(name)
        return row[idx] if (idx is not None and idx < len(row) and row[idx] is not None) else ''

    parsed_rows = []
    for r in raw_rows[1:]:
        ck = str(get_col(r, 'Case Number')).strip()
        if not ck:
            continue
        directions_val = str(get_col(r, 'Court Directions')).strip()
        has_dir_val = str(get_col(r, 'Has Directions')).strip().upper() == 'YES' or bool(directions_val)
        parsed_rows.append({
            'case_key': ck,
            'dealing_assistant': str(get_col(r, 'Dealing Assistant')).strip(),
            'appellant': str(get_col(r, 'Appellant')).strip(),
            'respondent': str(get_col(r, 'Respondent')).strip(),
            'order_type': str(get_col(r, 'Order Type')).strip(),
            'order_no': str(get_col(r, 'Last Order No.')).strip(),
            'order_date': str(get_col(r, 'Last Order Date')).strip(),
            'coram': str(get_col(r, 'Bench / Coram')).strip(),
            'has_directions': has_dir_val,
            'directions': directions_val,
            'deadline_date': str(get_col(r, 'Compliance Deadline')).strip(),
            'summary': str(get_col(r, 'Order Summary')).strip(),
            'analyzer': str(get_col(r, 'Analyzer')).strip(),
            'status_url': str(get_col(r, 'Case Status URL')).strip(),
        })
    stats = write_excel_workbook(parsed_rows, args.output)
    print(f"REBUILT_EXCEL_OK: {args.output} | stats={stats}")


def main():
    parser = argparse.ArgumentParser(description='Fast Sharded Patna HC Last-Order Excel Compiler')
    sub = parser.add_subparsers(dest='cmd', required=True)

    p_scan = sub.add_parser('scan', help='Scan one shard and write JSON rows')
    p_scan.add_argument('--shards', type=int, default=8)
    p_scan.add_argument('--shard-index', type=int, default=0)
    p_scan.add_argument('--workers', type=int, default=24)
    p_scan.add_argument('--limit', type=int, default=0)
    p_scan.add_argument('--use-gemini', action='store_true', help='Analyze court orders with Gemini first (fallback to Legal Rule Analyzer on failure)')
    p_scan.add_argument('--shard-out', type=str, required=True)

    p_merge = sub.add_parser('merge', help='Merge shard JSON files into one styled .xlsx')
    p_merge.add_argument('--output', type=str, required=True)
    p_merge.add_argument('--batch-gemini', action='store_true', help='Run paced batched Gemini analysis over extracted order texts')
    p_merge.add_argument('--batch-size', type=int, default=15)
    p_merge.add_argument('--workers', type=int, default=2)
    p_merge.add_argument('inputs', nargs='+')

    p_rebuild = sub.add_parser('rebuild', help='Rebuild styled per-DA Excel from an existing All Cases workbook')
    p_rebuild.add_argument('--input', type=str, required=True)
    p_rebuild.add_argument('--output', type=str, required=True)

    args = parser.parse_args()
    if args.cmd == 'scan':
        run_scan_shard(args)
    elif args.cmd == 'merge':
        merge_shards_to_excel(args)
    else:
        rebuild_from_excel(args)


if __name__ == '__main__':
    main()
