import Link from "next/link";
import { Landmark, FileSpreadsheet, ScanLine, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { cashTransactions, accounts, categories } from "@/db/schema";
import { Header } from "@/components/layout/header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDeleteButton } from "@/components/shared/confirm-delete-button";
import { formatDate, formatIDR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ManualEntryDialog } from "./manual-entry-dialog";
import { ConfirmDraftButton } from "./confirm-draft-button";
import { ExportButton } from "./export-button";
import { todayJakarta } from "@/lib/period";
import { deleteManualCashTransaction } from "./actions";

export const dynamic = "force-dynamic";

export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; new?: string; filter?: string; ref?: string }>;
}) {
  const { account: accountFilter, new: openNew, filter, ref: refFilter } = await searchParams;

  const [accountList, categoryList, allTxns] = await Promise.all([
    db.select().from(accounts).orderBy(accounts.name),
    db.select().from(categories).orderBy(categories.name),
    db
      .select({
        id: cashTransactions.id,
        txnDate: cashTransactions.txnDate,
        direction: cashTransactions.direction,
        amount: cashTransactions.amount,
        description: cashTransactions.description,
        relatedType: cashTransactions.relatedType,
        accountId: cashTransactions.accountId,
        categoryId: cashTransactions.categoryId,
        accountName: accounts.name,
        categoryName: categories.name,
        proofUrl: cashTransactions.proofUrl,
        status: cashTransactions.status,
        bankRef: cashTransactions.bankRef,
      })
      .from(cashTransactions)
      .leftJoin(accounts, eq(cashTransactions.accountId, accounts.id))
      .leftJoin(categories, eq(cashTransactions.categoryId, categories.id))
      .where(eq(cashTransactions.isDeleted, false))
      .orderBy(desc(cashTransactions.txnDate)),
  ]);

  const balances = accountList.map((acc) => {
    const netMovement = allTxns
      .filter((t) => t.accountId === acc.id)
      .reduce((sum, t) => sum + (t.direction === "in" ? 1 : -1) * Number(t.amount), 0);
    return { ...acc, balance: Number(acc.openingBalance) + netMovement };
  });

  const noProofCount = allTxns.filter((t) => t.direction === "out" && !t.proofUrl && t.status === "confirmed").length;
  const draftCount = allTxns.filter((t) => t.status === "draft").length;

  const rows = allTxns.filter(
    (t) =>
      (!accountFilter || t.accountId === accountFilter) &&
      (!refFilter || t.bankRef === refFilter || t.bankRef === `${refFilter}:fee`) &&
      (filter !== "no-proof" || (t.direction === "out" && !t.proofUrl && t.status === "confirmed")) &&
      (filter !== "draft" || t.status === "draft")
  );

  const totalSaldo = balances.reduce((sum, b) => sum + b.balance, 0);

  const rowActions = (t: (typeof rows)[number]) => (
    <div className="flex items-center justify-end gap-1">
      {t.status === "draft" && <ConfirmDraftButton id={t.id} />}
      {t.proofUrl && (
        <Button size="icon" variant="ghost" asChild title="Lihat bukti">
          <a href={`/cash-flow/proof/${t.id}`} target="_blank" rel="noreferrer">
            <Paperclip className="size-4" />
          </a>
        </Button>
      )}
      {t.relatedType === "manual" && (
        <>
          <ManualEntryDialog
            accounts={accountList}
            categories={categoryList}
            entry={{
              id: t.id,
              txnDate: t.txnDate,
              accountId: t.accountId,
              categoryId: t.categoryId,
              direction: t.direction,
              amount: Number(t.amount),
              description: t.description,
            }}
          />
          <ConfirmDeleteButton
            itemName="transaksi ini"
            onConfirm={deleteManualCashTransaction.bind(null, t.id)}
          />
        </>
      )}
    </div>
  );


  return (
    <>
      <Header title="Arus Kas" subtitle="Semua uang masuk dan keluar dari setiap akun." />

      <main className="flex-1 space-y-4 p-4 md:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="p-5">
            <p className="text-sm text-muted">Total Saldo</p>
            <p className="font-mono-num mt-1 text-xl font-bold text-ink">
              {formatIDR(totalSaldo)}
            </p>
          </Card>
          {balances.map((acc) => (
            <Card key={acc.id} className="p-5">
              <p className="text-sm text-muted">{acc.name}</p>
              <p className="font-mono-num mt-1 text-xl font-bold text-ink">
                {formatIDR(acc.balance)}
              </p>
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-black/5 p-1">
            <Link
              href="/cash-flow"
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium",
                !accountFilter ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
              )}
            >
              Semua Akun
            </Link>
            {accountList.map((acc) => (
              <Link
                key={acc.id}
                href={`/cash-flow?account=${acc.id}`}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium",
                  accountFilter === acc.id
                    ? "bg-white text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                )}
              >
                {acc.name}
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton
              rows={rows.map((t) => ({
                txnDate: String(t.txnDate),
                account: t.accountName ?? "",
                direction: t.direction,
                category: t.categoryName ?? "",
                description: t.description ?? "",
                amount: Number(t.amount),
                draft: t.status === "draft",
              }))}
              balances={balances.map((b) => ({ name: b.name, balance: b.balance }))}
              fileSuffix={todayJakarta()}
            />
            <Button variant="outline" size="sm" asChild>
              <Link href="/cash-flow/bank-import">
                <Landmark className="size-4" />
                Impor Mutasi BRImo
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/cash-flow/receipt">
                <ScanLine className="size-4" />
                Upload Bukti
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/cash-flow/bulk-import">
                <FileSpreadsheet className="size-4" />
                Impor Excel
              </Link>
            </Button>
            <ManualEntryDialog accounts={accountList} categories={categoryList} defaultOpen={openNew === "1"} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {[
            { value: undefined, label: "Semua" },
            { value: "no-proof", label: `Belum ada bukti (${noProofCount})` },
            { value: "draft", label: `Perlu dicek (${draftCount})` },
          ].map((f) => (
            <Link
              key={f.label}
              href={`/cash-flow${[
                accountFilter && `account=${accountFilter}`,
                f.value && `filter=${f.value}`,
              ]
                .filter(Boolean)
                .reduce((q, part, i) => `${q}${i === 0 ? "?" : "&"}${part}`, "")}`}
              className={cn(
                "rounded-full border px-3 py-1 font-medium",
                filter === f.value || (!filter && !f.value)
                  ? "border-primary-500 bg-primary-50 text-primary-700"
                  : "border-border text-muted hover:text-ink"
              )}
            >
              {f.label}
            </Link>
          ))}
          {refFilter && (
            <Link href="/cash-flow" className="rounded-full border border-warning px-3 py-1 text-warning">
              No. Ref {refFilter} ✕
            </Link>
          )}
        </div>

        <Card>
          {rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={Landmark}
                title="Belum ada transaksi"
                description="Transaksi akan muncul di sini otomatis dari pembayaran, penjualan, atau pencairan dana."
              />
            </div>
          ) : (
            <>
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Akun</TableHead>
                  <TableHead>Keterangan</TableHead>
                  <TableHead>Kategori</TableHead>
                  <TableHead className="text-right">Nominal</TableHead>
                  <TableHead className="w-24 text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell>{formatDate(t.txnDate)}</TableCell>
                    <TableCell>{t.accountName ?? "-"}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {t.description}
                        {t.relatedType && t.relatedType !== "manual" && (
                          <Badge variant="neutral">otomatis</Badge>
                        )}
                        {t.status === "draft" && <Badge variant="warning">Perlu dicek</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>{t.categoryName ?? "-"}</TableCell>
                    <TableCell
                      className={cn(
                        "text-right font-mono-num font-medium",
                        t.direction === "in" ? "text-success" : "text-danger"
                      )}
                    >
                      {t.direction === "in" ? "+" : "-"}
                      {formatIDR(Number(t.amount))}
                    </TableCell>
                    <TableCell>
                      {rowActions(t)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
            <div className="divide-y divide-border/70 md:hidden">
              {rows.map((t) => (
                <div key={t.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{t.description}</p>
                    <p className="text-xs text-muted">
                      {formatDate(t.txnDate)} · {t.accountName ?? "-"} · {t.categoryName ?? "-"}
                      {t.relatedType && t.relatedType !== "manual" && " · otomatis"}
                      {t.status === "draft" && " · perlu dicek"}
                    </p>
                    <p
                      className={cn(
                        "mt-1 font-mono-num text-sm font-semibold",
                        t.direction === "in" ? "text-success" : "text-danger"
                      )}
                    >
                      {t.direction === "in" ? "+" : "-"}
                      {formatIDR(Number(t.amount))}
                    </p>
                  </div>
                  <div className="shrink-0">{rowActions(t)}</div>
                </div>
              ))}
            </div>
            </>
          )}
        </Card>
      </main>
    </>
  );
}
