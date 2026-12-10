import type { Href } from 'expo-router';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

export function attachScanToTree(request: Request, treeId: string, scanId: string) {
  return request<void>(`/trees/${encodeURIComponent(treeId)}/scans/${encodeURIComponent(scanId)}`, { method: 'PUT' });
}

export function rescanDestination(treeId: string) {
  return { pathname: '/tree-rescan', params: { id: treeId } } satisfies Href;
}
