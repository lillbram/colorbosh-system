/**
 * Asks Miu real questions with both models (READ ONLY, but real figures are sent
 * to the AI gateway). Writes nothing to the database.
 *   npx tsx --env-file=.env.local scripts/compare-miu.ts
 */
import { runMiu, writeRecap } from "../src/lib/miu/agent";
import { MIU_INSIGHT_MODEL, MIU_MODEL } from "../src/lib/miu/client";
import { monthRange, todayJakarta } from "../src/lib/period";
import { getRecapFacts } from "../src/lib/recap";
import { getInsightFacts } from "../src/lib/miu/tools";
import { subMonths, format, parseISO } from "date-fns";

const lastMonth = format(subMonths(parseISO(`${todayJakarta().slice(0, 7)}-01`), 1), "yyyy-MM");

async function main() {
  console.log("Bulan uji:", lastMonth, monthRange(lastMonth));
  console.log("\n--- FAKTA dari aplikasi (untuk mencocokkan angka) ---");
  console.log(JSON.stringify(await getInsightFacts(lastMonth)));

  const question = "Kenapa laba bersih bulan lalu naik atau turun? Beri saran.";
  for (const model of [MIU_MODEL, MIU_INSIGHT_MODEL]) {
    const started = Date.now();
    try {
      // userId null: nothing is written to the audit log.
      const result = await runMiu([{ role: "user", content: question }], null, { chat: MIU_MODEL, insight: model });
      console.log(`\n=== INSIGHT dengan ${model} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      console.log("tools:", result.toolsUsed.join(", "), "| token:", JSON.stringify(result.usage));
      console.log(result.ok ? result.answer : `GAGAL: ${result.reason}`);
    } catch (err) {
      console.error(`\n=== ${model} GAGAL:`, err instanceof Error ? err.message : err);
    }
  }

  const facts = await getRecapFacts();
  for (const model of [MIU_MODEL, MIU_INSIGHT_MODEL]) {
    const started = Date.now();
    try {
      const recap = await writeRecap(facts, null, model);
      console.log(`\n=== RINGKASAN dengan ${model} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      console.log(JSON.stringify(recap, null, 1));
    } catch (err) {
      console.error(`\n=== RINGKASAN ${model} GAGAL:`, err instanceof Error ? err.message : err);
    }
  }
  process.exit(0);
}

main();
