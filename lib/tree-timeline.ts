import type { Href } from 'expo-router';
import type { ScanItem } from './scan-api';

export type TreeTimelinePage = { items: ScanItem[]; page: number; page_size: number; total: number; has_more: boolean; next_cursor: string | null };
type TimelineRequest = (path: string) => Promise<TreeTimelinePage>;

export function loadTreeTimeline(request: TimelineRequest, treeId: string, cursor: string | null = null, order: 'oldest' | 'newest' = 'oldest'): Promise<TreeTimelinePage> {
  return request(`/trees/${encodeURIComponent(treeId)}/timeline?page_size=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${order === 'newest' ? '&order=newest' : ''}`);
}

export function treeTimelineDestination(treeId: string) {
  return { pathname: '/tree-timeline', params: { id: treeId } } satisfies Href;
}
