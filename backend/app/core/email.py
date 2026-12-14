"""Outgoing mail for account verification.

Two modes, chosen by EMAIL_MODE:
  console - the message is logged. Default for local development; no mail is sent.
  smtp    - delivered through SMTP using the configured credentials.

SMTP work runs in a worker thread so the event loop is never blocked.
"""
import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger(__name__)


def verification_link(token: str) -> str:
    """Link that confirms the address when opened in any mail client.

    It points at the API, not at the mobile app: the app may not be installed on
    the device reading the email, and a dev-machine host is never reachable.
    """
    base = settings.app_public_url.rstrip("/")
    return f"{base}{settings.api_v1_prefix}/auth/verify-email?token={token}"


def verification_message(to: str, name: str, token: str) -> EmailMessage:
    link = verification_link(token)
    hours = settings.email_verification_ttl_hours
    message = EmailMessage()
    message["Subject"] = "Konfirmasi akun Sawit Care"
    message["From"] = settings.smtp_from
    message["To"] = to
    message.set_content(
        f"Halo {name},\n\n"
        "Terima kasih sudah mendaftar di Sawit Care.\n"
        f"Buka tautan berikut untuk mengaktifkan akun Anda:\n\n{link}\n\n"
        f"Tautan berlaku {hours} jam. Abaikan email ini jika Anda tidak mendaftar.\n"
    )
    return message


def _send_smtp(message: EmailMessage) -> None:
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as client:
        if settings.smtp_starttls:
            client.starttls()
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password)
        client.send_message(message)


async def send_verification_email(to: str, name: str, token: str) -> bool:
    """Return True when the message was handed off. Never raises."""
    issues = settings.email_config_issues()
    if issues:
        logger.error("Email verification not sent (%s)", ",".join(issues))
        return False
    message = verification_message(to, name, token)
    if settings.email_mode == "console":
        logger.warning("EMAIL_MODE=console: verification link for %s -> %s", to, verification_link(token))
        return True
    try:
        await asyncio.to_thread(_send_smtp, message)
        return True
    except Exception:
        logger.exception("Verification email delivery failed")
        return False


def password_reset_link(token: str) -> str:
    """Reset landing page served by the API.

    The app may not be installed on the device reading the mail, so the link is
    an ordinary HTTPS page; it carries the token into the app afterwards.
    """
    base = settings.app_public_url.rstrip("/")
    return f"{base}{settings.api_v1_prefix}/auth/reset-password?token={token}"


def password_reset_message(to: str, name: str, token: str) -> EmailMessage:
    link = password_reset_link(token)
    hours = settings.password_reset_ttl_hours
    message = EmailMessage()
    message["Subject"] = "Atur ulang password Sawit Care"
    message["From"] = settings.smtp_from
    message["To"] = to
    message.set_content(
        f"Halo {name},\n\n"
        "Ada permintaan untuk mengatur ulang password akun Sawit Care Anda.\n"
        f"Buka tautan berikut untuk membuat password baru:\n\n{link}\n\n"
        f"Tautan berlaku {hours} jam dan hanya dapat dipakai sekali.\n"
        "Abaikan email ini jika Anda tidak meminta pengaturan ulang; password lama Anda tetap berlaku.\n"
    )
    return message


async def send_password_reset_email(to: str, name: str, token: str) -> bool:
    """Return True when the message was handed off. Never raises."""
    issues = settings.email_config_issues()
    if issues:
        logger.error("Password reset email not sent (%s)", ",".join(issues))
        return False
    message = password_reset_message(to, name, token)
    if settings.email_mode == "console":
        logger.warning("EMAIL_MODE=console: password reset link for %s -> %s", to, password_reset_link(token))
        return True
    try:
        await asyncio.to_thread(_send_smtp, message)
        return True
    except Exception:
        logger.exception("Password reset email delivery failed")
        return False
