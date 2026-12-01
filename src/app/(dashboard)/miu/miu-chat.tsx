"use client";

import { Fragment, useRef, useState, useTransition } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trimHistory, withCardNotes, type ChatMessage } from "@/lib/miu/history";
import { cn } from "@/lib/utils";
import { askMiu, cancelMiu, confirmMiu } from "./actions";
import { MiuCard, type ChatCard } from "./miu-card";

const EXAMPLES = [
  "Berapa laba bersih bulan lalu?",
  "Kenapa laba bulan lalu naik atau turun?",
  "Produk apa yang paling untung bulan lalu?",
  "Pengeluaran terbesar bulan lalu apa saja?",
  "Stok apa yang mau habis?",
  "Catat uang keluar 50rb untuk beli lakban",
];

type Entry = ChatMessage & { cards?: ChatCard[] };

/** Renders **bold** only; everything else stays plain text (never raw HTML). */
function Answer({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part
      )}
    </>
  );
}

export function MiuChat({ enabled }: { enabled: boolean }) {
  const [messages, setMessages] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const bottom = useRef<HTMLDivElement>(null);

  function send(text: string) {
    const question = text.trim();
    if (!question || isPending) return;
    const next: Entry[] = [...messages, { role: "user", content: question }];
    setMessages(next);
    setInput("");
    setError(null);
    startTransition(async () => {
      try {
        const history = next.map((m) => ({ role: m.role, content: withCardNotes(m.content, m.cards) }));
        const res = await askMiu(trimHistory(history));
        if (res.ok) {
          const cards = res.cards.map(({ id, card }): ChatCard => ({ id, card, title: card.title, status: "pending" }));
          setMessages((m) => [...m, { role: "assistant", content: res.answer, cards }]);
        } else setError(res.error);
      } catch {
        setError("Koneksi terputus. Coba kirim lagi.");
      }
      setTimeout(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), 50);
    });
  }

  function updateCard(id: string, change: Partial<ChatCard>) {
    setMessages((all) =>
      all.map((m) => (m.cards ? { ...m, cards: m.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) } : m))
    );
  }

  async function decide(id: string, action: "confirm" | "cancel") {
    updateCard(id, { busy: true });
    try {
      const res = await (action === "confirm" ? confirmMiu(id) : cancelMiu(id));
      const status = !res.ok ? "failed" : action === "confirm" ? "done" : "cancelled";
      updateCard(id, { busy: false, status, message: res.message });
    } catch {
      updateCard(id, {
        busy: false,
        status: "failed",
        message: "Koneksi terputus. Cek dulu di menu terkait sebelum mencoba lagi.",
      });
    }
  }

  if (!enabled) {
    return (
      <Card className="max-w-xl p-4 text-sm text-muted">
        Miu belum aktif. Isi variabel <code className="rounded bg-black/5 px-1">HELIPOD_AI_KEY</code> di pengaturan
        server (Vercel), lalu deploy ulang.
      </Card>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      {messages.length === 0 ? (
        <Card className="space-y-2 p-4">
          <p className="text-sm text-muted">Halo, aku Miu. Contoh pertanyaan:</p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((q) => (
              <button
                key={q}
                onClick={() => send(q)}
                className="rounded-full border border-border px-3 py-1 text-left text-sm text-ink hover:bg-canvas"
              >
                {q}
              </button>
            ))}
          </div>
        </Card>
      ) : (
        <button
          onClick={() => {
            setMessages([]);
            setError(null);
          }}
          disabled={isPending}
          className="self-end text-xs text-muted underline disabled:opacity-50"
        >
          Mulai obrolan baru
        </button>
      )}

      {messages.map((m, i) => (
        <Fragment key={i}>
          <div
            className={cn(
              "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-sm",
              m.role === "user" ? "self-end bg-primary-500 text-white" : "self-start bg-white text-ink shadow-sm"
            )}
          >
            {m.role === "assistant" ? <Answer text={m.content} /> : m.content}
          </div>
          {m.cards?.map((c) => (
            <MiuCard key={c.id} item={c} onDecide={(action) => decide(c.id, action)} />
          ))}
        </Fragment>
      ))}
      {isPending && <p className="self-start text-sm text-muted">Miu sedang mengecek data…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div ref={bottom} />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="sticky bottom-20 flex gap-2 md:bottom-4"
      >
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Tanya atau minta Miu mencatat…"
          maxLength={500}
          className="bg-white"
        />
        <Button type="submit" size="icon" disabled={isPending || !input.trim()} aria-label="Kirim">
          <Send className="size-4" />
        </Button>
      </form>
    </div>
  );
}
