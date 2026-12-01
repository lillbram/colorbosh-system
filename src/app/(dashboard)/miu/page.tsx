import { eq } from "drizzle-orm";
import { Header } from "@/components/layout/header";
import { db } from "@/db";
import { accounts, categories, channels, productAliases, products } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { miuEnabled } from "@/lib/miu/client";
import { todayJakarta } from "@/lib/period";
import { MiuChat } from "./miu-chat";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function MiuPage() {
  await requireRole("owner");
  // Names needed to preview uploaded files in the browser.
  const [channelList, accountList, categoryList, productList, aliases] = await Promise.all([
    db.select({ id: channels.id, name: channels.name }).from(channels).orderBy(channels.name),
    db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(eq(accounts.isActive, true)).orderBy(accounts.name),
    db.select({ id: categories.id, name: categories.name, kind: categories.kind }).from(categories).orderBy(categories.name),
    db.select({ id: products.id, name: products.name, sku: products.sku }).from(products).where(eq(products.isDeleted, false)),
    db.select({ alias: productAliases.alias, productId: productAliases.productId }).from(productAliases),
  ]);

  return (
    <>
      <Header title="Miu" subtitle="Tanya, minta insight, unggah file, atau minta Miu mencatat. Tidak ada yang tersimpan sebelum Anda konfirmasi." />
      <main className="flex-1 p-4 md:p-6">
        <MiuChat
          enabled={miuEnabled()}
          today={todayJakarta()}
          lookups={{ channels: channelList, accounts: accountList, categories: categoryList, products: productList, aliases }}
        />
      </main>
    </>
  );
}
