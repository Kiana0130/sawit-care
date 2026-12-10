import type { TreeDetail } from './tree-detail';

type Page = { items: TreeDetail[]; has_more: boolean };

/** Fetch all pages before exposing the map, so it never silently omits trees. */
export async function loadMapTrees(list: (page: number) => Promise<Page>): Promise<TreeDetail[]> {
  const trees = new Map<string, TreeDetail>();
  let page = 1;
  while (true) {
    const result = await list(page);
    for (const tree of result.items) trees.set(tree.id, tree);
    if (!result.has_more) return [...trees.values()];
    if (!result.items.length) throw new Error('Halaman pohon tidak lengkap.');
    page++;
  }
}
