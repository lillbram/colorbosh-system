"use client";

import { AlertTriangle, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { CardState } from "@/lib/miu/history";
import type { Card as Proposal } from "@/lib/miu/plan";
import { cn } from "@/lib/utils";

export type ChatCard = CardState & { id: string; card: Proposal; busy?: boolean };

/** What Miu wants to save, shown exactly as the server stored it. */
export function MiuCard({ item, onDecide }: { item: ChatCard; onDecide: (action: "confirm" | "cancel") => void }) {
  return (
    <Card className="w-full max-w-[85%] self-start p-4 text-sm">
      <p className="font-semibold text-ink">{item.card.title}</p>
      <dl className="mt-2 space-y-1">
        {item.card.lines.map((line, i) => (
          <div key={i} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-muted">{line.label}</dt>
            <dd className="break-words text-right font-medium text-ink">{line.value}</dd>
          </div>
        ))}
      </dl>
      {item.card.warnings.length > 0 && (
        <div className="mt-3 space-y-1 rounded-lg bg-warning/5 p-3">
          {item.card.warnings.map((w, i) => (
            <p key={i} className="flex items-start gap-1.5 text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
              <span>{w}</span>
            </p>
          ))}
        </div>
      )}
      {item.status === "pending" ? (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={item.busy} onClick={() => onDecide("confirm")}>
            <Check className="size-4" />
            {item.busy ? "Memproses…" : "Konfirmasi"}
          </Button>
          <Button size="sm" variant="outline" disabled={item.busy} onClick={() => onDecide("cancel")}>
            <X className="size-4" />
            Batal
          </Button>
        </div>
      ) : (
        <p
          className={cn(
            "mt-3 font-medium",
            item.status === "done" ? "text-success" : item.status === "failed" ? "text-danger" : "text-muted"
          )}
        >
          {item.message}
        </p>
      )}
    </Card>
  );
}
