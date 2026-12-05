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
import tempfile
import argparse
from datetime import datetime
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


def process_case(session, case_key, status_url, cases_db, assistants_db, snapshots, tmp_dir):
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
    if item.get('button_name'):
        safe_key = re.sub(r'[^A-Za-z0-9._-]', '_', case_key)
        pdf_path = os.path.join(tmp_dir, f"{safe_key}.pdf")
        try:
            scu.download_order_pdf(session, status_url, form_tokens, item['button_name'], pdf_path)
            if os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0:
                has_pdf = True
                extracted_text = scu.extract_pdf_text(pdf_path)
        finally:
            if os.path.exists(pdf_path):
                try:
                    os.remove(pdf_path)
                except Exception:
                    pass

    analysis = scu.rule_based_order_analyzer(extracted_text, ord_dt)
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
    print(f"Shard {args.shard_index}/{args.shards}: {len(shard_items)} cases (of {len(all_items)} total), workers={args.workers}")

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
            return process_case(get_session(), ckey, curl, cases_db, assistants_db, snapshots, tmp_dir), None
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


def write_excel_workbook(rows, output_path):
    """Build highlighted 3-sheet .xlsx workbook sorted with deadlines first."""
    wb = openpyxl.Workbook()
    ws_summary = wb.active
    ws_summary.title = 'Summary'
    ws_deadlines = wb.create_sheet('Deadlines & Directions')
    ws_all = wb.create_sheet('All Cases (Last Order)')

    headers = [
        'Sl. No.', 'Case Number', 'Dealing Assistant', 'Appellant', 'Respondent',
        'Order Type', 'Last Order No.', 'Last Order Date', 'Bench / Coram',
        'Has Directions', 'Court Directions', 'Compliance Deadline',
        'Order Summary', 'Analyzer', 'Case Status URL'
    ]
    col_widths = [8, 16, 22, 26, 26, 14, 15, 14, 28, 15, 46, 18, 54, 22, 40]

    thin_side = Side(border_style='thin', color='CBD5E1')
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    header_fill = PatternFill(start_color='1E3A8A', end_color='1E3A8A', fill_type='solid')
    header_font = Font(name='Calibri', size=10, bold=True, color='FFFFFF')

    deadline_fill = PatternFill(start_color='FEE2E2', end_color='FEE2E2', fill_type='solid')
    deadline_font = Font(name='Calibri', size=10, bold=True, color='991B1B')

    direction_fill = PatternFill(start_color='FEF3C7', end_color='FEF3C7', fill_type='solid')
    direction_font = Font(name='Calibri', size=10, bold=True, color='92400E')

    alt_fill = PatternFill(start_color='F8FAFC', end_color='F8FAFC', fill_type='solid')
    normal_font = Font(name='Calibri', size=10, color='0F172A')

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

        for r_idx, item in enumerate(sheet_rows, start=2):
            has_deadline = bool(str(item.get('deadline_date') or '').strip())
            has_dir = bool(item.get('has_directions') or str(item.get('directions') or '').strip())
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
                item.get('deadline_date', ''),
                item.get('summary', ''),
                item.get('analyzer', ''),
                item.get('status_url', ''),
            ])
            row_fill = deadline_fill if has_deadline else (direction_fill if has_dir else (alt_fill if r_idx % 2 == 0 else None))
            emph_font = deadline_font if has_deadline else (direction_font if has_dir else normal_font)
            for c_idx in range(1, len(headers) + 1):
                c = ws.cell(row=r_idx, column=c_idx)
                c.border = cell_border
                if row_fill is not None:
                    c.fill = row_fill
                c.font = emph_font if c_idx in (2, 10, 11, 12) else normal_font
                c.alignment = Alignment(vertical='top', wrap_text=True)

        ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{max(1, len(sheet_rows) + 1)}"

    sorted_all = sorted(
        rows,
        key=lambda r: (
            0 if str(r.get('deadline_date') or '').strip() else (1 if (r.get('has_directions') or str(r.get('directions') or '').strip()) else (2 if r.get('order_type') in ('Order', 'Judgment') else 3)),
            str(r.get('deadline_date') or '9999-99-99'),
            str(r.get('order_date') or ''),
            str(r.get('case_key') or ''),
        )
    )
    action_rows = [
        r for r in sorted_all
        if str(r.get('deadline_date') or '').strip() or r.get('has_directions') or str(r.get('directions') or '').strip()
    ]

    populate_sheet(ws_deadlines, action_rows)
    populate_sheet(ws_all, sorted_all)

    with_orders = sum(1 for r in rows if r.get('order_type') in ('Order', 'Judgment'))
    with_deadlines = sum(1 for r in rows if str(r.get('deadline_date') or '').strip())
    scanned_pdfs = sum(1 for r in rows if r.get('analyzer') == 'PDF Reader')
    fetch_errors = sum(1 for r in rows if r.get('order_type') == 'Fetch Error')

    summary_rows = [
        ('Patna High Court — All Cases Last-Order & Deadlines Report', 'Value', 'Notes'),
        ('Generated On (IST)', datetime.now(scu.IST).strftime('%d %b %Y, %I:%M %p IST'), 'Fast Sharded Compiler (Legal Rule Analyzer)'),
        ('Total Cases Compiled', len(rows), 'All mapped database cases'),
        ('Cases With Orders / Judgments', with_orders, 'Latest order or judgment extracted per case'),
        ('Cases Without Uploaded Orders', sum(1 for r in rows if r.get('order_type') == 'No Order Found'), 'No order/judgment listed on Patna HC status page'),
        ('Fetch Errors', fetch_errors, 'Transient timeout/HTTP errors (if any)'),
        ('Scanned PDFs (Image-Only)', scanned_pdfs, 'Order PDF contained image scans without selectable text'),
        ('Cases Highlighted With Directions', len(action_rows), 'Soft Amber (#FEF3C7) — see Deadlines & Directions sheet'),
        ('Cases Highlighted With Deadlines', with_deadlines, 'Soft Red (#FEE2E2) — sorted at top of sheets'),
    ]
    ws_summary.column_dimensions['A'].width = 40
    ws_summary.column_dimensions['B'].width = 24
    ws_summary.column_dimensions['C'].width = 52
    for idx, srow in enumerate(summary_rows, start=1):
        ws_summary.append(list(srow))
        for c_idx in range(1, 4):
            cell = ws_summary.cell(row=idx, column=c_idx)
            cell.border = cell_border
            if idx == 1:
                cell.fill = header_fill
                cell.font = header_font
            elif idx == 8:
                cell.fill = direction_fill
                cell.font = direction_font
            elif idx == 9:
                cell.fill = deadline_fill
                cell.font = deadline_font
            else:
                cell.font = normal_font

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    wb.save(output_path)
    return {
        'total': len(rows),
        'with_orders': with_orders,
        'with_directions': len(action_rows),
        'with_deadlines': with_deadlines,
        'scanned_pdfs': scanned_pdfs,
        'errors': fetch_errors,
    }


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
    stats = write_excel_workbook(merged_rows, args.output)
    print(f"MERGED_EXCEL_OK: {args.output} | stats={stats}")


def main():
    parser = argparse.ArgumentParser(description='Fast Sharded Patna HC Last-Order Excel Compiler')
    sub = parser.add_subparsers(dest='cmd', required=True)

    p_scan = sub.add_parser('scan', help='Scan one shard and write JSON rows')
    p_scan.add_argument('--shards', type=int, default=8)
    p_scan.add_argument('--shard-index', type=int, default=0)
    p_scan.add_argument('--workers', type=int, default=24)
    p_scan.add_argument('--limit', type=int, default=0)
    p_scan.add_argument('--shard-out', type=str, required=True)

    p_merge = sub.add_parser('merge', help='Merge shard JSON files into one styled .xlsx')
    p_merge.add_argument('--output', type=str, required=True)
    p_merge.add_argument('inputs', nargs='+')

    args = parser.parse_args()
    if args.cmd == 'scan':
        run_scan_shard(args)
    else:
        merge_shards_to_excel(args)


if __name__ == '__main__':
    main()
