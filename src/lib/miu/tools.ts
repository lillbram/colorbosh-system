import type OpenAI from "openai";
import { z } from "zod";
import { ASK_TOOLS, runAskTool } from "@/lib/ask-tools";
import { isOpex } from "@/lib/finance-calc";
import { getPnL } from "@/lib/finance";
import { compare, compareGroups, dataWarnings, redactNumbers } from "@/lib/miu/compare";
import { isValidMonth, monthRange, monthToDate, previousPeriod, todayJakarta } from "@/lib/period";
import { getCashFlowReport, getPerProductReport, getSaldoKas, getTodaySummary } from "@/lib/reports";

/** Tools that switch the conversation to the stronger "insight" model. */
export const INSIGHT_TOOLS = ["get_insight"];

const dateRange = {
  type: "object",
  properties: {
    start: { type: "string", description: "Tanggal awal YYYY-MM-DD" },
    end: { type: "string", description: "Tanggal akhir YYYY-MM-DD" },
  },
  required: ["start", "end"],
  additionalProperties: false,
};

function tool(name: string, description: string, parameters: Record<string, unknown>): OpenAI.Chat.Completions.ChatCompletionTool {
  return { type: "function", function: { name, description, parameters } };
}

/** Read-only. Phase 2 adds write proposals that need the owner's confirmation. */
export const MIU_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  ...ASK_TOOLS.map((t) => tool(t.name, t.description ?? "", t.input_schema as Record<string, unknown>)),
  tool("get_today", "Penjualan hari ini dan saldo kas saat ini beserta tanggal terakhir kas dicatat.", {
    type: "object",
    properties: {},
    additionalProperties: false,
  }),
  tool("get_product_sales", "Penjualan per produk pada rentang tanggal: pcs, bruto, bersih, HPP per pcs, dan profit.", dateRange),
  tool(
    "get_cash_flow",
    "Arus kas pada rentang tanggal: total uang masuk dan keluar, jumlah per kategori, dan 10 pengeluaran terbesar.",
    dateRange
  ),
  tool(
    "get_insight",
    "Perbandingan satu bulan dengan periode sebelumnya (laba rugi, channel, produk, biaya per kategori). Pakai untuk pertanyaan kenapa naik/turun, evaluasi, insight, atau saran.",
    {
      type: "object",
      properties: { month: { type: "string", description: "YYYY-MM" } },
      required: ["month"],
      additionalProperties: false,
    }
  ),
];

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const rangeInput = z.object({ start: ymd, end: ymd }).refine((r) => r.start <= r.end, "Rentang tanggal terbalik");

async function cashFlow(start: string, end: string) {
  const rows = await getCashFlowReport(start, end);
  const total = (arah: "in" | "out") => rows.filter((r) => r.arah === arah).reduce((s, r) => s + r.nominal, 0);
  const perKategori = new Map<string, { kategori: string; arah: string; jumlah: number; transaksi: number }>();
  for (const r of rows) {
    const arah = r.arah === "in" ? "masuk" : "keluar";
    const key = `${arah}|${r.kategori}`;
    const entry = perKategori.get(key) ?? { kategori: r.kategori, arah, jumlah: 0, transaksi: 0 };
    entry.jumlah += r.nominal;
    entry.transaksi += 1;
    perKategori.set(key, entry);
  }
  return {
    start,
    end,
    uangMasuk: total("in"),
    uangKeluar: total("out"),
    perKategori: Array.from(perKategori.values()).sort((a, b) => b.jumlah - a.jumlah),
    pengeluaranTerbesar: rows
      .filter((r) => r.arah === "out")
      .sort((a, b) => b.nominal - a.nominal)
      .slice(0, 10)
      .map((r) => ({ tanggal: r.tanggal, nominal: r.nominal, kategori: r.kategori, keterangan: redactNumbers(r.keterangan) })),
  };
}

export async function getInsightFacts(month: string) {
  const current = monthToDate(month);
  const previous = previousPeriod(current.start, current.end);
  const [pnl, prevPnl, products, prevProducts, cash, prevCash, saldo] = await Promise.all([
    getPnL(current.start, current.end),
    getPnL(previous.start, previous.end),
    getPerProductReport(current.start, current.end),
    getPerProductReport(previous.start, previous.end),
    getCashFlowReport(current.start, current.end),
    getCashFlowReport(previous.start, previous.end),
    getSaldoKas(),
  ]);
  const opex = (rows: typeof cash) =>
    rows.filter((r) => r.arah === "out" && isOpex(r.kategori)).map((r) => ({ name: r.kategori, value: r.nominal }));
  const keys = [
    "totalPenjualan",
    "totalDiskon",
    "totalFeePlatform",
    "totalBersih",
    "hpp",
    "labaKotor",
    "rugiRetur",
    "totalOperasional",
    "labaBersih",
  ] as const;

  return {
    peringatanData: dataWarnings({
      periodEnd: current.end,
      lastCashDate: saldo.lastTxnDate,
      sales: pnl.totalPenjualan,
      operatingCost: pnl.totalOperasional,
      platformFee: pnl.totalFeePlatform,
    }),
    periode: { sekarang: current, sebelumnya: previous },
    labaRugi: Object.fromEntries(keys.map((k) => [k, compare(pnl[k], prevPnl[k])])),
    penjualanBrutoPerChannel: compareGroups(
      pnl.penjualanPerChannel.map((c) => ({ name: c.name, value: c.gross })),
      prevPnl.penjualanPerChannel.map((c) => ({ name: c.name, value: c.gross }))
    ),
    penjualanBrutoPerProduk: compareGroups(
      products.map((p) => ({ name: p.name, value: p.gross })),
      prevProducts.map((p) => ({ name: p.name, value: p.gross }))
    ),
    biayaOperasionalPerKategori: compareGroups(opex(cash), opex(prevCash)),
    produkTanpaHpp: products.filter((p) => !p.hpp).map((p) => p.name),
    produkRugi: products.filter((p) => p.hpp > 0 && p.profit < 0).map((p) => ({ nama: p.name, profit: Math.round(p.profit) })),
  };
}

export async function runMiuTool(name: string, input: unknown): Promise<unknown> {
  switch (name) {
    case "get_today": {
      const [hariIni, kas] = await Promise.all([getTodaySummary(), getSaldoKas()]);
      return {
        tanggal: todayJakarta(),
        penjualanHariIni: { transaksi: hariIni.transactionCount, bruto: hariIni.total, jumlahChannel: hariIni.channelCount },
        saldoKas: kas.saldo,
        kasTerakhirDicatat: kas.lastTxnDate,
      };
    }
    case "get_product_sales": {
      const { start, end } = rangeInput.parse(input);
      const rows = await getPerProductReport(start, end);
      return { start, end, jumlahProduk: rows.length, produk: rows.slice(0, 30) };
    }
    case "get_cash_flow": {
      const { start, end } = rangeInput.parse(input);
      return cashFlow(start, end);
    }
    case "get_pnl": {
      const result = (await runAskTool(name, input)) as Awaited<ReturnType<typeof getPnL>> & { month: string };
      const range = monthRange(result.month);
      const { lastTxnDate } = await getSaldoKas();
      return {
        ...result,
        peringatanData: dataWarnings({
          periodEnd: range.end > todayJakarta() ? todayJakarta() : range.end,
          lastCashDate: lastTxnDate,
          sales: result.totalPenjualan,
          operatingCost: result.totalOperasional,
          platformFee: result.totalFeePlatform,
        }),
      };
    }
    case "get_insight": {
      const { month } = z.object({ month: z.string().refine(isValidMonth) }).parse(input);
      return getInsightFacts(month);
    }
    default:
      return runAskTool(name, input);
  }
}
