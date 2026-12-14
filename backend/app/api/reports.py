from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import effective_plan, get_current_user
from app.core.database import get_db
from app.models import Scan, Tree, User
from app.models.entities import ConditionClass

router = APIRouter(prefix='/reports', tags=['reports'])
WITA = ZoneInfo('Asia/Makassar')
MAX_REPORT_SCANS = 5000
REPORT_FONT = 'SawitSpaceMono'
# Explicit names instead of strftime('%A'): the server locale is not guaranteed,
# and an English or wrong weekday in a report is worse than none.
HARI = ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu')
UNCLASSIFIED = 'Belum terklasifikasi'


def _hari(value: date) -> str:
    return HARI[value.weekday()]


def _tanggal_wita(value: datetime) -> str:
    local = value.astimezone(WITA)
    return f'{_hari(local.date())}, {local:%d-%m-%Y %H:%M}'


def _hasil_label(scan) -> str:
    """Diagnosis text: the class name the user sees, never "Menunggu AI"."""
    name = (scan.condition_name or '').strip()
    if not name:
        return UNCLASSIFIED
    if scan.confidence is None:
        return name
    # The class names already contain brackets, so a second pair read badly.
    return f'{name} · {float(scan.confidence):.1f}%'


pdfmetrics.registerFont(TTFont(REPORT_FONT, str(Path(__file__).resolve().parent.parent / 'assets' / 'SpaceMono-Regular.ttf')))


def _plot_positions(points, left, bottom, plot_width, plot_height):
    """Map (lat, lon) pairs onto page coordinates.

    Latitude/longitude arrive as `Decimal` from `Numeric(9,6)` columns while the
    page geometry is `float`, and `float * Decimal` raises TypeError. That turned
    every report containing a located tree into an opaque HTTP 500, which the app
    could only show as "Permintaan belum berhasil". Converting up front keeps the
    mixed types away from reportlab.

    Returns the plotted positions, the normalised coordinates, and both ranges.
    """
    coords = [(float(lat), float(lon)) for lat, lon in points]
    lats = [pair[0] for pair in coords]
    lons = [pair[1] for pair in coords]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)
    positions = []
    for lat, lon in coords:
        x = left + plot_width * ((lon - min_lon) / (max_lon - min_lon) if max_lon != min_lon else .5)
        y = bottom + plot_height * ((lat - min_lat) / (max_lat - min_lat) if max_lat != min_lat else .5)
        positions.append((x, y))
    return positions, coords, (min_lat, max_lat), (min_lon, max_lon)


def _wrap(pdf, text, max_width, size):
    """Split text into lines that fit `max_width`, never dropping a word."""
    lines, current = [], ''
    for word in str(text).split():
        candidate = f'{current} {word}'.strip()
        if current and pdf.stringWidth(candidate, REPORT_FONT, size) > max_width:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines or ['']


@router.get('/pdf')
async def export_pdf(start_date: date, end_date: date, current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db)):
    if effective_plan(current_user) != 'pro':
        raise HTTPException(status_code=403, detail='PRO_REQUIRED')
    if end_date < start_date or end_date == date.max or start_date == date.min:
        raise HTTPException(status_code=422, detail='INVALID_DATE_RANGE')
    start = datetime.combine(start_date, time.min, WITA).astimezone(timezone.utc)
    end = datetime.combine(end_date + timedelta(days=1), time.min, WITA).astimezone(timezone.utc)
    scans = (await session.execute(
        select(
            Scan.id, Scan.scanned_at, Scan.top_condition_code, Scan.confidence,
            Tree.id.label('tree_id'), Tree.name.label('tree_name'), Tree.latitude, Tree.longitude,
            ConditionClass.name.label('condition_name'), ConditionClass.treatment,
        )
        .outerjoin(Tree, and_(Tree.id == Scan.tree_id, Tree.user_id == current_user.id))
        .outerjoin(ConditionClass, ConditionClass.id == Scan.condition_class_id)
        .where(Scan.user_id == current_user.id, Scan.scanned_at >= start, Scan.scanned_at < end)
        .order_by(Scan.scanned_at, Scan.id).limit(MAX_REPORT_SCANS + 1)
    )).all()
    if len(scans) > MAX_REPORT_SCANS:
        raise HTTPException(status_code=422, detail='REPORT_TOO_LARGE')
    if not scans:
        raise HTTPException(status_code=404, detail='REPORT_EMPTY')

    output = BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=0)
    width, height = A4
    pdf.setTitle('Laporan Sawit Care')
    margin = 45
    usable = width - margin * 2
    y = height - margin

    def new_page():
        pdf.showPage()
        pdf.setFont(REPORT_FONT, 9)
        return height - margin

    def ensure(space):
        nonlocal y
        if y < space:
            y = new_page()

    # A UUID tells the reader nothing, and the tree's own name is what the user
    # recognises. Unnamed trees fall back to a stable "Pohon N".
    tree_labels = {}
    for scan in scans:
        if getattr(scan, 'tree_id', None) is not None and scan.tree_id not in tree_labels:
            name = (scan.tree_name or '').strip()
            tree_labels[scan.tree_id] = name or f'Pohon {len(tree_labels) + 1}'

    pdf.setFont(REPORT_FONT, 14)
    pdf.drawString(margin, y, 'Laporan Sawit Care')
    y -= 22
    pdf.setFont(REPORT_FONT, 9)
    for line in [
        f'Periode: {start_date:%d-%m-%Y} s.d. {end_date:%d-%m-%Y} (WITA)',
        f'Jumlah scan: {len(scans)} · Pohon terlibat: {len(tree_labels)}',
    ]:
        pdf.drawString(margin, y, line)
        y -= 14
    y -= 8

    # --- Ringkasan per pohon -------------------------------------------------
    latest = {}
    for scan in scans:
        if getattr(scan, 'tree_id', None) is not None:
            timestamp = scan.scanned_at if scan.scanned_at.tzinfo else scan.scanned_at.replace(tzinfo=timezone.utc)
            previous = latest.get(scan.tree_id)
            if previous is None or (timestamp, str(scan.id)) > previous[0]:
                latest[scan.tree_id] = ((timestamp, str(scan.id)), scan)

    ensure(60)
    pdf.setFont(REPORT_FONT, 11)
    pdf.drawString(margin, y, 'Scan terbaru dalam periode per pohon')
    y -= 16
    pdf.setFont(REPORT_FONT, 8)
    for tree_id, ((timestamp, _), scan) in latest.items():
        label = tree_labels.get(tree_id, 'Pohon')
        for line in (f'{label} — {_tanggal_wita(timestamp)} WITA', f'   Kondisi: {_hasil_label(scan)}'):
            ensure(40)
            pdf.drawString(margin, y, line)
            y -= 12
    y -= 6

    # --- Ringkasan per hari --------------------------------------------------
    counts = Counter((scan.scanned_at if scan.scanned_at.tzinfo else scan.scanned_at.replace(tzinfo=timezone.utc)).astimezone(WITA).date() for scan in scans)
    ensure(60)
    pdf.setFont(REPORT_FONT, 11)
    pdf.drawString(margin, y, 'Ringkasan scan per hari (WITA)')
    y -= 16
    pdf.setFont(REPORT_FONT, 8)
    for day, count in sorted(counts.items()):
        ensure(40)
        pdf.drawString(margin, y, f'{_hari(day)}, {day:%d-%m-%Y}: {count} scan')
        y -= 12
    y -= 10

    # --- Tabel riwayat scan --------------------------------------------------
    columns = [
        ('Waktu (WITA)', 92),
        ('Lokasi / Pohon', 104),
        ('Hasil Diagnosa', 104),
        ('Saran Penanganan', usable - 92 - 104 - 104),
    ]
    row_size = 7

    def draw_header():
        nonlocal y
        pdf.setFont(REPORT_FONT, 8)
        x = margin
        for title, column_width in columns:
            pdf.drawString(x, y, title)
            x += column_width
        y -= 4
        pdf.line(margin, y, margin + usable, y)
        y -= 10
        pdf.setFont(REPORT_FONT, row_size)

    ensure(80)
    pdf.setFont(REPORT_FONT, 11)
    pdf.drawString(margin, y, 'Riwayat scan')
    y -= 18
    draw_header()

    for scan in scans:
        timestamp = scan.scanned_at if scan.scanned_at.tzinfo else scan.scanned_at.replace(tzinfo=timezone.utc)
        local = timestamp.astimezone(WITA)
        tree_label = tree_labels.get(getattr(scan, 'tree_id', None), 'Tanpa pohon')
        if scan.latitude is not None and scan.longitude is not None:
            # Brackets keep the name readable; without a separator the
            # coordinates ran straight into it.
            tree_label = f'{tree_label} ({float(scan.latitude):.5f}, {float(scan.longitude):.5f})'
        cells = [
            f'{local:%d-%m-%Y %H:%M}',
            tree_label,
            _hasil_label(scan),
            (scan.treatment or 'Belum tersedia').strip(),
        ]
        wrapped = [_wrap(pdf, cell, column_width - 8, row_size) for cell, (_, column_width) in zip(cells, columns)]
        row_height = max(len(lines) for lines in wrapped) * (row_size + 2.5) + 5
        if y - row_height < 55:
            y = new_page()
            draw_header()
        x = margin
        for lines, (_, column_width) in zip(wrapped, columns):
            line_y = y
            for line in lines:
                pdf.drawString(x, line_y, line)
                line_y -= row_size + 2.5
            x += column_width
        y -= row_height

    # --- Peta skematis -------------------------------------------------------
    # A coordinate plot, not a disease map or a geographic basemap.
    plot_entries = []
    seen_trees = set()
    for scan in scans:
        if getattr(scan, 'tree_id', None) is None or scan.tree_id in seen_trees:
            continue
        if scan.latitude is None or scan.longitude is None:
            continue
        seen_trees.add(scan.tree_id)
        plot_entries.append((tree_labels.get(scan.tree_id, 'Pohon'), scan.latitude, scan.longitude))
    if plot_entries:
        pdf.showPage()
        pdf.setFont(REPORT_FONT, 11)
        y = height - margin
        pdf.drawString(margin, y, 'Peta skematis lokasi pohon')
        y -= 16
        pdf.setFont(REPORT_FONT, 8)
        # Report trees and distinct coordinates separately: two trees can share a
        # spot, and the plot can only show one dot per coordinate.
        distinct = len({(lat, lon) for _, lat, lon in plot_entries})
        pdf.drawString(margin, y, f'{len(plot_entries)} pohon; {distinct} lokasi unik; bukan peta sebaran penyakit.')
        y -= 12
        pdf.drawString(margin, y, 'Koordinat dapat bertumpuk; tidak ada peta dasar.')
        # Sized to the content instead of the full page: a fixed tall box left a
        # mostly blank page behind every report.
        plot_height = 180
        left, bottom = margin + 15, y - plot_height - 24
        plot_width = usable - 30
        pdf.rect(left, bottom, plot_width, plot_height)
        positions, _, (min_lat, max_lat), (min_lon, max_lon) = _plot_positions(
            [(lat, lon) for _, lat, lon in plot_entries], left, bottom, plot_width, plot_height
        )
        for (x, y_pos), (label, _, _) in zip(positions, plot_entries):
            pdf.circle(x, y_pos, 2.5, fill=1)
            # Label beside the point so the plot reads without a legend.
            pdf.drawString(x + 5, y_pos - 2, label)
        y = bottom - 16
        pdf.drawString(margin, y, f'Lintang: {min_lat:.5f} hingga {max_lat:.5f}')
        y -= 12
        pdf.drawString(margin, y, f'Bujur: {min_lon:.5f} hingga {max_lon:.5f}')
        y -= 12
        pdf.drawString(margin, y, 'Utara di atas; timur di kanan. Skala sumbu berbeda.')
        if max_lon - min_lon > 180:
            y -= 12
            pdf.drawString(margin, y, 'Antimeridian: jarak pada gambar dapat menyesatkan.')

    pdf.save()
    return Response(output.getvalue(), media_type='application/pdf', headers={'Content-Disposition': 'attachment; filename="laporan-sawit-care.pdf"', 'Cache-Control': 'no-store'})
