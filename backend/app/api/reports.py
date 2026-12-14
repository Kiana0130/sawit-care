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

router = APIRouter(prefix='/reports', tags=['reports'])
WITA = ZoneInfo('Asia/Makassar')
MAX_REPORT_SCANS = 5000
REPORT_FONT = 'SawitSpaceMono'
# Explicit names instead of strftime('%A'): the server locale is not guaranteed,
# and an English or wrong weekday in a report is worse than none.
HARI = ('Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu')


def _hari(value: date) -> str:
    return HARI[value.weekday()]


def _tanggal_wita(value: datetime) -> str:
    local = value.astimezone(WITA)
    return f'{_hari(local.date())}, {local:%d-%m-%Y %H:%M}'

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


@router.get('/pdf')
async def export_pdf(start_date: date, end_date: date, current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_db)):
    if effective_plan(current_user) != 'pro':
        raise HTTPException(status_code=403, detail='PRO_REQUIRED')
    if end_date < start_date or end_date == date.max or start_date == date.min:
        raise HTTPException(status_code=422, detail='INVALID_DATE_RANGE')
    start = datetime.combine(start_date, time.min, WITA).astimezone(timezone.utc)
    end = datetime.combine(end_date + timedelta(days=1), time.min, WITA).astimezone(timezone.utc)
    scans = (await session.execute(select(Scan.id, Scan.scanned_at, Tree.id.label('tree_id'), Tree.name, Tree.latitude, Tree.longitude).outerjoin(Tree, and_(Tree.id == Scan.tree_id, Tree.user_id == current_user.id)).where(Scan.user_id == current_user.id, Scan.scanned_at >= start, Scan.scanned_at < end).order_by(Scan.scanned_at, Scan.id).limit(MAX_REPORT_SCANS + 1))).all()
    if len(scans) > MAX_REPORT_SCANS:
        raise HTTPException(status_code=422, detail='REPORT_TOO_LARGE')
    if not scans:
        raise HTTPException(status_code=404, detail='REPORT_EMPTY')
    output = BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4, pageCompression=0)
    pdf.setFont(REPORT_FONT, 12)
    width, height = A4
    pdf.setTitle('Laporan Sawit Care')
    y = height - 50
    for line in ['Laporan Sawit Care', f'Periode: {start_date} - {end_date} WITA', f'Jumlah scan: {len(scans)}', 'Hasil AI dan saran penanganan: menunggu model AI.', 'Peta sebaran penyakit belum tersedia tanpa hasil AI.', '']:
        pdf.drawString(45, y, line)
        y -= 20
    tree_ids = [getattr(scan, 'tree_id', None) for scan in scans]
    linked_count = sum(tree_id is not None for tree_id in tree_ids)
    for line in [f'Pohon berbeda dengan scan: {len(set(tree_ids) - {None})}', f'Scan terhubung ke pohon: {linked_count}', f'Scan tanpa pohon: {len(scans) - linked_count}', '']:
        pdf.drawString(45, y, line)
        y -= 20
    latest = {}
    for scan in scans:
        if getattr(scan, 'tree_id', None) is not None:
            timestamp = scan.scanned_at if scan.scanned_at.tzinfo else scan.scanned_at.replace(tzinfo=timezone.utc)
            previous = latest.get(scan.tree_id)
            if previous is None or (timestamp, str(scan.id)) > previous[0]:
                latest[scan.tree_id] = ((timestamp, str(scan.id)), scan)
    for line in [f'Kondisi pohon dalam periode: tidak diketahui {len(latest)}',
                 'Jumlah sehat dan sakit: tidak diketahui',
                 'Hanya pohon dengan scan dalam periode; bukan seluruh pohon.',
                 'Scan terbaru dalam periode per pohon']:
        if y < 55:
            pdf.showPage()
            pdf.setFont(REPORT_FONT, 12)
            y = height - 50
        pdf.drawString(45, y, line)
        y -= 18
    for tree_id, ((timestamp, _), scan) in latest.items():
        for line in [f'Pohon: {tree_id}', f'{_tanggal_wita(timestamp)} WITA',
                     'Kondisi: tidak diketahui', 'Penanganan: belum tersedia']:
            if y < 55:
                pdf.showPage()
                pdf.setFont(REPORT_FONT, 12)
                y = height - 50
            pdf.drawString(45, y, line)
            y -= 18
    counts = Counter((scan.scanned_at if scan.scanned_at.tzinfo else scan.scanned_at.replace(tzinfo=timezone.utc)).astimezone(WITA).date() for scan in scans)
    pdf.drawString(45, y, 'Ringkasan scan per hari (WITA)')
    y -= 20
    for day, count in sorted(counts.items()):
        if y < 55:
            pdf.showPage()
            pdf.setFont(REPORT_FONT, 12)
            y = height - 50
        pdf.drawString(45, y, f'{_hari(day)}, {day:%d-%m-%Y}: {count} scan')
        y -= 18
    y -= 10
    for scan in scans:
        if y < 55:
            pdf.showPage()
            pdf.setFont(REPORT_FONT, 12)
            y = height - 50
        timestamp = scan.scanned_at
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        pdf.drawString(45, y, f'{_tanggal_wita(timestamp)} WITA | {scan.id}')
        y -= 18
        if y < 55:
            pdf.showPage()
            pdf.setFont(REPORT_FONT, 12)
            y = height - 50
        pdf.drawString(45, y, 'Menunggu AI')
        y -= 18
        if scan.name is not None:
            if y < 55:
                pdf.showPage()
                pdf.setFont(REPORT_FONT, 12)
                y = height - 50
            # Wrap by rendered width instead of silently discarding long names.
            location = f'Lokasi: {scan.name} | {scan.latitude:.5f}, {scan.longitude:.5f}'
            while location:
                end = 1
                while end < len(location) and pdf.stringWidth(location[:end + 1], REPORT_FONT, 12) <= width - 90:
                    end += 1
                if y < 55:
                    pdf.showPage()
                    pdf.setFont(REPORT_FONT, 12)
                    y = height - 50
                pdf.drawString(45, y, location[:end])
                location = location[end:]
                y -= 18
    # This is a coordinate plot, not a disease map or a geographic basemap.
    locations = {scan.tree_id: (scan.latitude, scan.longitude) for scan in scans
                 if getattr(scan, 'tree_id', None) is not None
                 and scan.latitude is not None and scan.longitude is not None}
    if locations:
        pdf.showPage()
        pdf.setFont(REPORT_FONT, 12)
        pdf.drawString(45, height - 50, 'Peta skematis lokasi pohon')
        pdf.drawString(45, height - 70, f'{len(set(locations.values()))} lokasi unik; bukan peta sebaran penyakit')
        pdf.drawString(45, height - 90, 'Koordinat dapat bertumpuk; tidak ada peta dasar.')
        points = [(float(lat), float(lon)) for lat, lon in locations.values()]
        min_lat, max_lat = min(p[0] for p in points), max(p[0] for p in points)
        min_lon, max_lon = min(p[1] for p in points), max(p[1] for p in points)
        left, bottom, plot_width, plot_height = 75, height - 430, width - 150, 280
        pdf.rect(left, bottom, plot_width, plot_height)
        positions, _, (min_lat, max_lat), (min_lon, max_lon) = _plot_positions(
            locations.values(), left, bottom, plot_width, plot_height
        )
        for x, y_pos in positions:
            pdf.circle(x, y_pos, 3, fill=1)
        pdf.drawString(45, bottom - 25, f'Lintang: {min_lat:.5f} hingga {max_lat:.5f}')
        pdf.drawString(45, bottom - 45, f'Bujur: {min_lon:.5f} hingga {max_lon:.5f}')
        pdf.drawString(45, bottom - 65, 'Utara di atas; timur di kanan. Skala sumbu berbeda.')
        if max_lon - min_lon > 180:
            pdf.drawString(45, bottom - 85, 'Antimeridian: jarak pada gambar dapat menyesatkan.')
    pdf.save()
    return Response(output.getvalue(), media_type='application/pdf', headers={'Content-Disposition': 'attachment; filename="laporan-sawit-care.pdf"', 'Cache-Control': 'no-store'})
