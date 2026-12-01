"use client";

import type { CardState } from "@/lib/miu/history";
import type { Card as Proposal } from "@/lib/miu/plan";
import { CardActions, CardLines, CardShell, CardWarnings } from "./card-parts";

export type ChatCard = CardState & { id: string; card: Proposal; busy?: boolean };

/** What Miu wants to save, shown exactly as the server stored it. */
export function MiuCard({ item, onDecide }: { item: ChatCard; onDecide: (action: "confirm" | "cancel") => void }) {
  return (
    <CardShell title={item.card.title}>
      <CardLines lines={item.card.lines} />
      <CardWarnings warnings={item.card.warnings} />
      <CardActions result={item} busy={item.busy} onConfirm={() => onDecide("confirm")} onCancel={() => onDecide("cancel")} />
    </CardShell>
  );
}
