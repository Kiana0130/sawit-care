from datetime import datetime, timedelta, timezone
import html
import logging
import secrets
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import HTMLResponse
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import attach_entitlement, ensure_unique_email, get_current_user, password_matches, refresh_expiry, user_response
from app.core.config import settings
from app.core.database import get_db
from app.core.email import send_password_reset_email, send_verification_email
from app.core.email_conflict import is_email_conflict
from app.core.google_auth import GoogleTokenError, verify_google_id_token
from app.core.rate_limit import limit_account_requests
from app.core.security import (
    create_access_token,
    create_refresh_token,
    hash_password,
    hash_refresh_token,
    password_needs_rehash,
)
from app.models import RefreshToken, User
from app.models.entities import EmailVerificationToken, PasswordResetToken, UserDevice
from app.schemas.auth import (
    AuthResponse,
    ForgotPasswordRequest,
    GoogleLoginRequest,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    RegisterResponse,
    ResendVerificationRequest,
    ResetPasswordRequest,
    SimpleMessage,
    TokenResponse,
    UserResponse,
    VerifyEmailRequest,
)

router = APIRouter(prefix="/auth", tags=["auth"])

logger = logging.getLogger(__name__)


async def _bind_device(db: AsyncSession, user: User, device_id: str) -> bool:
    """Mark this device active and every other device inactive (FR-32).

    Returns True when another device was active, meaning the caller must revoke
    that device's sessions.
    """
    now = datetime.now(timezone.utc)
    others_active = await db.scalar(
        select(UserDevice.id).where(
            UserDevice.user_id == user.id,
            UserDevice.device_identifier != device_id,
            UserDevice.is_active.is_(True),
        ).limit(1)
    )
    await db.execute(update(UserDevice).where(
        UserDevice.user_id == user.id, UserDevice.device_identifier != device_id,
    ).values(is_active=False))
    existing = await db.scalar(select(UserDevice).where(
        UserDevice.user_id == user.id, UserDevice.device_identifier == device_id,
    ))
    if existing is None:
        db.add(UserDevice(user_id=user.id, device_identifier=device_id, is_active=True,
                          registered_at=now, last_active_at=now))
    else:
        existing.is_active = True
        existing.last_active_at = now
    return others_active is not None


async def _revoke_sessions(db: AsyncSession, user: User) -> None:
    """Invalidate every existing token for the account (used when the device changes)."""
    user.session_version += 1
    await db.execute(update(RefreshToken).where(
        RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None),
    ).values(revoked_at=datetime.now(timezone.utc)))


def make_tokens(user: User, raw_refresh: str) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(str(user.id), session_version=user.session_version),
        refresh_token=raw_refresh,
        expires_in=settings.access_token_expire_minutes * 60,
    )


def auth_response(user: User, raw_refresh: str) -> AuthResponse:
    return AuthResponse(user=user_response(user), tokens=make_tokens(user, raw_refresh))


async def persist_refresh_token(db: AsyncSession, user: User) -> str:
    raw_refresh, refresh_hash = create_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=refresh_hash, expires_at=refresh_expiry()))
    return raw_refresh


async def issue_verification(db: AsyncSession, user: User) -> tuple[bool, str]:
    """Create a fresh confirmation token, invalidating older unused ones."""
    now = datetime.now(timezone.utc)
    await db.execute(
        update(EmailVerificationToken)
        .where(EmailVerificationToken.user_id == user.id, EmailVerificationToken.used_at.is_(None))
        .values(used_at=now)
    )
    raw_token, token_hash = create_refresh_token()
    db.add(EmailVerificationToken(
        user_id=user.id,
        token_hash=token_hash,
        expires_at=now + timedelta(hours=settings.email_verification_ttl_hours),
        created_at=now,
    ))
    sent = await send_verification_email(user.email, user.name, raw_token)
    return sent, raw_token


@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(limit_account_requests)])
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)) -> RegisterResponse:
    existing_user = await db.scalar(select(User).where(User.email == payload.email))
    ensure_unique_email(existing_user)

    user = User(name=payload.name, email=payload.email, password_hash=hash_password(payload.password))
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        if is_email_conflict(exc):
            raise HTTPException(status_code=409, detail="EMAIL_ALREADY_EXISTS") from exc
        raise
    sent, _ = await issue_verification(db, user)
    await db.commit()
    # No session is issued: the confirmation link must be opened before login.
    return RegisterResponse(email=user.email, email_verified=False, verification_sent=sent)


@router.post("/verify-email", response_model=SimpleMessage, dependencies=[Depends(limit_account_requests)])
async def verify_email(payload: VerifyEmailRequest, db: AsyncSession = Depends(get_db)) -> SimpleMessage:
    await _consume_verification(db, payload.token)
    return SimpleMessage(message="EMAIL_VERIFIED")


async def _consume_verification(db: AsyncSession, token: str) -> None:
    """Mark the address as confirmed, raising 400 when the token is unusable."""
    token_hash = hash_refresh_token(token)
    record = await db.scalar(
        select(EmailVerificationToken).where(EmailVerificationToken.token_hash == token_hash).with_for_update()
    )
    now = datetime.now(timezone.utc)
    if record is None:
        raise HTTPException(status_code=400, detail="VERIFICATION_TOKEN_INVALID")
    expires_at = record.expires_at if record.expires_at.tzinfo else record.expires_at.replace(tzinfo=timezone.utc)
    if record.used_at is not None or expires_at <= now:
        raise HTTPException(status_code=400, detail="VERIFICATION_TOKEN_EXPIRED")
    user = await db.scalar(select(User).where(User.id == record.user_id).with_for_update())
    if user is None:
        raise HTTPException(status_code=400, detail="VERIFICATION_TOKEN_INVALID")
    record.used_at = now
    user.email_verified_at = now
    await db.commit()


_VERIFICATION_PAGE = """<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sawit Care</title>
<style>body{{font-family:system-ui,sans-serif;background:#F5F8F4;color:#173D27;margin:0;padding:40px 24px;text-align:center}}
h1{{font-size:22px;margin:0 0 12px}}p{{color:#425748;line-height:1.6}}</style></head>
<body><h1>{title}</h1><p>{message}</p></body></html>"""

# Plain substitution, not str.format: the page carries CSS and JavaScript braces,
# and doubling every one of them just to interpolate a single token is how escaping
# bugs get in. The token is HTML-escaped by the caller.
_RESET_PAGE = """<!doctype html>
<html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Atur ulang password Sawit Care</title>
<style>
body{font-family:system-ui,sans-serif;background:#F5F8F4;color:#173D27;margin:0;padding:40px 24px;text-align:center}
h1{font-size:22px;margin:0 0 12px}
p{color:#425748;line-height:1.6}
a.btn{display:inline-block;margin-top:20px;background:#206B38;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:10px}
button.copy{margin-top:12px;background:#fff;color:#206B38;border:1px solid #206B38;border-radius:10px;font-weight:700;padding:12px 20px;font-size:14px}
input.token{display:block;width:100%;box-sizing:border-box;margin-top:16px;padding:12px;border:1px solid #cdd9cd;border-radius:8px;font-size:12px;color:#425748;text-align:center}
.hint{font-size:12px;color:#6E8071}
</style></head>
<body>
<h1>Atur ulang password</h1>
<p>Buka aplikasi Sawit Care untuk membuat password baru. Tautan ini hanya dapat dipakai sekali.</p>
<a class="btn" id="deeplink" href="sawitcare://reset-password?token=__TOKEN_URL__">Buka aplikasi Sawit Care</a>
<p class="hint"><a href="intent://reset-password?token=__TOKEN_URL__#Intent;scheme=sawitcare;package=com.kiana1.sawitcare;end">Tombol tidak berfungsi? Coba tautan Android ini</a></p>
<button class="copy" type="button" id="copy">Salin Kode</button>
<p class="hint">Kalau tombol di atas hanya membuka beranda aplikasi, salin kodenya lalu tempel di layar Atur Ulang Password.</p>
<input class="token" id="token" readonly value="__TOKEN__" aria-label="Kode atur ulang password">
<p class="hint" id="status" role="status"></p>
<script>
  // The full token lives in the input's value, which is also what the deep link
  // above is built from; reading it back avoids re-embedding the token inside a
  // JavaScript string, where quoting would have to be escaped.
  document.getElementById('copy').addEventListener('click', function () {
    var field = document.getElementById('token');
    var status = document.getElementById('status');
    field.focus();
    field.select();
    field.setSelectionRange(0, field.value.length);
    var done = function () { status.textContent = 'Kode tersalin utuh. Tempel di aplikasi.'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(field.value).then(done, function () { document.execCommand('copy'); done(); });
    } else {
      document.execCommand('copy');
      done();
    }
  });
</script>
</body></html>"""


def _reset_page(token: str) -> str:
    """Render the reset landing page with the token escaped for HTML and for a URL.

    The token comes straight from the query string, so it is never trusted: an
    unescaped value would let a crafted link inject markup into a page served
    under the API's own domain.
    """
    safe_html = html.escape(token, quote=True)
    return _RESET_PAGE.replace("__TOKEN_URL__", quote(token, safe="")).replace("__TOKEN__", safe_html)


@router.get("/verify-email", response_class=HTMLResponse)
async def verify_email_link(token: str = Query(min_length=16, max_length=512), db: AsyncSession = Depends(get_db)) -> HTMLResponse:
    """Landing page for the link inside the confirmation email.

    The link must work in a mail client on any device, so it is served by the API
    itself instead of pointing at the mobile app or at a dev-machine host.
    """
    try:
        await _consume_verification(db, token)
    except HTTPException:
        page = _VERIFICATION_PAGE.format(
            title="Konfirmasi gagal",
            message="Tautan konfirmasi tidak valid atau sudah kedaluwarsa. Buka aplikasi lalu minta tautan baru dari halaman login.",
        )
        return HTMLResponse(page, status_code=400)
    page = _VERIFICATION_PAGE.format(
        title="Email berhasil dikonfirmasi",
        message="Akun Anda sudah aktif. Silakan kembali ke aplikasi Sawit Care dan masuk.",
    )
    return HTMLResponse(page)


@router.get("/reset-password", response_class=HTMLResponse)
async def reset_password_link(token: str = Query(min_length=16, max_length=512)) -> HTMLResponse:
    """Landing page for the link inside the reset email.

    It only hands the token to the app; the password itself is typed on a screen
    the user can see, never in a mail-client browser window.
    """
    page = _reset_page(token)
    return HTMLResponse(page)


@router.post("/resend-verification", response_model=SimpleMessage, dependencies=[Depends(limit_account_requests)])
async def resend_verification(payload: ResendVerificationRequest, db: AsyncSession = Depends(get_db)) -> SimpleMessage:
    user = await db.scalar(select(User).where(User.email == payload.email).with_for_update())
    # Always report success so the endpoint cannot be used to enumerate accounts.
    if user is not None and user.email_verified_at is None:
        await issue_verification(db, user)
        await db.commit()
    return SimpleMessage(message="VERIFICATION_SENT_IF_PENDING")


@router.post("/forgot-password", response_model=SimpleMessage, dependencies=[Depends(limit_account_requests)])
async def forgot_password(payload: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)) -> SimpleMessage:
    """Mail a single-use reset link.

    Always answers the same way: a different response for a known address would
    turn this into an account-enumeration oracle.
    """
    user = await db.scalar(select(User).where(User.email == payload.email).with_for_update())
    # Check the mail backend before looking at the address: this answer does not
    # depend on who is asking, so it cannot be used to discover accounts, and it
    # stops the app from claiming "we sent a link" when nothing could be sent.
    if settings.email_config_issues():
        raise HTTPException(status_code=503, detail="EMAIL_UNAVAILABLE")
    if user is not None and user.email_verified_at is not None:
        now = datetime.now(timezone.utc)
        # Only the newest link may work, so an older mail in the inbox goes dead.
        await db.execute(
            update(PasswordResetToken)
            .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
            .values(used_at=now)
        )
        raw_token, token_hash = create_refresh_token()
        db.add(PasswordResetToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=now + timedelta(hours=settings.password_reset_ttl_hours),
            created_at=now,
        ))
        await send_password_reset_email(user.email, user.name, raw_token)
        await db.commit()
    return SimpleMessage(message="RESET_SENT_IF_REGISTERED")


@router.post("/reset-password", response_model=SimpleMessage, dependencies=[Depends(limit_account_requests)])
async def reset_password(payload: ResetPasswordRequest, db: AsyncSession = Depends(get_db)) -> SimpleMessage:
    token_hash = hash_refresh_token(payload.token)
    record = await db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash).with_for_update()
    )
    now = datetime.now(timezone.utc)
    if record is None:
        raise HTTPException(status_code=400, detail="RESET_TOKEN_INVALID")
    expires_at = record.expires_at if record.expires_at.tzinfo else record.expires_at.replace(tzinfo=timezone.utc)
    if record.used_at is not None:
        raise HTTPException(status_code=400, detail="RESET_TOKEN_INVALID")
    if expires_at <= now:
        raise HTTPException(status_code=400, detail="RESET_TOKEN_EXPIRED")
    user = await db.scalar(select(User).where(User.id == record.user_id).with_for_update())
    if user is None:
        raise HTTPException(status_code=400, detail="RESET_TOKEN_INVALID")
    user.password_hash = hash_password(payload.password)
    record.used_at = now
    # A reset is a recovery from possible compromise: every other session ends.
    await _revoke_sessions(db, user)
    await db.commit()
    return SimpleMessage(message="PASSWORD_RESET")


@router.post("/login", response_model=AuthResponse, dependencies=[Depends(limit_account_requests)])
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    user = await db.scalar(select(User).where(User.email == payload.email).with_for_update())
    if user is None or not password_matches(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="INVALID_CREDENTIALS")
    # An unconfirmed address cannot sign in; the link must be opened first.
    if user.email_verified_at is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="EMAIL_NOT_VERIFIED")
    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)
    await attach_entitlement(db, user)
    # One active device per account (FR-32): signing in elsewhere revokes the
    # previous device's tokens and invalidates its access tokens.
    if payload.device_id and await _bind_device(db, user, payload.device_id):
        await _revoke_sessions(db, user)

    raw_refresh = await persist_refresh_token(db, user)
    await db.commit()
    return auth_response(user, raw_refresh)


@router.post("/google", response_model=AuthResponse, dependencies=[Depends(limit_account_requests)])
async def google_login(payload: GoogleLoginRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    """Sign in with a Google ID token, linking or creating the local account.

    The token is verified server-side; nothing the client says about identity is
    trusted. Three cases are handled:
      * known Google account  -> sign in
      * existing email, no Google link -> link them (Google has verified the address)
      * neither               -> create an account, already verified
    """
    try:
        claims = verify_google_id_token(payload.id_token)
    except GoogleTokenError as exc:
        # Logged for diagnosis, never returned: the reason helps an attacker.
        logger.warning("Google sign-in rejected: %s", exc)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="GOOGLE_TOKEN_INVALID") from exc

    sub = str(claims["sub"])[:64]
    email = str(claims["email"]).strip().lower()[:150]
    name = str(claims.get("name") or email.split("@")[0]).strip()[:100] or "Pengguna"
    now = datetime.now(timezone.utc)

    user = await db.scalar(select(User).where(User.google_sub == sub).with_for_update())
    if user is None:
        user = await db.scalar(select(User).where(User.email == email).with_for_update())
        if user is None:
            # password_hash is NOT NULL: store an unguessable random hash so this
            # account simply cannot use the password login path.
            user = User(
                name=name,
                email=email,
                password_hash=hash_password(secrets.token_urlsafe(48)),
                google_sub=sub,
                email_verified_at=now,
            )
            db.add(user)
            try:
                await db.flush()
            except IntegrityError as exc:
                await db.rollback()
                if is_email_conflict(exc):
                    raise HTTPException(status_code=409, detail="EMAIL_ALREADY_EXISTS") from exc
                raise
        else:
            user.google_sub = sub
            if user.email_verified_at is None:
                # Google already proved ownership of this address.
                user.email_verified_at = now
    elif user.email_verified_at is None:
        user.email_verified_at = now

    await attach_entitlement(db, user)
    if payload.device_id and await _bind_device(db, user, payload.device_id):
        await _revoke_sessions(db, user)
    raw_refresh = await persist_refresh_token(db, user)
    await db.commit()
    return auth_response(user, raw_refresh)


@router.post("/refresh", response_model=TokenResponse, dependencies=[Depends(limit_account_requests)])
async def refresh(payload: RefreshRequest, db: AsyncSession = Depends(get_db)) -> TokenResponse:
    token_hash = hash_refresh_token(payload.refresh_token)
    # All session issuance and password changes lock the user first.
    user = await db.scalar(
        select(User).join(RefreshToken, User.id == RefreshToken.user_id)
        .where(RefreshToken.token_hash == token_hash).with_for_update(of=User)
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    token = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update())
    now = datetime.now(timezone.utc)
    if token is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    expires_at = token.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if token.revoked_at is not None or expires_at <= now:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")

    token.revoked_at = now
    raw_refresh = await persist_refresh_token(db, user)
    await db.commit()
    return make_tokens(user, raw_refresh)


@router.get("/me", response_model=UserResponse)
async def me(user: User = Depends(get_current_user)) -> UserResponse:
    return user_response(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> None:
    # Serialize with login, refresh, and password changes before revoking.
    previous_version = user.session_version
    user = await db.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))
    if user is None or user.session_version != previous_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="UNAUTHENTICATED")
    user.session_version += 1
    result = await db.execute(select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)))
    for token in result.scalars():
        token.revoked_at = datetime.now(timezone.utc)
    await db.commit()
