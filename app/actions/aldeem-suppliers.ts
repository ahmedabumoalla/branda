"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type {
  DiscountItemOption, DiscountList, DiscountOptions, PosDiscountQuote, PurchaseDiscountQuote, SupplierDocument, SupplierItems, SupplierOpenInvoice, SupplierList, SupplierProfile, SupplierStatementLine,
} from "@/lib/aldeem/suppliers";

// Every permission lives in the database: suppliers by their action keys, discounts by the «الخصومات» ticks
async function connection() {
  const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
  return { client, cafe: cafe.id };
}
function fail(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  throw new Error(error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 200 ? error.message : fallback);
}
const uuid = z.uuid();
const query = z.string().trim().max(100);
const offset = z.number().int().min(0).max(100000);

async function suppliers<T>(mode: string, id: string | null, filter: Record<string, unknown>, fallback: string) {
  const { client } = await connection();
  const { data, error } = await client.rpc("aldeem_suppliers_read", { p_mode: mode, p_id: id, p_filter: filter });
  fail(error, fallback);
  return data as T;
}
export async function readSuppliersAction(search: string, from = 0, archived = false) {
  return actionResult(() => suppliers<SupplierList>("list", null, { query: query.parse(search), offset: offset.parse(from), ...(archived ? { archived: "true" } : {}) }, "تعذر تحميل الموردين"), "تعذر تحميل الموردين");
}
export async function readSupplierAction(id: string, part: "profile" | "statement" | "documents" | "items" | "discounts", from = 0) {
  return actionResult(async () => {
    const mode = z.enum(["profile", "statement", "documents", "items", "discounts"]).parse(part);
    return suppliers<SupplierProfile | SupplierStatementLine[] | SupplierDocument[] | SupplierItems | unknown[]>(mode, uuid.parse(id), { offset: offset.parse(from) }, "تعذر تحميل بيانات المورد");
  }, "تعذر تحميل بيانات المورد");
}
/** The supplier's unpaid purchase invoices oldest first, for «سداد دفعة»; the database requires both the read and the pay rights */
export async function readSupplierOpenInvoicesAction(id: string) {
  return actionResult(async () => {
    const { client } = await connection();
    const { data, error } = await client.rpc("aldeem_supplier_open_invoices", { p_supplier: uuid.parse(id) });
    fail(error, "تعذر تحميل الفواتير المفتوحة");
    return (data ?? []) as SupplierOpenInvoice[];
  }, "تعذر تحميل الفواتير المفتوحة");
}
/** Archive or restore a supplier («تعديل»), or delete one that has no documents («حذف»); the database checks both */
export async function manageSupplierAction(action: "archive" | "restore" | "delete", id: string, revision: number) {
  return actionResult(async () => {
    const { client } = await connection();
    const { error } = await client.rpc("aldeem_supplier_manage", { p_action: z.enum(["archive", "restore", "delete"]).parse(action), p_id: uuid.parse(id), p_revision: z.number().int().min(0).parse(revision) });
    fail(error, "تعذر حفظ حالة المورد");
    return true;
  }, "تعذر حفظ حالة المورد");
}
const supplierItemSchema = z.object({
  supplier: uuid, item: uuid, supplierSku: z.string().trim().max(80).default(""), lastPrice: z.number().min(0).max(100000000).nullable().default(null),
  isDefault: z.boolean().default(false), note: z.string().trim().max(300).default(""),
}).strict();
export async function writeSupplierItemAction(action: "save" | "delete", input: unknown) {
  return actionResult(async () => {
    const parsed = supplierItemSchema.parse(input);
    const { client } = await connection();
    const { error } = await client.rpc("aldeem_supplier_items_write", { p_action: z.enum(["save", "delete"]).parse(action), p: parsed });
    fail(error, "تعذر حفظ صنف المورد");
    return true;
  }, "تعذر حفظ صنف المورد");
}

async function discounts<T>(mode: string, filter: Record<string, unknown>, fallback: string) {
  const { client } = await connection();
  const { data, error } = await client.rpc("aldeem_discounts_read", { p_mode: mode, p_filter: filter });
  fail(error, fallback);
  return data as T;
}
export async function readDiscountsAction() {
  return actionResult(() => discounts<DiscountList>("list", {}, "تعذر تحميل الخصومات"), "تعذر تحميل الخصومات");
}
export async function readDiscountOptionsAction() {
  return actionResult(() => discounts<DiscountOptions>("options", {}, "تعذر تحميل خيارات الخصم"), "تعذر تحميل خيارات الخصم");
}
export async function searchDiscountItemsAction(search: string) {
  return actionResult(() => discounts<DiscountItemOption[]>("items", { query: query.parse(search) }, "تعذر البحث عن الأصناف"), "تعذر البحث عن الأصناف");
}
const discountSchema = z.object({
  id: uuid.optional(), revision: z.number().int().positive().optional(), name: z.string().trim().min(1).max(120),
  kind: z.enum(["supplier", "branch", "branch_staff", "branch_supplier"]), supplierId: uuid.nullable().optional(), branchId: uuid.nullable().optional(),
  scope: z.enum(["all", "flavor", "weight", "items"]), scopeValue: z.string().trim().max(120).default(""), itemIds: z.array(uuid).max(500).default([]),
  mode: z.enum(["percent", "amount"]), value: z.number().positive().max(100000000), startsOn: z.iso.date().nullable().optional(), endsOn: z.iso.date().nullable().optional(),
  active: z.boolean().default(true), note: z.string().trim().max(500).default(""),
}).strict();
export async function writeDiscountAction(action: "save" | "approve" | "toggle" | "delete", input: unknown) {
  return actionResult(async () => {
    const parsedAction = z.enum(["save", "approve", "toggle", "delete"]).parse(action);
    const payload = parsedAction === "save" ? discountSchema.parse(input) : z.object({ id: uuid, revision: z.number().int().positive() }).strict().parse(input);
    const { client } = await connection();
    const { data, error } = await client.rpc("aldeem_discount_write", { p_action: parsedAction, p: payload });
    fail(error, "تعذر حفظ الخصم");
    return data as string;
  }, "تعذر حفظ الخصم");
}

/** Supplier and branch-supplier discounts for purchase lines, computed on the server */
export async function quotePurchaseDiscountsAction(supplier: string, branch: string | null, items: string[]) {
  return actionResult(async () => {
    const { client } = await connection();
    const { data, error } = await client.rpc("aldeem_purchase_discount_quote", { p_supplier: uuid.parse(supplier), p_branch: branch ? uuid.parse(branch) : null, p_items: z.array(uuid).max(100).parse(items) });
    fail(error, "تعذر احتساب خصومات المورد");
    return data as PurchaseDiscountQuote[];
  }, "تعذر احتساب خصومات المورد");
}

/** The branch or staff discount of a cashier sale; the sale itself recomputes it and refuses a changed one */
export async function quotePosDiscountAction(point: string, payload: { lines: { productId: string; quantity: number }[]; partyId: string | null; sellerId?: string | null; voucherCode?: string }) {
  return actionResult(async () => {
    // The branch discount applies after promotions and the voucher, so the quote carries the same seller and voucher as the sale
    const parsed = z.object({ lines: z.array(z.object({ productId: uuid, quantity: z.number().positive().max(1000) })).min(1).max(100), partyId: uuid.nullable(),
      sellerId: uuid.nullable().optional(), voucherCode: z.string().max(80).optional() }).parse(payload);
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_pos_discount_quote", { p_cafe: cafe, p_point: uuid.parse(point), p_payload: parsed });
    fail(error, "تعذر احتساب خصم الفاتورة");
    return data as PosDiscountQuote;
  }, "تعذر احتساب خصم الفاتورة");
}
