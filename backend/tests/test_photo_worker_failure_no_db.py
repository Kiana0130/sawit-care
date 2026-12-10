import pytest

from app.services import photo_cleanup


@pytest.mark.asyncio
async def test_scheduled_worker_reports_failed_job_after_committing_retry(monkeypatch):
    class Job:
        id = 'job'
        attempts = 0

    job = Job()

    class Results:
        def all(self):
            return [job]

    class Session:
        committed = False

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        calls = 0

        async def scalars(self, query):
            self.calls += 1
            return Results() if self.calls == 2 else type('Empty', (), {'all': lambda self: []})()

        async def delete(self, item):
            pytest.fail('failed job must remain queued')

        async def commit(self):
            self.committed = True

    session = Session()
    monkeypatch.setattr(photo_cleanup, 'verify_worker_storage', lambda: None)
    monkeypatch.setattr(photo_cleanup, 'AsyncSessionLocal', lambda: session)

    def fail_unlink(job):
        raise OSError('storage unavailable')

    monkeypatch.setattr(photo_cleanup, '_unlink_job', fail_unlink)
    with pytest.raises(RuntimeError, match='cleanup jobs failed'):
        await photo_cleanup._main()
    assert session.committed
    assert job.attempts == 1
