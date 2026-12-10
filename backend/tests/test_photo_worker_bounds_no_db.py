import pytest

from app.services.photo_cleanup import process_cleanup_jobs


@pytest.mark.asyncio
@pytest.mark.parametrize('limit', [0, -1, 101, True, 1.5])
async def test_cleanup_rejects_invalid_batch_size_before_query(limit):
    class Session:
        async def scalars(self, query):
            pytest.fail('invalid batch size must not query or delete')

    with pytest.raises(ValueError, match='limit'):
        await process_cleanup_jobs(Session(), limit=limit)
