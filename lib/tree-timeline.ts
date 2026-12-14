import type { Href } from 'expo-router';
import type { ScanItem } from './scan-api';

export type TreeTimelinePage = { items: ScanItem[]; page: number; page_size: number; total: number; has_more: boolean; next_cursor: string | null };
type TimelineRequest = (path: string) => Promise<TreeTimelinePage>;

export function loadTreeTimeline(request: TimelineRequest, treeId: string, cursor: string | null = null, order: 'oldest' | 'newest' = 'oldest'): Promise<TreeTimelinePage> {
  return request(`/trees/${encodeURIComponent(treeId)}/timeline?page_size=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${order === 'newest' ? '&order=newest' : ''}`);
}

export function treeTimelineDestination(treeId: string, fromScanId?: string) {
  return { pathname: '/tree-timeline', params: fromScanId ? { id: treeId, from: fromScanId } : { id: treeId } } satisfies Href;
}

/**
 * Detail and timeline link to each other, so the route pair can cycle.
 *
 * `router.navigate` only unwinds to an existing screen when the URL matches
 * exactly. A detail screen opened from the scan flow carries extra params
 * (`treeId`, `linkFailed`), so navigating to `{ id }` alone produced a different
 * URL and pushed a second copy — every hop added a screen and Back walked the
 * whole chain again. Carrying the origin lets the destination go back instead.
 */
export function scanDetailFromTimeline(scanId: string) {
  return { pathname: '/scan-detail', params: { id: scanId, from: 'timeline' } } satisfies Href;
}
