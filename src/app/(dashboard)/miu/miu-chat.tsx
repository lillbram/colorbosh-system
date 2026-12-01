"use client";

import { Fragment, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Paperclip, Send } from "lucide-react";
import { scanReceipt } from "@/app/(dashboard)/cash-flow/receipt/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { redactNumbers } from "@/lib/miu/compare";
import { trimHistory, withCardNotes, type CardState, type ChatMessage } from "@/lib/miu/history";
import { previewUpload, UPLOAD_LABEL, type Lookups, type UploadData } from "@/lib/miu/uploads";
import { formatDate, formatIDR } from "@/lib/format";
import { resizeImage } from "@/lib/resize-image";
import { cn } from "@/lib/utils";
import { askMiu, cancelMiu, confirmMiu } from "./actions";
import type { CardResult } from "./card-parts";
import { MiuCard, type ChatCard } from "./miu-card";
import { ReceiptCard, type ScannedReceipt } from "./receipt-card";
import { UploadCard } from "./upload-card";

const EXAMPLES = [
  "Berapa laba bersih bulan lalu?",
  "Kenapa laba bulan lalu naik atau turun?",
  "Produk apa yang paling untung bulan lalu?",
  "Pengeluaran terbesar bulan lalu apa saja?",
  "Stok apa yang mau habis?",
  "Catat uang keluar 50rb untuk beli lakban",
];

type Entry = ChatMessage & {
  cards?: ChatCard[];
  /** Shown instead of `content` (which is what the AI reads). */
  display?: string;
  upload?: { fileName: string; data: UploadData; result: CardResult };
  receipt?: { scanned: ScannedReceipt; result: CardResult };
  link?: { href: string; label: string };
};

const MAX_SHEET_BYTES = 5 * 1024 * 1024;

/** Everything that happened to the cards under a message, for the AI's memory. */
function cardStates(m: Entry): CardState[] {
  return [
    ...(m.cards ?? []),
    ...(m.upload ? [{ title: UPLOAD_LABEL[m.upload.data.kind], ...m.upload.result }] : []),
    ...(m.receipt ? [{ title: "Bukti transfer", ...m.receipt.result }] : []),
  ].map((c) => ({ ...c, message: c.message ? redactNumbers(c.message) : undefined }));
}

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

export function MiuChat({ enabled, lookups, today }: { enabled: boolean; lookups: Lookups; today: string }) {
  const [messages, setMessages] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [reading, setReading] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Bumped by "Mulai obrolan baru" so a file still being read is dropped.
  const chat = useRef(0);
  const scrollDown = () => setTimeout(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), 50);

  async function readPhoto(file: File): Promise<Entry> {
    const form = new FormData();
    form.set("file", await resizeImage(file));
    const scan = await scanReceipt(form);
    if (!scan.ok) return { role: "assistant", content: scan.error };
    const { path, extracted, analysis } = scan;
    if (!extracted || !analysis || (!extracted.amount && !extracted.datetime)) {
      return {
        role: "assistant",
        content: "Foto ini belum bisa saya baca.",
        link: { href: `/cash-flow/receipt?inbox=${encodeURIComponent(path)}`, label: "Buka di Upload Bukti" },
      };
    }
    const summary = `${extracted.direction === "out" ? "uang keluar" : "uang masuk"} ${
      extracted.amount ? formatIDR(extracted.amount) : "(nominal tidak terbaca)"
    }${extracted.datetime ? `, tanggal ${formatDate(extracted.datetime.slice(0, 10))}` : ""}`;
    return {
      role: "assistant",
      content: `Bukti transfer terbaca: ${summary}. Cek kartunya lalu tekan Konfirmasi.`,
      receipt: { scanned: { path, extracted, analysis }, result: { status: "pending" } },
    };
  }

  async function readSheet(file: File): Promise<Entry> {
    if (file.size > MAX_SHEET_BYTES) return { role: "assistant", content: "File terlalu besar (maksimal 5 MB)." };
    // Loaded only when needed: the spreadsheet library is large.
    const { readUpload } = await import("@/lib/miu/uploads-read");
    const read = readUpload(file.name, new Uint8Array(await file.arrayBuffer()), lookups);
    if (read.error !== undefined) return { role: "assistant", content: read.error };
    const preview = previewUpload(read.data, { channelId: "", accountId: "", restock: true, skipCancelled: true }, lookups, today);
    return {
      role: "assistant",
      content: preview.note,
      display: "File sudah dibaca. Cek ringkasannya, lengkapi pilihan, lalu tekan Impor.",
      upload: { fileName: file.name, data: read.data, result: { status: "pending" } },
    };
  }

  async function attach(file: File) {
    if (isPending || reading) return;
    const current = chat.current;
    const photo = file.type.startsWith("image/");
    setError(null);
    setReading(true);
    setMessages((m) => [
      ...m,
      { role: "user", content: photo ? "(Mengunggah foto bukti transfer)" : "(Mengunggah file)", display: `📎 ${file.name}` },
    ]);
    scrollDown();
    let reply: Entry;
    try {
      reply = await (photo ? readPhoto(file) : readSheet(file));
    } catch {
      reply = { role: "assistant", content: "File gagal dibaca. Coba lagi." };
    }
    if (chat.current === current) setMessages((m) => [...m, reply]);
    setReading(false);
    scrollDown();
  }

  function send(text: string) {
    const question = text.trim();
    if (!question || isPending || reading) return;
    const next: Entry[] = [...messages, { role: "user", content: question }];
    setMessages(next);
    setInput("");
    setError(null);
    startTransition(async () => {
      try {
        const history = next.map((m) => ({ role: m.role, content: withCardNotes(m.content, cardStates(m)) }));
        const res = await askMiu(trimHistory(history));
        if (res.ok) {
          const cards = res.cards.map(({ id, card }): ChatCard => ({ id, card, title: card.title, status: "pending" }));
          setMessages((m) => [...m, { role: "assistant", content: res.answer, cards }]);
        } else setError(res.error);
      } catch {
        setError("Koneksi terputus. Coba kirim lagi.");
      }
      scrollDown();
    });
  }

  function updateCard(id: string, change: Partial<ChatCard>) {
    setMessages((all) =>
      all.map((m) => (m.cards ? { ...m, cards: m.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) } : m))
    );
  }

  async function decide(id: string, action: "confirm" | "cancel", typed: string) {
    updateCard(id, { busy: true, hint: undefined });
    try {
      const res = await (action === "confirm" ? confirmMiu(id, typed) : cancelMiu(id));
      if ("retry" in res && res.retry) {
        updateCard(id, { busy: false, hint: res.message });
        return;
      }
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

  function setResult(index: number, key: "upload" | "receipt", result: CardResult) {
    setMessages((all) =>
      all.map((m, i) => {
        if (i !== index) return m;
        if (key === "upload" && m.upload) return { ...m, upload: { ...m.upload, result } };
        if (key === "receipt" && m.receipt) return { ...m, receipt: { ...m.receipt, result } };
        return m;
      })
    );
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
          <p className="text-sm text-muted">
            Halo, aku Miu. Tekan ikon penjepit kertas untuk mengunggah file TikTok, mutasi BRImo, Excel kas, atau foto
            bukti transfer. Contoh pertanyaan:
          </p>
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
            chat.current += 1;
            setMessages([]);
            setError(null);
          }}
          disabled={isPending || reading}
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
            {m.role === "assistant" ? <Answer text={m.display ?? m.content} /> : (m.display ?? m.content)}
            {m.link && (
              <Link href={m.link.href} className="mt-1 block font-medium text-primary-600 hover:underline">
                {m.link.label}
              </Link>
            )}
          </div>
          {m.cards?.map((c) => (
            <MiuCard key={c.id} item={c} onDecide={(action, typed) => decide(c.id, action, typed)} />
          ))}
          {m.upload && (
            <UploadCard
              {...m.upload}
              lookups={lookups}
              today={today}
              onResult={(result) => setResult(i, "upload", result)}
            />
          )}
          {m.receipt && (
            <ReceiptCard
              receipt={m.receipt.scanned}
              result={m.receipt.result}
              lookups={lookups}
              onResult={(result) => setResult(i, "receipt", result)}
            />
          )}
        </Fragment>
      ))}
      {isPending && <p className="self-start text-sm text-muted">Miu sedang mengecek data…</p>}
      {reading && <p className="self-start text-sm text-muted">Miu sedang membaca file…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div ref={bottom} />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="sticky bottom-20 flex gap-2 md:bottom-4"
      >
        <input
          ref={picker}
          type="file"
          accept=".csv,.xlsx,.xls,image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) attach(file);
          }}
        />
        <Button
          type="button"
          size="icon"
          variant="outline"
          disabled={isPending || reading}
          onClick={() => picker.current?.click()}
          aria-label="Lampirkan file atau foto bukti"
          className="shrink-0 bg-white"
        >
          <Paperclip className="size-4" />
        </Button>
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Tanya atau minta Miu mencatat…"
          maxLength={500}
          className="bg-white"
        />
        <Button type="submit" size="icon" disabled={isPending || reading || !input.trim()} aria-label="Kirim">
          <Send className="size-4" />
        </Button>
      </form>
    </div>
  );
}
