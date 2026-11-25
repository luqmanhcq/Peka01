/** Pindahkan `fromKey` ke posisi `toKey` dalam daftar urutan grup. */
export function moveGroupKey(keys: string[], fromKey: string, toKey: string): string[] {
  const from = keys.indexOf(fromKey);
  const to = keys.indexOf(toKey);
  if (from < 0 || to < 0 || from === to) return keys;
  const next = [...keys];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Geser `key` satu langkah ke atas (delta = -1) atau ke bawah (delta = +1). */
export function shiftGroupKey(keys: string[], key: string, delta: number): string[] {
  const i = keys.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= keys.length) return keys;
  const next = [...keys];
  const [moved] = next.splice(i, 1);
  next.splice(j, 0, moved);
  return next;
}

/** Terapkan urutan sementara ke daftar grup, dengan grup baru ditaruh di akhir. */
export function applyGroupOrder<T extends { groupKey: string }>(items: T[], order: string[] | null): T[] {
  if (!order) return items;
  const map = new Map(items.map((item) => [item.groupKey, item]));
  const out: T[] = [];
  for (const key of order) {
    const item = map.get(key);
    if (item) {
      out.push(item);
      map.delete(key);
    }
  }
  for (const item of map.values()) out.push(item);
  return out;
}
