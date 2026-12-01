"use client";

import { useState } from "react";
import { formatIDR } from "@/lib/format";
import type { CardState } from "@/lib/miu/history";
import { amountMatches, type Card as Proposal } from "@/lib/miu/plan";
import { CardActions, CardLines, CardShell, CardWarnings } from "./card-parts";

export type ChatCard = CardState & { id: string; card: Proposal; busy?: boolean; hint?: string };

/** What Miu wants to save, shown exactly as the server stored it. */
export function MiuCard({ item, onDecide }: { item: ChatCard; onDecide: (action: "confirm" | "cancel", typed: string) => void }) {
  const [typed, setTyped] = useState("");
  const expected = item.card.retypeAmount;
  const destructive = expected !== undefined;

  return (
    <CardShell title={item.card.title}>
      <CardLines lines={item.card.lines} />
      <CardWarnings warnings={item.card.warnings} />
      {destructive && item.status === "pending" && (
        <label className="mt-3 block">
          <span className="text-ink">
            Ketik ulang <strong>{formatIDR(expected)}</strong> untuk melanjutkan
          </span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            placeholder="Ketik nominalnya"
            className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 font-mono-num text-sm"
          />
          {item.hint && <span className="mt-1 block text-danger">{item.hint}</span>}
        </label>
      )}
      <CardActions
        result={item}
        busy={item.busy}
        disabled={destructive && !amountMatches(typed, expected)}
        confirmLabel={destructive ? "Batalkan penjualan" : "Konfirmasi"}
        cancelLabel={destructive ? "Tutup" : "Batal"}
        destructive={destructive}
        onConfirm={() => onDecide("confirm", typed)}
        onCancel={() => onDecide("cancel", typed)}
      />
    </CardShell>
  );
}
