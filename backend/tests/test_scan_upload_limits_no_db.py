import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app


@pytest.mark.asyncio
@pytest.mark.parametrize('length', [None, 'bogus', '1'])
async def test_streamed_multipart_is_capped_before_parsing(length):
    boundary = 'test-boundary'
    reads = 0
    async def body():
        nonlocal reads
        yield f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="x"\r\nContent-Type: image/jpeg\r\n\r\n'.encode()
        for _ in range(160):
            reads += 1
            yield b'x' * (128 * 1024)
        yield f'\r\n--{boundary}--\r\n'.encode()
    headers = {'content-type': f'multipart/form-data; boundary={boundary}'}
    if length is not None:
        headers['content-length'] = length
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        response = await client.post('/v1/scans', headers=headers, content=body())
    assert response.status_code == 413
    assert reads < 160


@pytest.mark.asyncio
async def test_replay_delivers_disconnect_after_request_body():
    from app.main import ScanBodyLimitMiddleware

    messages = iter([
        {'type': 'http.request', 'body': b'abc', 'more_body': False},
        {'type': 'http.disconnect'},
    ])
    received = []

    async def receive():
        return next(messages)

    async def downstream(scope, receive, send):
        received.append(await receive())
        received.append(await receive())

    async def send(message):
        pass

    await ScanBodyLimitMiddleware(downstream)(
        {'type': 'http', 'method': 'POST', 'path': '/v1/scans'}, receive, send,
    )
    assert received == [
        {'type': 'http.request', 'body': b'abc', 'more_body': False},
        {'type': 'http.disconnect'},
    ]


@pytest.mark.asyncio
async def test_concurrent_spooling_rejects_excess_without_reading(monkeypatch):
    import asyncio
    from app.main import ScanBodyLimitMiddleware

    monkeypatch.setattr(ScanBodyLimitMiddleware, 'max_concurrent', 1, raising=False)
    entered = asyncio.Event()
    release = asyncio.Event()
    responses = []
    reads = 0
    async def slow_receive():
        entered.set()
        await release.wait()
        return {'type': 'http.disconnect'}
    async def other_receive():
        nonlocal reads
        reads += 1
        return {'type': 'http.request', 'body': b'', 'more_body': False}
    async def downstream(scope, receive, send):
        pass
    async def send(message):
        responses.append(message)
    middleware = ScanBodyLimitMiddleware(downstream)
    scope = {'type': 'http', 'method': 'POST', 'path': '/v1/scans'}
    first = asyncio.create_task(middleware(scope, slow_receive, send))
    await asyncio.wait_for(entered.wait(), 1)
    try:
        await asyncio.wait_for(middleware(scope, other_receive, send), 1)
        assert reads == 0
        assert responses[0]['status'] == 503
    finally:
        release.set()
        await first


@pytest.mark.asyncio
async def test_slow_trickle_times_out_and_releases_slot(monkeypatch):
    import asyncio
    from app.main import ScanBodyLimitMiddleware
    monkeypatch.setattr(ScanBodyLimitMiddleware, 'read_timeout', 0.05, raising=False)
    monkeypatch.setattr(ScanBodyLimitMiddleware, 'max_concurrent', 1)
    responses = []
    calls = 0
    async def slow_receive():
        nonlocal calls
        calls += 1
        await asyncio.sleep(0.02)
        return {'type': 'http.request', 'body': b'x', 'more_body': True}
    async def send(message):
        responses.append(message)
    async def downstream(scope, receive, send):
        pytest.fail('incomplete body reached application')
    middleware = ScanBodyLimitMiddleware(downstream)
    scope = {'type': 'http', 'method': 'POST', 'path': '/v1/scans'}
    await asyncio.wait_for(middleware(scope, slow_receive, send), 0.3)
    assert responses[0]['status'] == 408
    assert calls >= 2
    assert middleware.active == 0


@pytest.mark.asyncio
@pytest.mark.parametrize('message', [
    {'type': 'unexpected', 'body': b'valid'},
    {'type': 'http.request', 'body': 'not-bytes'},
    {'type': 'http.request', 'body': b'', 'more_body': 'no'},
])
async def test_invalid_asgi_messages_fail_closed(message):
    from app.main import ScanBodyLimitMiddleware
    responses = []
    async def receive():
        return message
    async def send(event):
        responses.append(event)
    async def downstream(scope, receive, send):
        pytest.fail('invalid message reached downstream')
    middleware = ScanBodyLimitMiddleware(downstream)
    await middleware({'type': 'http', 'method': 'POST', 'path': '/v1/scans'}, receive, send)
    assert responses[0]['status'] == 400
    assert middleware.active == 0


@pytest.mark.asyncio
async def test_spool_short_read_does_not_replay_truncated_body(monkeypatch):
    import io
    from app.main import ScanBodyLimitMiddleware
    class TruncatedFile(io.BytesIO):
        def read(self, n=-1):
            return b''
    monkeypatch.setattr('app.main.tempfile.TemporaryFile', TruncatedFile)
    async def receive():
        return {'type': 'http.request', 'body': b'abc'}
    async def send(event):
        pass
    async def downstream(scope, receive, send):
        await receive()
    middleware = ScanBodyLimitMiddleware(downstream)
    with pytest.raises(OSError):
        await middleware({'type': 'http', 'method': 'POST', 'path': '/v1/scans'}, receive, send)
    assert middleware.active == 0
