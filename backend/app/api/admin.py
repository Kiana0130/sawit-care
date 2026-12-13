"""Operator console: see who registered and grant PRO by hand.

Why this exists: PRO normally comes from a verified Midtrans payment, and
``subscriptions.payment_id`` is NOT NULL and UNIQUE, so "UPDATE users SET plan"
is not possible. Granting PRO manually therefore records a synthetic payment row
(marked ``manual_grant``) plus a subscription, which keeps the audit trail honest
and keeps ``entitlement_end`` as the single source of truth.

Access is a shared token from ``ADMIN_TOKEN``, sent as ``X-Admin-Token``. When
that setting is empty the whole router returns 404, so a deployment that forgets
to configure it simply has no console.
"""
import hmac
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import HTMLResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.dependencies import entitlement_end
from app.core.config import settings
from app.core.database import get_db
from app.core.email import verification_link
from app.models import Payment, Scan, Subscription, User

router = APIRouter(prefix="/admin", tags=["admin"])

MAX_GRANT_DAYS = 3650


async def require_admin(x_admin_token: str | None = Header(default=None)) -> None:
    if not settings.admin_enabled():
        # Indistinguishable from "route does not exist", so probing reveals nothing.
        raise HTTPException(status_code=404, detail="NOT_FOUND")
    supplied = (x_admin_token or "").encode()
    expected = settings.admin_token.encode()
    if not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="ADMIN_TOKEN_INVALID")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


async def _serialize_user(db: AsyncSession, user: User) -> dict:
    end = _aware(await entitlement_end(db, user.id))
    scan_count = await db.scalar(select(func.count(Scan.id)).where(Scan.user_id == user.id)) or 0
    return {
        "id": str(user.id),
        "name": user.name,
        "email": user.email,
        "email_verified": user.email_verified_at is not None,
        "registered_at": user.created_at.isoformat() if user.created_at else None,
        "plan": "pro" if end and end > _now() else "free",
        "pro_until": end.isoformat() if end else None,
        "scan_count": scan_count,
    }


@router.get("/users")
async def list_users(
    q: str = Query("", max_length=100),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    query = select(User)
    if q.strip():
        needle = f"%{q.strip().lower()}%"
        query = query.where(func.lower(User.email).like(needle) | func.lower(User.name).like(needle))
    total = await db.scalar(select(func.count()).select_from(query.subquery())) or 0
    users = (await db.scalars(
        query.order_by(User.created_at.desc(), User.id).offset((page - 1) * page_size).limit(page_size)
    )).all()
    return {
        "items": [await _serialize_user(db, user) for user in users],
        "page": page, "page_size": page_size, "total": total,
        "has_more": page * page_size < total,
    }


@router.post("/users/{user_id}/grant")
async def grant_pro(
    user_id: uuid.UUID,
    days: int = Query(..., ge=1, le=MAX_GRANT_DAYS),
    reason: str = Query("manual", max_length=200),
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    now = _now()
    # Extend from the current end so repeated grants stack instead of overlapping.
    current_end = _aware(await entitlement_end(db, user_id))
    start = max(now, current_end or now)
    end = start + timedelta(days=days)
    payment = Payment(
        user_id=user_id,
        client_id=uuid.uuid4(),
        order_id=f"manual-{uuid.uuid4()}",
        gross_amount=0,
        transaction_status="manual_grant",
        paid_at=now,
    )
    db.add(payment)
    await db.flush()
    db.add(Subscription(
        user_id=user_id, plan_id=None, payment_id=payment.id,
        start_date=start, end_date=end, created_at=now,
    ))
    await db.commit()
    return {
        "user": await _serialize_user(db, user),
        "granted_days": days, "start": start.isoformat(), "end": end.isoformat(), "reason": reason,
    }


@router.post("/users/{user_id}/verify-email")
async def verify_user_email(
    user_id: uuid.UUID,
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Confirm an address without the emailed link.

    Needed when mail delivery fails (provider quota, bad SMTP credentials) and
    the account is otherwise stranded: login is refused until the address is
    confirmed, and no link was ever delivered.
    """
    user = await db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    if user.email_verified_at is None:
        user.email_verified_at = _now()
        await db.commit()
    return {"user": await _serialize_user(db, user), "verified": True}


@router.post("/users/{user_id}/verification-link")
async def create_verification_link(
    user_id: uuid.UUID,
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Issue a fresh confirmation token and return the link itself.

    Needed when the mail provider refuses delivery (quota, rejected sender):
    the account exists but can never be confirmed, because login is blocked
    until the address is verified. The operator can then send the link by
    WhatsApp or any other channel the user actually reads.
    """
    # Imported here to avoid a circular import between admin and auth routers.
    from app.api.auth import issue_verification

    user = await db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    if user.email_verified_at is not None:
        return {"already_verified": True, "email": user.email, "link": None, "email_sent": False}

    sent, raw_token = await issue_verification(db, user)
    await db.commit()
    return {
        "already_verified": False,
        "email": user.email,
        "link": verification_link(raw_token),
        # False means the mail server refused it, so the link must be shared manually.
        "email_sent": sent,
    }


@router.post("/users/{user_id}/revoke")
async def revoke_pro(
    user_id: uuid.UUID,
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.id == user_id))
    if user is None:
        raise HTTPException(status_code=404, detail="RESOURCE_NOT_FOUND")
    now = _now()
    active = (await db.scalars(
        select(Subscription).where(
            Subscription.user_id == user_id,
            Subscription.revoked_at.is_(None),
            Subscription.end_date > now,
        ).with_for_update()
    )).all()
    for subscription in active:
        subscription.revoked_at = now
    await db.commit()
    return {"revoked": len(active), "user": await _serialize_user(db, user)}


@router.get("/scans")
async def recent_scans(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    status_filter: str = Query("all", alias="status", pattern="^(all|healthy|sick|pending)$"),
    _: None = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Newest scans across all accounts: the review list for model quality."""
    query = select(Scan).options(selectinload(Scan.condition_class))
    if status_filter != "all":
        query = query.where(Scan.status == status_filter)
    total = await db.scalar(select(func.count()).select_from(query.subquery())) or 0
    scans = (await db.scalars(
        query.order_by(Scan.scanned_at.desc(), Scan.id).offset((page - 1) * page_size).limit(page_size)
    )).all()
    users = {}
    if scans:
        ids = {scan.user_id for scan in scans}
        for user in (await db.scalars(select(User).where(User.id.in_(ids)))).all():
            users[user.id] = user
    return {
        "items": [
            {
                "id": str(scan.id),
                "email": users[scan.user_id].email if scan.user_id in users else None,
                "status": scan.status,
                "result_status": scan.result_status,
                "condition": scan.condition_class.name if scan.condition_class else None,
                # The raw top class is kept even when below threshold, which is
                # exactly what makes threshold calibration possible.
                "top_condition_code": scan.top_condition_code,
                "confidence": float(scan.confidence) if scan.confidence is not None else None,
                "scanned_at": scan.scanned_at.isoformat(),
                "has_photo": bool(scan.image_path),
            }
            for scan in scans
        ],
        "page": page, "page_size": page_size, "total": total,
        "has_more": page * page_size < total,
    }


_PAGE = """<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sawit Care - Operator</title>
<style>
:root{--fg:#173D27;--muted:#5A7061;--line:#DDE7DC;--bg:#F5F8F4}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg)}
header{background:#173D27;color:#fff;padding:16px 20px}
header h1{margin:0;font-size:17px}
main{padding:20px;max-width:1100px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:4px}
input,select,button{font:inherit;padding:9px 11px;border:1px solid #BCCDBC;border-radius:8px;background:#fff}
button{background:#176637;color:#fff;border:0;font-weight:600;cursor:pointer}
button.ghost{background:#fff;color:#176637;border:1px solid #176637}
button.danger{background:#B3261E}
table{width:100%;border-collapse:collapse;font-size:13px;table-layout:auto}
th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:middle}
th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;white-space:nowrap}
td{overflow-wrap:anywhere}
td:last-child{white-space:nowrap}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap}
.pro{background:#E3F2E4;color:#1B5E20}.free{background:#EEEEEE;color:#555}
.warn{background:#FFF4E0;color:#8A5A00;padding:10px 12px;border-radius:8px;margin-bottom:12px;font-size:13px}
.muted{color:var(--muted);font-size:12px}
.row{display:flex;gap:12px;align-items:end;flex-wrap:wrap}
.field{flex:1;min-width:220px}
.field input{width:100%}
</style></head>
<body>
<header><h1>Sawit Care &middot; Operator Console</h1></header>
<main>
  <div class="card">
    <div class="row">
      <div class="field"><label>Admin token</label>
        <input id="token" type="password" placeholder="ADMIN_TOKEN"></div>
      <button onclick="saveToken()">Simpan</button>
    </div>
    <p class="muted" id="who">Belum terhubung.</p>
  </div>

  <div class="card">
    <div class="row" style="margin-bottom:12px">
      <div class="field"><label>Cari email atau nama</label>
        <input id="q" placeholder="mis. budi" onkeydown="if(event.key==='Enter')loadUsers()"></div>
      <button onclick="loadUsers()">Cari</button>
    </div>
    <table><thead><tr><th>Email</th><th>Nama</th><th>Paket</th><th>PRO sampai</th><th>Scan</th><th>Aksi</th></tr></thead>
      <tbody id="users"><tr><td colspan="6" class="muted">Masukkan token lalu tekan Cari.</td></tr></tbody></table>
  </div>

  <div class="card">
    <div class="row" style="margin-bottom:12px">
      <div><label>Status</label><select id="st" onchange="loadScans()">
        <option value="all">semua</option><option value="sick">sakit</option>
        <option value="healthy">sehat</option><option value="pending">belum ditentukan</option></select></div>
      <button onclick="loadScans()">Muat scan terbaru</button>
    </div>
    <p class="muted">Kolom "Top (mentah)" adalah prediksi tertinggi walau di bawah ambang 75% &mdash; dipakai untuk mengukur kualitas model.</p>
    <table><thead><tr><th>Waktu</th><th>Email</th><th>Status</th><th>Kelas</th><th>Top (mentah)</th><th>Keyakinan</th></tr></thead>
      <tbody id="scans"><tr><td colspan="6" class="muted">Belum dimuat.</td></tr></tbody></table>
  </div>
</main>
<script>
const $ = id => document.getElementById(id);
const tok = () => sessionStorage.getItem('adminToken') || '';
function saveToken(){ sessionStorage.setItem('adminToken', $('token').value.trim()); loadUsers(); }
$('token').value = tok();
async function api(path, opts={}){
  const r = await fetch(path, {...opts, headers:{'X-Admin-Token':tok(), ...(opts.headers||{})}});
  if(r.status === 401){ throw new Error('Token salah.'); }
  if(r.status === 404){ throw new Error('Console admin tidak aktif (ADMIN_TOKEN kosong).'); }
  if(!r.ok){ throw new Error('Gagal: HTTP ' + r.status); }
  return r.json();
}
const esc = s => String(s == null ? '-' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function when(iso){ return iso ? new Date(iso).toLocaleString('id-ID',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Makassar'}) + ' WITA' : '-'; }
async function loadUsers(){
  const tbody = $('users');
  try{
    const d = await api('/v1/admin/users?q=' + encodeURIComponent($('q').value) + '&page_size=50');
    $('who').textContent = 'Terhubung. ' + d.total + ' akun terdaftar.';
    tbody.innerHTML = d.items.length ? d.items.map(u => `<tr>
      <td>${esc(u.email)}${u.email_verified ? '' : ' <span class="muted">(belum verifikasi)</span>'}</td>
      <td>${esc(u.name)}</td>
      <td><span class="pill ${u.plan}">${u.plan.toUpperCase()}</span></td>
      <td>${when(u.pro_until)}</td>
      <td>${u.scan_count}</td>
      <td>
        <button class="ghost" onclick="grant('${u.id}')">Beri PRO</button>
        ${u.plan === 'pro' ? `<button class="danger" onclick="revoke('${u.id}')">Cabut</button>` : ''}
        ${u.email_verified ? '' : `<button class="ghost" onclick="verifyEmail('${u.id}')">Verifikasi email</button>
        <button class="ghost" onclick="linkVerification('${u.id}')">Buat tautan</button>`}
      </td></tr>`).join('') : '<tr><td colspan="6" class="muted">Tidak ada akun.</td></tr>';
  }catch(e){ tbody.innerHTML = `<tr><td colspan="6" class="warn">${esc(e.message)}</td></tr>`; }
}
async function grant(id){
  const raw = prompt('Berapa hari PRO? (30 = 1 bulan, 90 = 3 bulan)', '30');
  if(!raw) return;
  const days = parseInt(raw, 10);
  if(!Number.isFinite(days) || days < 1){ alert('Jumlah hari tidak valid.'); return; }
  try{ await api(`/v1/admin/users/${id}/grant?days=${days}&reason=manual`, {method:'POST'}); loadUsers(); }
  catch(e){ alert(e.message); }
}
async function revoke(id){
  if(!confirm('Cabut PRO akun ini sekarang?')) return;
  try{ await api(`/v1/admin/users/${id}/revoke`, {method:'POST'}); loadUsers(); }
  catch(e){ alert(e.message); }
}
async function verifyEmail(id){
  if(!confirm('Tandai email akun ini sebagai sudah terverifikasi? Pakai hanya kalau pengiriman email gagal dan pemilik akun sudah Anda kenali.')) return;
  try{ await api(`/v1/admin/users/${id}/verify-email`, {method:'POST'}); loadUsers(); }
  catch(e){ alert(e.message); }
}
async function linkVerification(id){
  try{
    const r = await api(`/v1/admin/users/${id}/verification-link`, {method:'POST'});
    if(r.already_verified){ alert('Email akun ini sudah terverifikasi.'); return; }
    const note = r.email_sent
      ? 'Email berhasil dikirim ke ' + r.email + '. Kalau tidak masuk, kirim tautan ini manual:'
      : 'Server email menolak pengiriman. Kirim tautan ini ke ' + r.email + ' lewat WhatsApp atau kanal lain:';
    prompt(note, r.link);
    loadUsers();
  }catch(e){ alert(e.message); }
}
async function loadScans(){
  const tbody = $('scans');
  try{
    const d = await api('/v1/admin/scans?status=' + $('st').value + '&page_size=50');
    tbody.innerHTML = d.items.length ? d.items.map(s => `<tr>
      <td>${when(s.scanned_at)}</td><td>${esc(s.email)}</td><td>${esc(s.status)}</td>
      <td>${esc(s.condition)}</td><td>${esc(s.top_condition_code)}</td>
      <td>${s.confidence == null ? '-' : s.confidence.toFixed(2) + '%'}</td></tr>`).join('')
      : '<tr><td colspan="6" class="muted">Tidak ada scan.</td></tr>';
  }catch(e){ tbody.innerHTML = `<tr><td colspan="6" class="warn">${esc(e.message)}</td></tr>`; }
}
if(tok()) loadUsers();
</script>
</body></html>"""


@router.get("", response_class=HTMLResponse, include_in_schema=False)
async def console() -> HTMLResponse:
    """The console page itself is static; data calls require the token."""
    return HTMLResponse(_PAGE)
