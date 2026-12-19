import { invoiceEffectiveDay, localShopDay } from "../lib/invoice-dates.ts";
import type { BootstrapData, DocumentRecord } from "./domain";

type SavedInvoice = Pick<DocumentRecord, "kind" | "businessDate" | "invoiceDateVersion" | "operationDateVersion" | "occurredAt" | "revision">;

export function canSetInvoiceDay(principal: BootstrapData["principal"]) {
  return principal.principalType === "owner" || principal.principalType === "local";
}

// An implicit date is never serialized. A warning that sat open through midnight
// is no longer confirmation for the current day. Ask again against the new day.
export async function newInvoiceDayFields(
  choice: string | undefined, ask: (day: string, today: string) => Promise<boolean>,
  clock: () => string = localShopDay,
): Promise<{ businessDate?: string; confirmedOn?: string } | null> {
  if (!choice) return {};
  for (;;) {
    const today = clock();
    if (choice === today) return {};
    if (!await ask(choice, today)) return null;
    if (clock() === today) return { businessDate: choice, confirmedOn: today };
  }
}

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
