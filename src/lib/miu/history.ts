/** Chat history rules shared by the browser and the server. Keep this file dependency-free. */
export type ChatMessage = { role: "user" | "assistant"; content: string };

export const MAX_HISTORY = 12;
export const MAX_CONTENT = 4000;

/** Newest messages only, starting with a user turn, so long chats keep working. */
export function trimHistory(messages: ChatMessage[]): ChatMessage[] {
  const recent = messages.slice(-MAX_HISTORY);
  const firstUser = recent.findIndex((m) => m.role === "user");
  if (firstUser < 0) return [];
  return recent.slice(firstUser).map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CONTENT) }));
}

export type CardState = { title: string; status: "pending" | "done" | "failed" | "cancelled"; message?: string };

const STATUS = { pending: "belum dikonfirmasi", done: "tersimpan", failed: "gagal", cancelled: "dibatalkan" };

/** Adds what happened to each card to the message, so Miu knows on the next turn. */
export function withCardNotes(content: string, cards: CardState[] = []): string {
  if (cards.length === 0) return content;
  const notes = cards.map((c) => `[Kartu "${c.title}": ${STATUS[c.status]}${c.message ? ` — ${c.message}` : ""}]`);
  return `${content.slice(0, MAX_CONTENT - 600)}\n${notes.join("\n")}`.slice(0, MAX_CONTENT);
}
