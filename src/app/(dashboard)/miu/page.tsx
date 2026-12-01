import { Header } from "@/components/layout/header";
import { requireRole } from "@/lib/auth";
import { miuEnabled } from "@/lib/miu/client";
import { MiuChat } from "./miu-chat";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function MiuPage() {
  await requireRole("owner");
  return (
    <>
      <Header title="Miu" subtitle="Tanya, minta insight, atau minta Miu mencatat. Tidak ada yang tersimpan sebelum Anda konfirmasi." />
      <main className="flex-1 p-4 md:p-6">
        <MiuChat enabled={miuEnabled()} />
      </main>
    </>
  );
}
