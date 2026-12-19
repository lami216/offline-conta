import { invoiceEffectiveDay } from "../lib/invoice-dates.ts";
import type { DocumentRecord } from "./domain";

type SavedInvoice = Pick<DocumentRecord, "kind" | "businessDate" | "invoiceDateVersion" | "operationDateVersion" | "occurredAt" | "revision">;

// Empty is deliberate. A new invoice follows the shop clock until the server saves
// it. An existing invoice follows its stored day, even when that day isn't today.
export function invoiceEditorDay(choice: string, invoice: SavedInvoice | null, today: string) {
  return choice || (invoice ? invoiceEffectiveDay(invoice) : today);
}

export function invoiceDayChoice(value: string, invoice: SavedInvoice | null, today: string) {
  return value === invoiceEditorDay("", invoice, today) ? "" : value;
}

export function invoiceDayFields(choice: string, invoice: SavedInvoice | null): { businessDate?: string; expectedRevision?: number } {
  if (!choice || (invoice && choice === invoiceEffectiveDay(invoice))) return {};
  return invoice ? { businessDate: choice, expectedRevision: Number(invoice.revision ?? 0) } : { businessDate: choice };
}
