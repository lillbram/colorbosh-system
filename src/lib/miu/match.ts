const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Finds exactly one item by name (or `extra`, e.g. SKU). Never guesses: when
 * nothing or several things match, the error lists the choices so Miu can ask.
 */
export function findOne<T extends { name: string }>(
  items: T[],
  query: string,
  what: string,
  extra?: (t: T) => string | null
): { item: T; error?: undefined } | { item?: undefined; error: string } {
  const n = norm(query);
  const list = (rows: T[]) => rows.slice(0, 15).map((i) => i.name.trim()).join(", ");
  if (!n) return { error: `Nama ${what} kosong. Pilihan: ${list(items)}` };
  const exact = items.filter((i) => norm(i.name) === n || (!!extra?.(i) && norm(extra(i)!) === n));
  if (exact.length === 1) return { item: exact[0] };
  if (exact.length > 1) return { error: `Ada ${exact.length} ${what} bernama "${query}". Rapikan dulu di Pengaturan.` };
  const loose = items.filter((i) => norm(i.name).includes(n));
  if (loose.length === 1) return { item: loose[0] };
  if (loose.length === 0) return { error: `${what} "${query}" tidak ditemukan. Pilihan: ${list(items)}` };
  return { error: `"${query}" cocok dengan beberapa ${what}: ${list(loose)}. Tanyakan yang mana.` };
}
