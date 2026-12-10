from io import BytesIO

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.api.scans import _read_and_validate_image


@pytest.mark.asyncio
async def test_rejects_truncated_jpeg_that_has_valid_header():
    encoded = BytesIO()
    Image.new("RGB", (32, 32), "green").save(encoded, format="JPEG")
    upload = UploadFile(file=BytesIO(encoded.getvalue()[:-2]), headers=Headers({"content-type": "image/jpeg"}))

    with pytest.raises(HTTPException) as error:
        await _read_and_validate_image(upload)
    assert error.value.status_code == 422
    assert error.value.detail == "IMAGE_NOT_VALID"
