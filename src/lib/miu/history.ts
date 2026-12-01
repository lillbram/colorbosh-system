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
