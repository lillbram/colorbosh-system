import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, compareGroups, dataWarnings, redactNumbers } from "./miu/compare";
import { MAX_CONTENT, MAX_HISTORY, trimHistory, type ChatMessage } from "./miu/history";
import { runToolLoop, type Completion } from "./miu/loop";

const toolCall = (name: string, args: string): Completion => ({
  message: { content: "", tool_calls: [{ id: `c-${name}`, type: "function", function: { name, arguments: args } }] },
  inputTokens: 10,
  outputTokens: 1,
});
const answer = (content: string): Completion => ({ message: { content }, inputTokens: 20, outputTokens: 2 });

function script(replies: Completion[]) {
  const models: string[] = [];
  const toolResults: string[] = [];
  const complete = async (model: string, messages: { role: string; content?: unknown }[]) => {
    models.push(model);
    const last = messages[messages.length - 1];
    if (last.role === "tool") toolResults.push(String(last.content));
    return replies[Math.min(models.length - 1, replies.length - 1)];
  };
  return { models, toolResults, complete };
}

const base = { messages: [{ role: "user" as const, content: "hai" }], model: "chat", insightModel: "insight", insightTools: ["get_insight"] };

test("miu loop runs the picked tool and switches to the insight model", async () => {
  const s = script([toolCall("get_insight", '{"month":"2026-11"}'), answer("selesai")]);
  const seen: unknown[] = [];
  const result = await runToolLoop({
    ...base,
    complete: s.complete,
    runTool: async (name, input) => {
      seen.push([name, input]);
      return { laba: 5 };
    },
  });
  assert.ok(result.ok && result.answer === "selesai");
  assert.deepEqual(seen, [["get_insight", { month: "2026-11" }]]);
  assert.deepEqual(s.models, ["chat", "insight"]);
  assert.deepEqual(s.toolResults, ['{"laba":5}']);
  assert.deepEqual(result.usage, { chat: { inputTokens: 10, outputTokens: 1 }, insight: { inputTokens: 20, outputTokens: 2 } });
});

test("miu loop reports tool failures to the model without leaking details", async (t) => {
  t.mock.method(console, "error", () => {});
  const s = script([toolCall("get_pnl", "not json"), answer("maaf")]);
  const result = await runToolLoop({ ...base, complete: s.complete, runTool: async () => ({}) });
  assert.ok(result.ok);
  assert.match(s.toolResults[0], /Tool gagal/);
});

test("miu loop stops after the step limit and flags empty answers", async () => {
  const endless = script([toolCall("get_today", "{}")]);
  const stuck = await runToolLoop({ ...base, complete: endless.complete, runTool: async () => ({}), maxSteps: 3 });
  assert.ok(!stuck.ok && stuck.reason === "too_many_steps");
  assert.equal(endless.models.length, 3);

  const blank = await runToolLoop({ ...base, complete: script([answer("  ")]).complete, runTool: async () => ({}) });
  assert.ok(!blank.ok && blank.reason === "empty");
});

test("compare computes difference and percentage, without dividing by zero", () => {
  assert.deepEqual(compare(150, 100), { sekarang: 150, sebelumnya: 100, selisih: 50, persen: 50 });
  assert.equal(compare(10, 0).persen, null);
  assert.equal(compare(-50, -100).persen, 50);
});

test("compareGroups merges names from both periods, biggest change first", () => {
  const rows = compareGroups(
    [{ name: "A", value: 10 }, { name: "A", value: 5 }, { name: "B", value: 100 }],
    [{ name: "C", value: 40 }, { name: "A", value: 10 }]
  );
  assert.deepEqual(rows.map((r) => [r.nama, r.selisih]), [["B", 100], ["C", -40], ["A", 5]]);
});

test("redactNumbers hides account numbers but keeps dates and short numbers", () => {
  assert.equal(redactNumbers("TRF KE 1234567890123 a.n. X"), "TRF KE [nomor] a.n. X");
  assert.equal(redactNumbers("ref 0812-3456-7890"), "ref [nomor]");
  assert.equal(redactNumbers("Bayar 2 roll, tgl 12/11"), "Bayar 2 roll, tgl 12/11");
});

test("trimHistory keeps recent messages starting with a user turn", () => {
  const long: ChatMessage[] = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
  const trimmed = trimHistory(long);
  assert.ok(trimmed.length <= MAX_HISTORY);
  assert.equal(trimmed[0].role, "user");
  assert.equal(trimmed.at(-1)?.content, "m14");
  assert.equal(trimHistory([{ role: "user", content: "x".repeat(MAX_CONTENT + 5) }])[0].content.length, MAX_CONTENT);
});

test("dataWarnings flags stale cash, missing costs and missing fees only when real", () => {
  const complete = { periodEnd: "2026-11-30", lastCashDate: "2026-11-29", sales: 100, operatingCost: 10, platformFee: 5 };
  assert.deepEqual(dataWarnings(complete), []);
  assert.deepEqual(dataWarnings({ ...complete, sales: 0, operatingCost: 0, platformFee: 0 }), []);
  const gaps = dataWarnings({ ...complete, lastCashDate: "2026-08-19", operatingCost: 0, platformFee: 0 });
  assert.equal(gaps.length, 3);
  assert.match(gaps[0], /2026-08-19/);
});
