from fastapi import APIRouter

from app.core.config import settings

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check() -> dict:
    """Liveness probe plus the deployment checks that are easy to forget.

    `warnings` is empty when the deployment looks correctly configured, so a
    single curl after deploy reveals a missing storage volume, a non-sandbox
    environment, or absent payment keys.
    """
    warnings: list[str] = []
    storage = settings.storage_warning()
    if storage:
        warnings.append(storage)
    warnings.extend(settings.payment_config_issues())
    warnings.extend(settings.email_config_issues())
    return {
        "status": "ok",
        "service": "sawit-care-api",
        "environment": settings.environment,
        "admin_console": settings.admin_enabled(),
        "warnings": warnings,
    }
