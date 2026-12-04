#!/usr/bin/env python3
"""
Patna High Court — Master Batch Last-Order Gemini Analyzer & Excel Exporter
==========================================================================
Analyzes the latest (last) court order / judgment of every mapped case in the
portal database using Gemini AI first (falling back to Legal Rule Analyzer only
if Gemini fails), and exports a highlighted .xlsx workbook emphasizing
compliance deadlines and judicial directions.
"""

import os
import sys
import re
import json
import time
import argparse
import threading
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor, as_completed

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

CACHE_PATH = os.path.join(SCRIPT_DIR, 'last_orders_cache.json')
PDF_CACHE_DIR = os.path.join(SCRIPT_DIR, 'last_orders_pdf_cache')
EXPORT_DIR = os.path.join(scu.BASE_DIR, 'exports')
GEMINI_SEMAPHORE = threading.Semaphore(8)


def pick_latest_order(orders, judgments):
    """Select the most recent order or judgment record by date and serial/order number."""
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
    candidates.sort(key=lambda item: (item[0], item[1], item[2]), reverse=True)
    _, _, _, kind, chosen = candidates[0]
    return kind, chosen


def process_single_case(session, case_key, status_url, cases_db, assistants_db, api_key):
    """Fetch a case status page, locate its last order PDF, and analyze with Gemini first."""
    case_type = 'First Appeal'
    case_code = 'FA'
    case_no = ''
    case_year = ''
    m = re.match(r'^(FA|MA|SA|CA)/(\d+)/(\d+)$', case_key)
    if m:
        case_code, case_no, case_year = m.group(1), m.group(2), m.group(3)
        case_type = {'FA': 'First Appeal', 'MA': 'Misc. Appeal', 'SA': 'Second Appeal', 'CA': 'Civil Appeal'}.get(case_code, 'First Appeal')

    c_info = cases_db.get(case_key) or cases_db.get(f"{case_no}/{case_year}") or {}
    appellant = scu.clean_ws(c_info.get('appellant', ''))
    respondent = scu.clean_ws(c_info.get('respondent', ''))
    da_name = scu.resolve_assistant_name(assistants_db, case_no, case_year, case_key)

    resp = session.get(status_url, headers=scu.HEADERS, verify=False, timeout=15)
    if resp.status_code != 200 or not resp.text:
        raise RuntimeError(f"HTTP {resp.status_code}")

    html_text = resp.text
    documents, ao_filings, orders, judgments, proceedings, form_tokens = scu.parse_status_page(html_text)
    low_html = html_text.lower()
    has_markers = (
        bool(documents or ao_filings or orders or judgments or proceedings)
        or ('ctl00_MainContent_' in html_text)
        or ('patna high court' in low_html and ('case status' in low_html or 'gvorders' in low_html))
    )
    if not has_markers:
        raise RuntimeError("Unrecognized or soft-error HTML page")

    kind, item = pick_latest_order(orders, judgments)
    base_row = {
        'case_key': case_key,
        'case_type': case_type,
        'case_no': case_no,
        'case_year': case_year,
        'dealing_assistant': da_name or 'Unassigned',
        'appellant': appellant,
        'respondent': respondent,
        'status_url': status_url,
        'scanned_at': datetime.now(scu.IST).isoformat(),
    }

    if not item:
        return {
            **base_row,
            'order_type': 'No Order Found',
            'order_no': '',
            'order_date': '',
            'coram': '',
            'has_directions': False,
            'directions': '',
            'deadline_date': '',
            'summary': 'No uploaded order or judgment listed on the Patna High Court status page.',
            'ai_engine': 'None',
            'pdf_cached': False,
        }

    if kind == 'order':
        ord_no = scu.clean_ws(item.get('order_number', ''))
        ord_dt = str(item.get('order_date') or '')
        if not appellant and item.get('petitioner'):
            base_row['appellant'] = scu.clean_ws(item.get('petitioner', ''))
        if not respondent and item.get('respondent'):
            base_row['respondent'] = scu.clean_ws(item.get('respondent', ''))
        kind_tag = 'Order'
    else:
        ord_no = scu.clean_ws(item.get('judgment_number', ''))
        ord_dt = str(item.get('judgment_date') or '')
        if not base_row['appellant'] and orders:
            base_row['appellant'] = scu.clean_ws(orders[0].get('petitioner', ''))
        if not base_row['respondent'] and orders:
            base_row['respondent'] = scu.clean_ws(orders[0].get('respondent', ''))
        kind_tag = 'Judgment'

    safe_no = re.sub(r'[^A-Za-z0-9._-]', '_', ord_no or '1')
    safe_dt = re.sub(r'[^0-9A-Za-z_-]', '', ord_dt or '')
    primary_fname = f"{case_code}_{case_no}_{case_year}_{kind_tag}_{safe_no}_{safe_dt or '1'}.pdf"
    legacy_fname = f"{case_code}_{case_no}_{case_year}_{kind_tag}_{safe_no}.pdf"

    pdf_path = os.path.join(PDF_CACHE_DIR, primary_fname)
    for candidate_dir, fname in (
        (scu.PDF_DIR, primary_fname),
        (scu.PDF_DIR, legacy_fname),
        (PDF_CACHE_DIR, primary_fname),
    ):
        cand = os.path.join(candidate_dir, fname)
        if os.path.exists(cand) and os.path.getsize(cand) > 0:
            pdf_path = cand
            break

    if not os.path.exists(pdf_path) and item.get('button_name'):
        os.makedirs(PDF_CACHE_DIR, exist_ok=True)
        scu.download_order_pdf(session, status_url, form_tokens, item['button_name'], pdf_path)

    has_pdf = os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0
    extracted_text = scu.extract_pdf_text(pdf_path) if has_pdf else ''
    with GEMINI_SEMAPHORE:
        analysis = scu.analyze_order_with_gemini(
            extracted_text,
            ord_dt,
            api_key=api_key,
            pdf_path=pdf_path if has_pdf else None,
        )

    return {
        **base_row,
        'order_type': kind_tag,
        'order_no': ord_no,
        'order_date': ord_dt,
        'coram': analysis.get('coram') or '',
        'has_directions': bool(analysis.get('has_directions')),
        'directions': scu.clean_ws(analysis.get('directions', '')),
        'deadline_date': str(analysis.get('deadline_date') or '').strip(),
        'summary': scu.clean_ws(analysis.get('gemini_summary', '')),
        'ai_engine': analysis.get('ai_engine') or 'Legal Rule Analyzer',
        'pdf_cached': has_pdf,
    }


def write_excel_workbook(rows, output_path, total_mapped):
    """Write a multi-sheet highlighted .xlsx workbook from analyzed last-order rows."""
    wb = openpyxl.Workbook()
    ws_action = wb.active
    ws_action.title = 'Directions & Deadlines'
    ws_all = wb.create_sheet('All Cases (Last Order)')
    ws_summary = wb.create_sheet('Summary', 0)

    headers = [
        'Sl. No.', 'Case Number', 'Dealing Assistant', 'Appellant', 'Respondent',
        'Order Type', 'Last Order No.', 'Last Order Date', 'Bench / Coram',
        'Has Directions', 'Court Directions', 'Compliance Deadline',
        'AI Summary', 'AI Engine', 'Case Status URL'
    ]
    col_widths = [8, 16, 22, 26, 26, 13, 15, 14, 28, 15, 44, 18, 54, 26, 40]

    thin_side = Side(border_style='thin', color='CBD5E1')
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    header_fill = PatternFill(start_color='1E3A8A', end_color='1E3A8A', fill_type='solid')
    header_font = Font(name='Calibri', size=10, bold=True, color='FFFFFF')

    deadline_fill = PatternFill(start_color='FEE2E2', end_color='FEE2E2', fill_type='solid')
    deadline_bold_font = Font(name='Calibri', size=10, bold=True, color='991B1B')

    direction_fill = PatternFill(start_color='FEF3C7', end_color='FEF3C7', fill_type='solid')
    direction_bold_font = Font(name='Calibri', size=10, bold=True, color='92400E')

    alt_fill = PatternFill(start_color='F8FAFC', end_color='F8FAFC', fill_type='solid')
    normal_font = Font(name='Calibri', size=10, color='0F172A')

    def populate_sheet(ws, sheet_rows):
        ws.append(headers)
        ws.row_dimensions[1].height = 24
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(vertical='center', wrap_text=True)
            cell.border = cell_border
            ws.column_dimensions[get_column_letter(col_idx)].width = col_widths[col_idx - 1]

        ws.freeze_panes = 'A2'
        for r_idx, item in enumerate(sheet_rows, start=2):
            has_deadline = bool(str(item.get('deadline_date') or '').strip())
            has_dir = bool(item.get('has_directions') or str(item.get('directions') or '').strip())
            vals = [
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
                item.get('deadline_date', ''),
                item.get('summary', ''),
                item.get('ai_engine', ''),
                item.get('status_url', ''),
            ]
            ws.append(vals)

            row_fill = deadline_fill if has_deadline else (direction_fill if has_dir else (alt_fill if r_idx % 2 == 0 else None))
            emph_font = deadline_bold_font if has_deadline else (direction_bold_font if has_dir else normal_font)
            for c_idx in range(1, len(headers) + 1):
                c = ws.cell(row=r_idx, column=c_idx)
                c.border = cell_border
                if row_fill is not None:
                    c.fill = row_fill
                # Bold emphasis on Case No (2), Has Directions (10), Directions (11), Deadline (12)
                c.font = emph_font if c_idx in (2, 10, 11, 12) else normal_font
                c.alignment = Alignment(vertical='top', wrap_text=True)

        ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, len(sheet_rows) + 1)}"

    sorted_all = sorted(
        rows,
        key=lambda r: (
            0 if r.get('deadline_date') else (1 if r.get('has_directions') else 2),
            r.get('deadline_date') or '9999-12-31',
            r.get('case_key') or '',
        ),
    )
    action_rows = [
        r for r in sorted_all
        if r.get('has_directions') or str(r.get('directions') or '').strip() or str(r.get('deadline_date') or '').strip()
    ]

    populate_sheet(ws_action, action_rows)
    populate_sheet(ws_all, sorted_all)

    gemini_count = sum(1 for r in rows if str(r.get('ai_engine') or '').startswith('Gemini'))
    fallback_count = sum(1 for r in rows if str(r.get('ai_engine') or '') in ('Legal Rule Analyzer', 'PDF Reader'))
    with_orders = sum(1 for r in rows if r.get('order_type') != 'No Order Found')
    with_dirs = sum(1 for r in rows if r.get('has_directions') or str(r.get('directions') or '').strip())
    with_deadlines = sum(1 for r in rows if str(r.get('deadline_date') or '').strip())

    summary_rows = [
        ('Metric', 'Value', 'Notes'),
        ('Report Generated (IST)', datetime.now(scu.IST).strftime('%d %b %Y, %I:%M %p IST'), 'Patna High Court First Appeal Section'),
        ('Total Mapped Cases in Registry', total_mapped, 'From shared/case_urls.js + Supabase'),
        ('Cases Processed in Report', len(rows), 'Latest order fetched per case'),
        ('Cases With Orders / Judgments', with_orders, 'Excluding cases without uploaded orders'),
        ('Analyzed via Gemini AI', gemini_count, 'Primary AI engine (gemini-4-hydrogen / flash-lite)'),
        ('Analyzed via Legal Rule Analyzer (Fallback)', fallback_count, 'Used only when Gemini failed or key absent'),
        ('Cases With Court Directions', with_dirs, 'Highlighted in Amber / Red'),
        ('Cases With Compliance Deadlines', with_deadlines, 'Highlighted in Soft Red (#FEE2E2)'),
    ]
    ws_summary.column_dimensions['A'].width = 38
    ws_summary.column_dimensions['B'].width = 24
    ws_summary.column_dimensions['C'].width = 48
    for idx, srow in enumerate(summary_rows, start=1):
        ws_summary.append(list(srow))
        for c_idx in range(1, 4):
            cell = ws_summary.cell(row=idx, column=c_idx)
            cell.border = cell_border
            if idx == 1:
                cell.fill = header_fill
                cell.font = header_font
            else:
                cell.font = direction_bold_font if idx == 8 else (deadline_bold_font if idx == 9 else normal_font)
                if idx == 8:
                    cell.fill = direction_fill
                elif idx == 9:
                    cell.fill = deadline_fill

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    wb.save(output_path)
    return {
        'total_rows': len(rows),
        'with_orders': with_orders,
        'gemini_count': gemini_count,
        'fallback_count': fallback_count,
        'action_rows': len(action_rows),
        'with_deadlines': with_deadlines,
    }


def main():
    parser = argparse.ArgumentParser(description='Analyze the last order of all mapped cases via Gemini and export highlighted Excel.')
    parser.add_argument('--api-key', type=str, default=None, help='Google Gemini API key (or set GEMINI_API_KEY env var)')
    parser.add_argument('--output', type=str, default=None, help='Destination .xlsx file path')
    parser.add_argument('--limit', type=int, default=0, help='Optional limit of cases to process (0 = all mapped cases)')
    parser.add_argument('--workers', type=int, default=24, help='Concurrent worker threads (default: 24)')
    parser.add_argument('--single-case', type=str, default=None, help='Analyze a single case key (e.g. FA/213/1974)')
    parser.add_argument('--no-resume', action='store_true', help='Ignore cached progress in scripts/last_orders_cache.json')
    parser.add_argument('--rule-only', action='store_true', help='Use built-in Legal Rule Analyzer directly for fast batch processing (skip Gemini API)')
    parser.add_argument('--allow-no-gemini', action='store_true', help='Allow running without a GEMINI_API_KEY (uses Legal Rule Analyzer fallback)')
    args = parser.parse_args()

    api_key = '' if args.rule_only else (args.api_key or os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY') or '').strip()
    if not api_key and not args.allow_no_gemini and not args.rule_only:
        print('ERROR: No GEMINI_API_KEY provided. Pass --api-key YOUR_KEY or set GEMINI_API_KEY environment variable.')
        print('       (Use --rule-only or --allow-no-gemini for Legal Rule Analyzer mode.)')
        sys.exit(2)

    default_name = f"Patna_HC_All_Cases_Last_Orders_{datetime.now(scu.IST).strftime('%Y-%m-%d')}.xlsx"
    output_path = os.path.abspath(args.output or os.path.join(EXPORT_DIR, default_name))

    case_urls = scu.fetch_supabase_extra_case_urls(scu.load_case_urls())
    cases_db = scu.load_cases_db()
    assistants_db = scu.load_assistants_db()

    if args.single_case:
        if args.single_case not in case_urls:
            print(f"ERROR: {args.single_case} not found in case registry.")
            sys.exit(1)
        target_items = [(args.single_case, case_urls[args.single_case])]
    else:
        target_items = list(case_urls.items())
        if args.limit and args.limit > 0:
            target_items = target_items[:args.limit]

    cache = {}
    if not args.no_resume and os.path.exists(CACHE_PATH):
        try:
            with open(CACHE_PATH, 'r', encoding='utf-8') as f:
                raw_cache = json.load(f)
            if isinstance(raw_cache, dict):
                cache = raw_cache
        except Exception:
            cache = {}

    pending = []
    for k, url in target_items:
        cached = cache.get(k)
        if cached and not args.no_resume:
            eng = str(cached.get('ai_engine') or '')
            # Skip cached rows if already Gemini-analyzed, OR no order existed, OR we have no key
            if eng.startswith('Gemini') or cached.get('order_type') == 'No Order Found' or not api_key:
                continue
        pending.append((k, url))

    print(f"Total target cases: {len(target_items)} | Cached ready: {len(target_items) - len(pending)} | To scan/analyze: {len(pending)}")

    lock = threading.Lock()
    thread_local = threading.local()

    def get_session():
        s = getattr(thread_local, 'session', None)
        if s is None:
            s = requests.Session()
            s.headers.update(scu.HEADERS)
            retry = Retry(total=2, backoff_factor=0.3, status_forcelist=[500, 502, 503, 504])
            adapter = HTTPAdapter(pool_connections=2, pool_maxsize=2, max_retries=retry)
            s.mount('https://', adapter)
            s.mount('http://', adapter)
            thread_local.session = s
        return s

    errors = 0
    done = 0
    if pending:
        def worker(pair):
            ckey, curl = pair
            return process_single_case(get_session(), ckey, curl, cases_db, assistants_db, api_key)

        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            futs = {pool.submit(worker, pair): pair[0] for pair in pending}
            for fut in as_completed(futs):
                ckey = futs[fut]
                done += 1
                try:
                    row = fut.result()
                    with lock:
                        cache[ckey] = row
                        if done % 50 == 0:
                            scu.atomic_write_json(CACHE_PATH, cache, ensure_ascii=False, indent=2)
                    if done % 100 == 0 or done == len(pending):
                        print(f"  [{done}/{len(pending)}] {ckey}: {row.get('order_type')} ({row.get('ai_engine')})")
                except Exception as exc:
                    errors += 1
                    if errors <= 25:
                        print(f"  [{done}/{len(pending)}] Error {ckey}: {exc}")

        scu.atomic_write_json(CACHE_PATH, cache, ensure_ascii=False, indent=2)

    final_rows = [cache[k] for k, _ in target_items if k in cache]
    stats = write_excel_workbook(final_rows, output_path, len(case_urls))
    print(f"\nExcel generated: {output_path}")
    print(f"Summary: {stats} | Fetch errors: {errors}")


if __name__ == '__main__':
    main()
