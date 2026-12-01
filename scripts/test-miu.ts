/**
 * Checks the AI gateway with dummy data (no database, no real figures):
 *   npx tsx --env-file=.env.local scripts/test-miu.ts
 */
import type OpenAI from "openai";
import { describeMiuError, getMiuClient, MIU_INSIGHT_MODEL, MIU_MAX_TOKENS, MIU_MODEL } from "../src/lib/miu/client";

/** Rupiah per 1M tokens (in, out), excluding PPN, from the Helipod guide. */
const PRICE: Record<string, [number, number]> = {
  "qwen3.8-flash": [3071, 9621],
  "qwen3.7-plus": [8188, 32752],
};

const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "get_pnl",
      description: "Laba rugi satu bulan.",
      parameters: {
        type: "object",
        properties: { month: { type: "string", description: "Format YYYY-MM" } },
        required: ["month"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_sale",
      description: "Usulkan pencatatan penjualan. Tidak menyimpan apa pun; pengguna harus konfirmasi.",
      parameters: {
        type: "object",
        properties: {
          product: { type: "string" },
          channel: { type: "string" },
          qty: { type: "integer" },
          unitPrice: { type: "integer", description: "Harga satuan dalam rupiah" },
        },
        required: ["product", "channel", "qty", "unitPrice"],
        additionalProperties: false,
      },
    },
  },
];

const SYSTEM =
  "Kamu Miu, asisten toko Colorbosh. Jawab singkat dalam Bahasa Indonesia. Gunakan tool untuk data, jangan mengarang angka. Hari ini: 2026-12-01.";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

let totalCost = 0;
let failures = 0;

async function ask(model: string, messages: Message[]) {
  const started = Date.now();
  const { data, request_id } = await getMiuClient()
    .chat.completions.create({ model, messages, tools: TOOLS, max_tokens: MIU_MAX_TOKENS })
    .withResponse();
  const usage = data.usage;
  const [pin, pout] = PRICE[model] ?? [0, 0];
  const cost = ((usage?.prompt_tokens ?? 0) * pin + (usage?.completion_tokens ?? 0) * pout) / 1_000_000;
  totalCost += cost;
  console.log(
    `    ${((Date.now() - started) / 1000).toFixed(1)}s · in ${usage?.prompt_tokens} / out ${usage?.completion_tokens} token · ~Rp ${cost.toFixed(1)} · ${request_id}`
  );
  return data.choices[0].message;
}

function check(label: string, ok: boolean, detail: string) {
  if (!ok) failures++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}: ${detail.replace(/\s+/g, " ").slice(0, 200)}`);
}

function calls(message: OpenAI.Chat.Completions.ChatCompletionMessage) {
  return (message.tool_calls ?? []).flatMap((c) => (c.type === "function" ? [c] : []));
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
}

async function testModel(model: string) {
  console.log(`\n=== ${model}`);
  const system: Message = { role: "system", content: SYSTEM };

  const hello = await ask(model, [system, { role: "user", content: "Halo, kamu siapa?" }]);
  check("jawab tanpa tool", !!hello.content && calls(hello).length === 0, hello.content ?? "(kosong)");

  const question: Message = { role: "user", content: "Laba bersih bulan Oktober 2026 berapa?" };
  const first = await ask(model, [system, question]);
  const pnl = calls(first)[0];
  check(
    "pilih tool baca",
    pnl?.function.name === "get_pnl" && parseArgs(pnl.function.arguments).month === "2026-10",
    pnl ? `${pnl.function.name} ${pnl.function.arguments}` : (first.content ?? "(tanpa tool)")
  );

  if (pnl) {
    const answer = await ask(model, [
      system,
      question,
      { role: "assistant", content: first.content ?? "", tool_calls: calls(first) },
      ...calls(first).map((c): Message => ({
        role: "tool",
        tool_call_id: c.id,
        content: JSON.stringify({ month: "2026-10", labaBersih: 1234567 }),
      })),
    ]);
    check("pakai hasil tool", /1[.,]234[.,]567/.test(answer.content ?? ""), answer.content ?? "(kosong)");
  }

  const sale = await ask(model, [
    system,
    { role: "user", content: "Catat penjualan 2 pcs Cardigan Contoh di Shopee, harga 85rb per pcs" },
  ]);
  const proposal = calls(sale)[0];
  const args = parseArgs(proposal?.function.arguments);
  check(
    "usulkan penjualan",
    proposal?.function.name === "propose_sale" && args.qty === 2 && args.unitPrice === 85000,
    proposal ? `${proposal.function.name} ${proposal.function.arguments}` : (sale.content ?? "(tanpa tool)")
  );
}

async function main() {
  for (const model of [MIU_MODEL, MIU_INSIGHT_MODEL]) {
    try {
      await testModel(model);
    } catch (err) {
      failures++;
      console.error(`  FAIL  ${describeMiuError(err)}`);
      console.error(`        ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\nPerkiraan biaya total: ~Rp ${totalCost.toFixed(1)} · gagal: ${failures}`);
  process.exitCode = failures ? 1 : 0;
}

main();
