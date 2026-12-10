export type TreeDetail = { id: string; name: string; latitude: number; longitude: number };

type TreeRequest = (path: string) => Promise<TreeDetail>;

export function loadTreeDetail(request: TreeRequest, treeId: string): Promise<TreeDetail> {
  return request(`/trees/${encodeURIComponent(treeId)}`);
}
