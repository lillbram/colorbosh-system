/** Period comparisons. Differences and percentages are computed here so the model never does arithmetic. */
export type Comparison = { sekarang: number; sebelumnya: number; selisih: number; persen: number | null };

export function compare(current: number, previous: number): Comparison {
  const sekarang = Math.round(current);
  const sebelumnya = Math.round(previous);
  const selisih = sekarang - sebelumnya;
  return {
    sekarang,
    sebelumnya,
    selisih,
    persen: sebelumnya === 0 ? null : Math.round((selisih / Math.abs(sebelumnya)) * 1000) / 10,
  };
}

type Group = { name: string; value: number };

/** Per-name comparison (channel, product, category), biggest changes first. */
export function compareGroups(current: Group[], previous: Group[], limit = 8): (Comparison & { nama: string })[] {
  const sum = (rows: Group[]) =>
    rows.reduce((map, r) => map.set(r.name, (map.get(r.name) ?? 0) + r.value), new Map<string, number>());
  const now = sum(current);
  const before = sum(previous);
  return Array.from(new Set([...now.keys(), ...before.keys()]))
    .map((nama) => ({ nama, ...compare(now.get(nama) ?? 0, before.get(nama) ?? 0) }))
    .sort((a, b) => Math.abs(b.selisih) - Math.abs(a.selisih))
    .slice(0, limit);
}

/** Gaps that make profit figures misleading. Empty when nothing stands out. */
export function dataWarnings(input: {
  periodEnd: string;
  lastCashDate: string | null;
  sales: number;
  operatingCost: number;
  platformFee: number;
}): string[] {
  const warnings: string[] = [];
  const weekBeforeEnd = new Date(Date.parse(input.periodEnd) - 7 * 86_400_000).toISOString().slice(0, 10);
  if (!input.lastCashDate || input.lastCashDate < weekBeforeEnd) {
    warnings.push(
      `Arus Kas terakhir dicatat ${input.lastCashDate ?? "(belum pernah)"}, jadi biaya operasional periode ini kemungkinan belum lengkap dan laba bersih bisa terlihat lebih besar dari kenyataan.`
    );
  }
  if (input.sales > 0 && input.operatingCost === 0) {
    warnings.push("Tidak ada biaya operasional yang tercatat pada periode ini.");
  }
  if (input.sales > 0 && input.platformFee === 0) {
    warnings.push("Fee platform tercatat Rp0; fee asli belum masuk (impor laporan penyelesaian TikTok).");
  }
  return warnings;
}

/** Hides account and reference numbers before text leaves the server. */
export function redactNumbers(text: string): string {
  return text.replace(/\d(?:[ .-]?\d){7,}/g, "[nomor]");
}
