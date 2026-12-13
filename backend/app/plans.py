"""PRO subscription plans (SRS 1.3.4 business model).

Prices are in whole rupiah. Longer terms cost less per month, which is the only
discount logic the product applies. plan_id values are fixed so seeding is
idempotent and payments can reference a stable identifier.
"""
from uuid import UUID

PRO_PLANS: tuple[dict, ...] = (
    {"plan_id": UUID("00000000-0000-4000-8000-000000000001"), "code": "pro_1m", "name": "PRO 1 Bulan", "duration_days": 30, "price": 25000},
    {"plan_id": UUID("00000000-0000-4000-8000-000000000003"), "code": "pro_3m", "name": "PRO 3 Bulan", "duration_days": 90, "price": 65000},
    {"plan_id": UUID("00000000-0000-4000-8000-000000000006"), "code": "pro_6m", "name": "PRO 6 Bulan", "duration_days": 180, "price": 120000},
    {"plan_id": UUID("00000000-0000-4000-8000-000000000012"), "code": "pro_12m", "name": "PRO 1 Tahun", "duration_days": 365, "price": 220000},
)

DEFAULT_PLAN_CODE = "pro_1m"


def plan_by_code(code: str | None) -> dict | None:
    if not code:
        return None
    for plan in PRO_PLANS:
        if plan["code"] == code:
            return plan
    return None


def plan_by_id(plan_id: UUID) -> dict | None:
    for plan in PRO_PLANS:
        if plan["plan_id"] == plan_id:
            return plan
    return None


def price_per_month(plan: dict) -> int:
    return round(plan["price"] / (plan["duration_days"] / 30))


def savings(plan: dict) -> int:
    """Rupiah saved versus paying the 1-month price for the same duration."""
    baseline = round(PRO_PLANS[0]["price"] * (plan["duration_days"] / 30))
    return max(0, baseline - plan["price"])
