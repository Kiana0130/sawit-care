import asyncio
import tempfile

from fastapi import FastAPI, Request, HTTPException
from starlette.concurrency import run_in_threadpool
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.security import validate_runtime_settings

validate_runtime_settings()

from app.api.auth import router as auth_router
from app.api.health import router as health_router
from app.api.admin import router as admin_router
from app.api.payments import router as payments_router
from app.api.scans import dashboard_router, router as scans_router
from app.api.users import router as users_router
from app.api.trees import router as trees_router
from app.api.reports import router as reports_router

app = FastAPI(title=settings.app_name, version="0.1.0")


class ScanBodyLimitMiddleware:
    # Permit the existing 10 MiB file limit plus bounded multipart overhead.
    limit = 10 * 1024 * 1024 + 1024 * 1024
    max_concurrent = 8
    read_timeout = 30

    def __init__(self, app):
        self.app = app
        self.active = 0

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['method'] != 'POST' or scope['path'] not in (f'{settings.api_v1_prefix}/scans', f'{settings.api_v1_prefix}/scans/'):
            await self.app(scope, receive, send)
            return
        if self.active >= self.max_concurrent:
            await JSONResponse(status_code=503, content={'detail': 'UPLOAD_BUSY'}, headers={'Retry-After': '1'})(scope, receive, send)
            return
        self.active += 1
        try:
            await self._spool(scope, receive, send)
        finally:
            self.active -= 1

    async def _spool(self, scope, receive, send):
        # Do not trust Content-Length. Spool to disk and enforce the cap before
        # FastAPI or the multipart parser gets access to any request bytes.
        with tempfile.TemporaryFile() as body:
            size = 0
            deadline = asyncio.get_running_loop().time() + self.read_timeout
            while True:
                remaining_time = deadline - asyncio.get_running_loop().time()
                if remaining_time <= 0:
                    await JSONResponse(status_code=408, content={'detail': 'UPLOAD_TIMEOUT'})(scope, receive, send)
                    return
                try:
                    message = await asyncio.wait_for(receive(), remaining_time)
                except TimeoutError:
                    await JSONResponse(status_code=408, content={'detail': 'UPLOAD_TIMEOUT'})(scope, receive, send)
                    return
                if isinstance(message, dict) and message.get('type') == 'http.disconnect':
                    return
                if (not isinstance(message, dict) or message.get('type') != 'http.request'
                        or not isinstance(message.get('body', b''), bytes)
                        or not isinstance(message.get('more_body', False), bool)):
                    await JSONResponse(status_code=400, content={'detail': 'INVALID_UPLOAD_STREAM'})(scope, receive, send)
                    return
                chunk = message.get('body', b'')
                size += len(chunk)
                if size > self.limit:
                    await JSONResponse(status_code=413, content={'detail': 'FILE_TOO_LARGE'})(scope, receive, send)
                    return
                if chunk:
                    await run_in_threadpool(body.write, chunk)
                if not message.get('more_body', False):
                    break
            await run_in_threadpool(body.seek, 0)
            remaining = size
            replay_complete = False

            async def replay():
                nonlocal remaining, replay_complete
                if replay_complete:
                    return await receive()
                chunk = await run_in_threadpool(body.read, min(65536, remaining)) if remaining else b''
                if remaining and not chunk:
                    raise OSError('Incomplete upload spool')
                remaining -= len(chunk)
                replay_complete = remaining == 0
                return {'type': 'http.request', 'body': chunk, 'more_body': not replay_complete}

            await self.app(scope, replay, send)


app.add_middleware(ScanBodyLimitMiddleware)


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException):
    if isinstance(exc.detail, dict) and exc.detail.get("code") == "IMAGE_NOT_VALID":
        return JSONResponse(status_code=exc.status_code, headers=exc.headers, content={"error": {
            "code": "IMAGE_NOT_VALID", "message": "Foto belum layak dianalisis.",
            "details": {"reasons": exc.detail["reasons"]},
        }})
    return await http_exception_handler(request, exc)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    email_error = any("email" in error.get("loc", ()) for error in errors)
    password_error = any("password" in error.get("loc", ()) for error in errors)
    if email_error:
        detail = "INVALID_EMAIL"
    elif password_error:
        detail = "INVALID_PASSWORD"
    else:
        detail = "INVALID_INPUT"
    return JSONResponse(status_code=422, content={"detail": detail})

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    # Expo web served through a tunnel uses https://<slug>.<user>.expo.app,
    # which cannot be listed ahead of time. Native apps ignore CORS entirely.
    allow_origin_regex=r"https://[a-z0-9-]+(\.[a-z0-9-]+)*\.expo\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router, prefix=settings.api_v1_prefix)
app.include_router(admin_router, prefix=settings.api_v1_prefix)
app.include_router(payments_router, prefix=settings.api_v1_prefix)
app.include_router(auth_router, prefix=settings.api_v1_prefix)
app.include_router(users_router, prefix=settings.api_v1_prefix)
app.include_router(scans_router, prefix=settings.api_v1_prefix)
app.include_router(dashboard_router, prefix=settings.api_v1_prefix)
app.include_router(trees_router, prefix=settings.api_v1_prefix)
app.include_router(reports_router, prefix=settings.api_v1_prefix)


@app.get("/")
async def root() -> dict[str, str]:
    return {"service": settings.app_name, "docs": "/docs"}
