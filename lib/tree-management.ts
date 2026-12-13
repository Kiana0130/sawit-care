import type { TreeDetail } from './tree-detail';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
export type TreePage = { items: TreeDetail[]; page: number; page_size: number; total: number; has_more: boolean };

export function createTreeManager(request: Request) {
  return {
    list: (page: number) => request<TreePage>(`/trees?page=${page}&page_size=20`),
    remove: (id: string) => request<void>(`/trees/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    async update(id: string, input: { name: string; latitude: string; longitude: string }) {
      const name = input.name.trim();
      if (!name) throw new Error('Nama pohon wajib diisi.');
      if (name.length > 100) throw new Error('Nama pohon maksimal 100 karakter.');
      const latitude = Number(input.latitude), longitude = Number(input.longitude);
      if (!input.latitude.trim() || !input.longitude.trim() || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Koordinat tidak valid.');
      return request<TreeDetail>(`/trees/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name, latitude, longitude }) });
    },
  };
}
