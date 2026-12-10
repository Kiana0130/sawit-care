# Tree timeline pagination

`GET /v1/trees/{tree_id}/timeline` returns `next_cursor` (null at the end) alongside `items`, `has_more`, `total`, `page`, and `page_size`. Start without a cursor; for each next page send the returned `cursor` with the same tree and `order`. The cursor is opaque, URL-encoded by the client, and tied to the tree and order. Invalid cursors or a cursor with `page > 1` return 422. Authorization is checked independently on every request. `total` is a fresh count, not a snapshot.

Ordering uses `(scanned_at, id)`, ascending for `oldest` and descending for `newest`. Inserts or deletions before the boundary do not shift subsequent pages; records inserted behind the boundary require a refresh to appear, and deletions may remove unseen records. This is not a snapshot, and changing an existing record's ordering key during pagination can change results.

Legacy `page` requests remain supported for deployed clients but use offsets and are not stable when the timeline changes. New clients should use cursors. Deploy the server before the updated app, which requires `next_cursor` for continuation.
