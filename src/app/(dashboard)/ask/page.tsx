import { redirect } from "next/navigation";

/** "Tanya Keuangan" became Miu; keep old bookmarks working. */
export default function AskPage() {
  redirect("/miu");
}
