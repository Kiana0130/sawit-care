"""Provisional bounded UC-009 image quality assessment."""
from PIL import Image

from app.core.config import settings


def quality_reasons(image: Image.Image) -> list[str]:
    # Match the client analysis scale and luma/kernel, without its JPEG re-encoding.
    sample = image.convert('RGB')
    sample.thumbnail((256, 256), Image.Resampling.LANCZOS)
    width, height = sample.size
    if width < 3 or height < 3:
        return ['invalid_dimensions']
    gray = [(299 * r + 587 * g + 114 * b) / 1000 for r, g, b in sample.getdata()]
    brightness = sum(gray) / len(gray)
    total = squares = 0.0
    count = (width - 2) * (height - 2)
    for y in range(1, height - 1):
        for x in range(1, width - 1):
            i = y * width + x
            lap = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i]
            total += lap
            squares += lap * lap
    variance = max(0.0, squares / count - (total / count) ** 2)
    reasons = []
    if brightness < settings.image_quality_min_brightness:
        reasons.append('too_dark')
    if brightness > settings.image_quality_max_brightness:
        reasons.append('too_bright')
    if variance < settings.image_quality_min_laplacian_variance:
        reasons.append('blurry')
    return reasons
