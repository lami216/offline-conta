import { invoicePaymentMethods, type InvoiceBrandingSettings, type InvoicePaymentGroup, type InvoicePaymentMethod } from "./domain.ts";

/** Names for the A4 header. A legacy name belongs to the language of its script. */
export function resolveInvoiceBrandingNames(branding: Pick<InvoiceBrandingSettings,"storeName"|"storeNameAr"|"storeNameFr">): { ar: string; fr: string } {
  if (typeof branding.storeNameAr === "string" || typeof branding.storeNameFr === "string") {
    return { ar: (branding.storeNameAr ?? "").trim(), fr: (branding.storeNameFr ?? "").trim() };
  }
  const name = (branding.storeName ?? "").trim();
  return /\p{Script=Arabic}/u.test(name) ? { ar: name, fr: "" } : { ar: "", fr: name };
}

/** Route an older single address to its own language without duplicating or translating it. */
export function resolveInvoiceBrandingAddresses(branding: Pick<InvoiceBrandingSettings,"storeAddress"|"storeAddressAr"|"storeAddressFr">): { ar: string; fr: string } {
  if (typeof branding.storeAddressAr === "string" || typeof branding.storeAddressFr === "string") {
    return { ar: (branding.storeAddressAr ?? "").trim(), fr: (branding.storeAddressFr ?? "").trim() };
  }
  const address = (branding.storeAddress ?? "").trim();
  return /\p{Script=Arabic}/u.test(address) ? { ar: address, fr: "" } : { ar: "", fr: address };
}

export const invoicePaymentMethodLabels: Record<InvoicePaymentMethod, { ar: string; fr: string }> = {
  bankily: { ar: "بنكيلي", fr: "Bankily" },
  masrvi: { ar: "مصرفي", fr: "Masrvi" },
  sedad: { ar: "السداد", fr: "Sedad" },
  bimbank: { ar: "بيم بنك", fr: "BIM Bank" },
};

/** Convert both Arabic digit styles and ignore separators, keeping leading zeroes. */
export function normalizeInvoicePaymentNumber(value: string): string {
  return value.trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) - (c.charCodeAt(0) < 0x6f0 ? 0x660 : 0x6f0))).replace(/[\s()-]/gu, "");
}

const numberValid = (value: string): boolean => /^\+?[0-9]{1,32}$/.test(value);
const knownMethod = (value: unknown): value is InvoicePaymentMethod => invoicePaymentMethods.includes(value as InvoicePaymentMethod);
export const invoicePaymentGroupsError = "تحقق من أرقام وسائل الدفع واختيار كل وسيلة لرقم واحد فقط";

function readGroups(value: unknown, strict: boolean): InvoicePaymentGroup[] {
  if (value === undefined || value === null) return [];
  const bad = () => { if (strict) throw new Error(invoicePaymentGroupsError); };
  if (!Array.isArray(value) || value.length > 4) { bad(); return []; }
  const byNumber = new Map<string, InvoicePaymentGroup>();
  const byMethod = new Map<InvoicePaymentMethod, string>();
  for (const row of value) {
    if (!row || typeof row !== "object" || typeof row.number !== "string" || !Array.isArray(row.methods)) { bad(); continue; }
    const number = normalizeInvoicePaymentNumber(row.number);
    if (!row.number.trim() && row.methods.length === 0) continue;
    if (!numberValid(number) || row.methods.length === 0) { bad(); continue; }
    const methods: InvoicePaymentMethod[] = [];
    for (const method of row.methods) {
      if (!knownMethod(method)) { bad(); continue; }
      const assigned = byMethod.get(method);
      if (assigned !== undefined && assigned !== number) { bad(); continue; }
      if (!methods.includes(method)) methods.push(method);
      byMethod.set(method, number);
    }
    if (!methods.length) continue;
    const group = byNumber.get(number);
    if (group) group.methods = invoicePaymentMethods.filter(method => group.methods.includes(method) || methods.includes(method));
    else byNumber.set(number, { number, methods: invoicePaymentMethods.filter(method => methods.includes(method)) });
  }
  return [...byNumber.values()];
}

/** Read legacy or partially entered settings safely, also merging repeated numbers. */
export function normalizeInvoicePaymentGroups(value: unknown): InvoicePaymentGroup[] {
  return readGroups(value, false);
}

/** Validate complete input before persistence; conflicting assignments never save silently. */
export function validateInvoicePaymentGroups(value: unknown): InvoicePaymentGroup[] {
  return readGroups(value, true);
}
