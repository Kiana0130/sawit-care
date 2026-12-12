import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import entitlement_end, get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models import User
from app.models.entities import Payment, Subscription

router = APIRouter(prefix="/payments", tags=["payments"])
PRO_AMOUNT = 25000
PRO_DURATION = timedelta(days=30)
REVOKED_STATES = {"refund", "partial_refund", "chargeback", "partial_chargeback", "cancel", "deny"}


class CreatePayment(BaseModel):
    client_id: UUID


class Notification(BaseModel):
    order_id: str
    status_code: str
    gross_amount: str
    signature_key: str


def configured():
    if settings.payment_config_issues():
        raise HTTPException(503, "PAYMENT_SERVICE_UNAVAILABLE")


async def midtrans_request(method, url, body=None):
    configured()
    try:
        async with httpx.AsyncClient(timeout=10, auth=(settings.midtrans_server_key, ""), follow_redirects=False) as client:
            response = await client.request(method, url, json=body)
            if method == "GET" and response.status_code == 404:
                return None
            response.raise_for_status()
            result = response.json()
            if not isinstance(result, dict):
                raise ValueError()
            return result
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "PAYMENT_SERVICE_UNAVAILABLE") from None


async def serialize(db: AsyncSession, p: Payment) -> dict:
    created_at = p.created_at if p.created_at.tzinfo else p.created_at.replace(tzinfo=timezone.utc)
    end = await db.scalar(select(Subscription.end_date).where(Subscription.payment_id == p.id))
    return {"order_id": p.order_id, "client_id": str(p.client_id), "status": p.transaction_status,
            "redirect_url": p.redirect_url, "granted_until": end.isoformat() if end else None,
            "amount": p.gross_amount, "created_at": created_at.isoformat()}


@router.post("")
async def create_payment(payload: CreatePayment, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    configured()
    # Serialize idempotency by user, including concurrent first requests.
    await db.execute(update(User).where(User.id == user.id).values(id=User.id, updated_at=User.updated_at))
    payment = await db.scalar(select(Payment).where(Payment.user_id == user.id, Payment.client_id == payload.client_id))
    if payment is not None and payment.transaction_status == "review_required":
        raise HTTPException(409, "PAYMENT_TERMINAL_REVIEW_REQUIRED")
    review = await db.scalar(select(Payment.id).where(
        Payment.user_id == user.id, Payment.transaction_status == "review_required"
    ).limit(1))
    if review is not None:
        raise HTTPException(409, "PAYMENT_CHECKOUT_UNRESOLVED")
    if payment is None:
        unresolved = await db.scalar(select(Payment.id).where(
            Payment.user_id == user.id,
            Payment.transaction_status.in_(["created", "checkout_uncertain", "pending", "review_required"]),
        ).limit(1))
        if unresolved is not None:
            raise HTTPException(409, "PAYMENT_CHECKOUT_UNRESOLVED")
        payment = Payment(user_id=user.id, client_id=payload.client_id, order_id=str(uuid4()),
                          transaction_status="created", gross_amount=PRO_AMOUNT)
        db.add(payment)
        await db.commit()
        # Persist the order before contacting Midtrans so timeouts cannot create
        # a new order on retry. Reacquire the user lock before checkout.
        await db.execute(update(User).where(User.id == user.id).values(id=User.id, updated_at=User.updated_at))
        payment = await db.scalar(select(Payment).where(Payment.user_id == user.id, Payment.client_id == payload.client_id).execution_options(populate_existing=True))
        if payment is None:
            raise HTTPException(404, "RESOURCE_NOT_FOUND")
    if payment.transaction_status == "review_required":
        raise HTTPException(409, "PAYMENT_TERMINAL_REVIEW_REQUIRED")
    if not payment.redirect_url:
        if payment.transaction_status != "created":
            raise HTTPException(503, "PAYMENT_CHECKOUT_UNCERTAIN")
        # Persist intent before the provider call. A crash or timeout is ambiguous;
        # never issue another Snap request for this order automatically.
        payment.transaction_status = "checkout_uncertain"
        if payment.gross_amount is None:
            payment.gross_amount = PRO_AMOUNT
        await db.commit()
        await db.execute(update(User).where(User.id == user.id).values(id=User.id, updated_at=User.updated_at))
        payment = await db.scalar(select(Payment).where(Payment.user_id == user.id, Payment.client_id == payload.client_id).execution_options(populate_existing=True))
        if payment is None:
            raise HTTPException(404, "RESOURCE_NOT_FOUND")
        if payment.transaction_status != "checkout_uncertain":
            await db.commit()
            return await serialize(db, payment)
        result = await midtrans_request("POST", "https://app.sandbox.midtrans.com/snap/v1/transactions", {
            "transaction_details": {"order_id": payment.order_id, "gross_amount": payment.gross_amount},
            "item_details": [{"id": "pro-30d", "price": payment.gross_amount, "quantity": 1, "name": "Pro 30 days"}],
        })
        url = result.get("redirect_url")
        if not isinstance(url, str) or not url.startswith("https://app.sandbox.midtrans.com/"):
            raise HTTPException(503, "PAYMENT_SERVICE_UNAVAILABLE")
        payment.redirect_url = url
        payment.transaction_status = "pending"
    await db.commit()
    return await serialize(db, payment)


async def reconcile(order_id, db, owner=None, allow_unstarted=False, review_reversals=False):
    configured()
    payment = await db.scalar(select(Payment).where(Payment.order_id == order_id))
    if payment is None or (owner is not None and payment.user_id != owner):
        raise HTTPException(404, "RESOURCE_NOT_FOUND")
    # Serialize provider reads and their resulting updates on the user row.
    await db.execute(update(User).where(User.id == payment.user_id).values(id=User.id, updated_at=User.updated_at))
    payment = await db.scalar(select(Payment).where(Payment.order_id == order_id).execution_options(populate_existing=True))
    if payment is None:
        raise HTTPException(404, "RESOURCE_NOT_FOUND")
    result = await midtrans_request("GET", f"https://api.sandbox.midtrans.com/v2/{payment.order_id}/status")
    granted = await db.scalar(select(Subscription.id).where(Subscription.payment_id == payment.id))
    if result is None:
        if allow_unstarted and payment.paid_at is None and granted is None \
                and payment.transaction_status in {"checkout_uncertain", "pending"}:
            return payment
        raise HTTPException(503, "PAYMENT_SERVICE_UNAVAILABLE")
    try:
        expected_amount = payment.gross_amount if payment.gross_amount is not None else PRO_AMOUNT
        if result.get("order_id") != order_id or Decimal(str(result.get("gross_amount"))) != Decimal(expected_amount):
            raise ValueError()
        state = result["transaction_status"]
        if not isinstance(state, str) or state not in {"pending", "settlement", "capture", "deny", "cancel", "expire", "failure", "refund", "partial_refund", "chargeback", "partial_chargeback"}:
            raise ValueError()
        if state in {"capture", "settlement"} and (
            result.get("status_code") != "200"
            or ("fraud_status" in result and result["fraud_status"] != "accept")
        ):
            raise ValueError()
    except (InvalidOperation, ValueError, KeyError):
        raise HTTPException(503, "PAYMENT_STATUS_INVALID") from None
    # No provider request can precede the committed checkout intent. Any
    # provider observation for a created order contradicts our local history;
    # preserve the blocking state rather than granting or permitting a retry.
    if payment.transaction_status == "created":
        payment.transaction_status = "review_required"
        await db.commit()
        raise HTTPException(409, "PAYMENT_TERMINAL_REVIEW_REQUIRED")
    if payment.transaction_status == "review_required":
        raise HTTPException(409, "PAYMENT_TERMINAL_REVIEW_REQUIRED")
    # A success conflicting with a terminal status may be stale, or the stored
    # terminal observation may be wrong. Never silently acknowledge either case.
    if payment.transaction_status in {"expire", "failure", "deny", "cancel", "refund", "partial_refund", "chargeback", "partial_chargeback"}:
        if state in {"capture", "settlement"}:
            payment.transaction_status = "review_required"
            await db.commit()
            raise HTTPException(409, "PAYMENT_TERMINAL_REVIEW_REQUIRED")
        await db.commit()
        return payment
    user = await db.scalar(select(User).where(User.id == payment.user_id).execution_options(populate_existing=True))
    now = datetime.now(timezone.utc)

    def aware(value):
        return value.replace(tzinfo=timezone.utc) if value and value.tzinfo is None else value

    sub = await db.scalar(select(Subscription).where(Subscription.payment_id == payment.id).execution_options(populate_existing=True))
    if review_reversals and state in REVOKED_STATES and sub is not None and sub.revoked_at is None:
        raise HTTPException(409, "PAYMENT_REVERSAL_REVIEW_REQUIRED")
    if sub is None and state in {"settlement", "capture"} and payment.transaction_status not in REVOKED_STATES:
        current_end = aware(await entitlement_end(db, user.id))
        start = max(now, current_end or now)
        sub = Subscription(user_id=user.id, plan_id=None, payment_id=payment.id,
                           start_date=start, end_date=start + PRO_DURATION, created_at=now)
        db.add(sub)
        payment.paid_at = now
    elif sub is not None and sub.revoked_at is None and state in REVOKED_STATES:
        # Only the unconsumed part is removable. Shift later prepaid intervals
        # into the resulting gap, never into already consumed time.
        start, end = aware(sub.start_date), aware(sub.end_date)
        removed = max(end - max(start, now), timedelta(0))
        sub.revoked_at = now
        gap_start, gap_end = end - removed, end
        later_rows = (await db.scalars(select(Subscription).where(
            Subscription.user_id == user.id, Subscription.revoked_at.is_(None),
        ).order_by(Subscription.start_date, Subscription.payment_id))).all()
        for later in later_rows:
            if later is sub or aware(later.start_date) < end:
                continue
            later_start, later_end = aware(later.start_date), aware(later.end_date)
            shift = max(gap_end - max(gap_start, later_start - removed), timedelta(0))
            later.start_date = later_start - shift
            later.end_date = later_end - shift
            gap_start, gap_end = later_end - shift, later_end
            removed = shift
    # Revocations are terminal: a stale provider response cannot re-grant.
    if payment.transaction_status not in REVOKED_STATES and (sub is None or state not in {"pending", "expire", "failure"}):
        payment.transaction_status = state
    await db.commit()
    return payment


@router.post("/webhook")
async def webhook(payload: Notification, db: AsyncSession = Depends(get_db)):
    configured()
    expected = hashlib.sha512((payload.order_id + payload.status_code + payload.gross_amount + settings.midtrans_signature_key).encode()).hexdigest()
    if not hmac.compare_digest(expected.encode("ascii"), payload.signature_key.encode("utf-8")):
        raise HTTPException(401, "INVALID_SIGNATURE")
    await reconcile(payload.order_id, db)
    return {"ok": True}


@router.get("")
async def history(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    payments = (await db.scalars(select(Payment).where(Payment.user_id == user.id).order_by(Payment.created_at.desc()))).all()
    return {"items": [await serialize(db, p) for p in payments]}


@router.post("/recover")
async def recover_payment(payload: CreatePayment, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    payment = await db.scalar(select(Payment).where(Payment.user_id == user.id, Payment.client_id == payload.client_id))
    if payment is None:
        raise HTTPException(404, "RESOURCE_NOT_FOUND")
    return await serialize(db, await reconcile(payment.order_id, db, user.id, allow_unstarted=True))


@router.get("/{order_id}")
async def payment_status(order_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await serialize(db, await reconcile(order_id, db, user.id, allow_unstarted=True))
