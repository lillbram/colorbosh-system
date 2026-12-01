"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sparkles } from "lucide-react";
import { useRole } from "./role-context";

/** Screens with their own bottom action bars, where a floating button would be in the way. */
const HIDDEN_ON = ["/miu", "/sales/new", "/stock/opname", "/cash-flow/receipt"];

/** Floating shortcut to Miu (owner only). */
export function MiuButton() {
  const role = useRole();
  const pathname = usePathname();
  if (role !== "owner" || HIDDEN_ON.some((p) => pathname.startsWith(p))) return null;

  return (
    <Link
      href="/miu"
      aria-label="Tanya Miu"
      className="fixed bottom-20 right-4 z-30 flex items-center gap-1.5 rounded-full bg-primary-500 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-primary-600 md:bottom-6 md:right-6"
    >
      <Sparkles className="size-4" />
      Miu
    </Link>
  );
}
