import type OpenAI from "openai";

/**
 * The agent loop: ask the model, run the tools it picks, repeat until it
 * answers. The gateway call and the tools are passed in, so this file has no
 * database or network access and can be unit tested.
 */
export type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export type Completion = {
  message: Pick<OpenAI.Chat.Completions.ChatCompletionMessage, "content" | "tool_calls">;
  inputTokens: number;
  outputTokens: number;
};

export type TokenUsage = Record<string, { inputTokens: number; outputTokens: number }>;

export type LoopResult = ({ ok: true; answer: string } | { ok: false; reason: "empty" | "too_many_steps" }) & {
  usage: TokenUsage;
  toolsUsed: string[];
};

export async function runToolLoop(options: {
  messages: Message[];
  model: string;
  /** Once one of `insightTools` has run, the remaining steps use this model. */
  insightModel: string;
  insightTools: string[];
  complete: (model: string, messages: Message[]) => Promise<Completion>;
  runTool: (name: string, input: unknown) => Promise<unknown>;
  maxSteps?: number;
}): Promise<LoopResult> {
  const messages = [...options.messages];
  const usage: TokenUsage = {};
  const toolsUsed: string[] = [];
  let model = options.model;

  for (let step = 0; step < (options.maxSteps ?? 6); step++) {
    const { message, inputTokens, outputTokens } = await options.complete(model, messages);
    const total = (usage[model] ??= { inputTokens: 0, outputTokens: 0 });
    total.inputTokens += inputTokens;
    total.outputTokens += outputTokens;

    const calls = (message.tool_calls ?? []).flatMap((c) => (c.type === "function" ? [c] : []));
    if (calls.length === 0) {
      const answer = message.content?.trim();
      return answer ? { ok: true, answer, usage, toolsUsed } : { ok: false, reason: "empty", usage, toolsUsed };
    }

    messages.push({ role: "assistant", content: message.content ?? "", tool_calls: calls });
    for (const call of calls) {
      const name = call.function.name;
      toolsUsed.push(name);
      let result: unknown;
      try {
        result = await options.runTool(name, JSON.parse(call.function.arguments || "{}"));
      } catch (err) {
        console.error(`Miu tool ${name} failed:`, err);
        result = { error: "Tool gagal dijalankan. Periksa nama tool dan isian." };
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      if (options.insightTools.includes(name)) model = options.insightModel;
    }
  }

  return { ok: false, reason: "too_many_steps", usage, toolsUsed };
}
