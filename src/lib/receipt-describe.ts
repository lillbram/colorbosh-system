import type { ExtractedReceipt } from "./receipt-parser";

/** Default "Keterangan" for a scanned receipt. */
export function describeReceipt(r: ExtractedReceipt): string {
  const who =
    r.direction === "out" && r.recipientName
      ? `Transfer ke ${r.recipientName}`
      : r.senderName
        ? `Transfer dari ${r.senderName}`
        : "Transfer";
  return [who, r.note].filter(Boolean).join(" - ");
}
