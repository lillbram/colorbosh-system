"use client";

import { AlertTriangle, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { CardState } from "@/lib/miu/history";
import { cn } from "@/lib/utils";

export type CardResult = Pick<CardState, "status" | "message">;

export function CardShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <Card className="w-full max-w-[85%] self-start p-4 text-sm">
      <p className="font-semibold text-ink">{title}</p>
      {subtitle && <p className="break-all text-xs text-muted">{subtitle}</p>}
      {children}
    </Card>
  );
}

export function CardLines({ lines }: { lines: { label: string; value: string }[] }) {
  return (
    <dl className="mt-2 space-y-1">
      {lines.map((line, i) => (
        <div key={i} className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">{line.label}</dt>
          <dd className="break-words text-right font-medium text-ink">{line.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CardWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 rounded-lg bg-warning/5 p-3">
      {warnings.map((w, i) => (
        <p key={i} className="flex items-start gap-1.5 text-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>{w}</span>
        </p>
      ))}
    </div>
  );
}

export function CardSelect({
  label,
  value,
  onChange,
  options,
  placeholder,
  allowEmpty = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { id: string; name: string }[];
  placeholder: string;
  allowEmpty?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-muted">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm"
      >
        <option value="" disabled={!allowEmpty}>
          {placeholder}
        </option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Konfirmasi / Batal while the card is open, the outcome afterwards. */
export function CardActions({
  result,
  busy,
  disabled = false,
  confirmLabel = "Konfirmasi",
  cancelLabel = "Batal",
  destructive = false,
  onConfirm,
  onCancel,
}: {
  result: CardResult;
  busy?: boolean;
  disabled?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (result.status !== "pending") {
    return (
      <p
        className={cn(
          "mt-3 font-medium",
          result.status === "done" ? "text-success" : result.status === "failed" ? "text-danger" : "text-muted"
        )}
      >
        {result.message}
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <Button size="sm" variant={destructive ? "destructive" : "default"} disabled={busy || disabled} onClick={onConfirm}>
        <Check className="size-4" />
        {busy ? "Memproses…" : confirmLabel}
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
        <X className="size-4" />
        {cancelLabel}
      </Button>
    </div>
  );
}
