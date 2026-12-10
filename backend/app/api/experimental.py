"""Opt-in, non-persistent research endpoint; never changes scan state."""
import os
import threading
import time
from collections import deque
from io import BytesIO
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import get_current_user
from app.core.config import settings

router = APIRouter(prefix='/experimental', tags=['experimental'])
MODEL = Path(__file__).resolve().parents[1] / 'assets/sawitcare_mobilenetv3small_v3_float16.tflite'
_rate_lock = threading.Lock()
_inference_slot = threading.BoundedSemaphore(1)
_user_requests = {}


def _take_request(user_id):
    now = time.monotonic()
    with _rate_lock:
        for key in list(_user_requests):
            if _user_requests[key][-1] <= now - 60:
                del _user_requests[key]
        requests = _user_requests.get(user_id)
        if requests is None:
            if len(_user_requests) >= 1024:
                return False
            requests = _user_requests[user_id] = deque()
        while requests and requests[0] <= now - 60:
            requests.popleft()
        if len(requests) >= 5:
            return False
        requests.append(now)
        return True


def _classify_bounded(data):
    if not _inference_slot.acquire(blocking=False):
        raise HTTPException(503, 'EXPERIMENTAL_BUSY', headers={'Cache-Control': 'no-store', 'Retry-After': '1'})
    try:
        from app.services.experimental_tflite import classify
        return classify(data, MODEL)
    finally:
        _inference_slot.release()


@router.post('/classify')
async def experimental_classify(response: Response, image: UploadFile = File(...), user=Depends(get_current_user)):
    if settings.environment.lower() not in {'development', 'sandbox'} or os.environ.get('EXPERIMENTAL_TFLITE_ENABLED') != 'true':
        raise HTTPException(404, 'RESOURCE_NOT_FOUND')
    response.headers['Cache-Control'] = 'no-store'
    if not _take_request(user.id):
        raise HTTPException(429, 'EXPERIMENTAL_RATE_LIMIT', headers={'Cache-Control': 'no-store', 'Retry-After': '60'})
    if image.content_type not in {'image/png', 'image/jpeg', 'image/webp'}:
        raise HTTPException(422, 'IMAGE_NOT_VALID')
    data = await image.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, 'FILE_TOO_LARGE')
    try:
        with Image.open(BytesIO(data)) as im:
            if im.format not in {'JPEG', 'PNG', 'WEBP'} or max(im.size) > 2048:
                raise HTTPException(422, 'IMAGE_NOT_VALID')
            im.verify()
        with Image.open(BytesIO(data)) as im:
            im.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
        raise HTTPException(422, 'IMAGE_NOT_VALID') from None
    try:
        return await run_in_threadpool(_classify_bounded, data)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(503, 'EXPERIMENTAL_MODEL_UNAVAILABLE', headers={'Cache-Control': 'no-store'}) from None
