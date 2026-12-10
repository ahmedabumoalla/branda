"use server";

import type { PointConfiguration, PosEvent, PromotionSettings, CheckoutQuote, CounterRegister } from "@/lib/aldeem/pos-operations";
import type { PromotionChange } from "@/lib/aldeem/promotions";
import { z } from "zod";
import { getFinanceInvoiceSettings } from "@/app/actions/finance-invoice-settings";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { createAdminClient } from "@/lib/supabase/admin";
import { INVENTORY_IMAGE_BUCKET, isInventoryImagePath } from "@/lib/finance/inventory-catalog";
import type { AldeemCustomerAccount, AldeemExchangeSale, AldeemPosContext, AldeemPosCustomer, AldeemPosRegister } from "@/lib/aldeem/pos";
import type { FinanceCommandResult } from "@/lib/finance/brand-finance";

class PosRpcError extends Error {
  constructor(message: string, readonly uncertain: boolean) { super(message); }
}

async function rpc(name: string, args: Record<string, unknown>) {
  const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("نقطة البيع غير متاحة لهذا الحساب");
  let result;
  try { result = await client.rpc(name, { p_cafe: cafe.id, ...args }); }
  catch { throw new PosRpcError("تعذر تأكيد نتيجة الحفظ أعد المحاولة بنفس البيانات", true); }
  if (result.error) {
    // SQL validation/constraint/authorization/transaction errors reject the transaction.
    // A transport or gateway error can arrive after a commit and must retain its request identity.
    const rejected = /^(?:22|23|28|40|42|P0)[A-Z0-9]{3}$/.test(result.error.code ?? "");
    const message = result.error.message && /[\u0600-\u06ff]/.test(result.error.message) && result.error.message.length < 300 ? result.error.message : result.error.code === "42501" ? "هذا الإجراء ليس ضمن صلاحياتك" : rejected ? "تعذر تنفيذ العملية راجع البيانات وأعد المحاولة" : "تعذر تأكيد نتيجة الحفظ أعد المحاولة بنفس البيانات";
    throw new PosRpcError(message, !rejected);
  }
  return result.data;
}
/** The signed-in user's «تعريف البائعين» options; null for the owner or a user outside the employee register */
export async function readMyAldeemSeller() {
  return actionResult(async () => {
    const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("غير متاح لهذا الحساب");
    const { data, error } = await client.rpc("aldeem_my_seller");
    if (error) throw new Error("تعذر قراءة تعريف البائع");
    return data as import("@/lib/aldeem/seller-permissions").SellerDefinition | null;
  }, "تعذر قراءة تعريف البائع");
}
export async function readAldeemPos() {
  return actionResult(async () => await rpc("aldeem_pos_read", { p_point: null, p_query: "" }) as AldeemPosRegister, "تعذر قراءة نقاط البيع");
}
export async function getAldeemCounterPriceLists() {
  const result = await getFinanceInvoiceSettings("khayal-aldeem");
  if (!result.ok) return result;
  const { priceListsEnabled, priceLists } = result.data.settings.advanced;
  return {
    ok: true as const,
    data: {
      enabled: priceListsEnabled,
      lists: priceLists.filter(list => list.active).map(({ id, name }) => ({ id, name })),
    },
  };
}

export async function openAldeemPos(point: string, query = "") {
  return actionResult(async () => {
    const context = await rpc("aldeem_pos_read", { p_point: z.uuid().parse(point), p_query: z.string().max(100).parse(query) }) as AldeemPosContext;
    return { ...context, products: await withProductImages(context.products ?? []) };
  }, "تعذر فتح نقطة البيع");
}
/** The till's product photos: the database returns each authorized product's private image path, signed here for one hour.
 *  A photo that cannot be signed leaves the card with its icon, never blocks the till */
async function withProductImages<T extends { imagePath?: string | null; imageUrl: string | null }>(products: T[]) {
  const { cafe } = await getBrandFinanceContext("khayal-aldeem");
  const paths = [...new Set(products.map(product => product.imagePath).filter((path): path is string => isInventoryImagePath(path, cafe.id)))];
  if (!paths.length) return products;
  const signed = await createAdminClient().storage.from(INVENTORY_IMAGE_BUCKET).createSignedUrls(paths, 3600).catch(() => null);
  const urls = new Map((signed?.data ?? []).filter(row => row.path && row.signedUrl).map(row => [row.path as string, row.signedUrl]));
  return products.map(product => ({ ...product, imageUrl: product.imagePath ? urls.get(product.imagePath) ?? null : null }));
}
export async function findAldeemPosCustomers(point: string, query: string) {
  return actionResult(async () => await rpc("aldeem_pos_customers", { p_point: z.uuid().parse(point), p_query: z.string().trim().min(2).max(100).parse(query) }) as AldeemPosCustomer[], "تعذر البحث عن العميل");
}
export async function readAldeemCustomerAccount(customer: string, point?: string) {
  return actionResult(async () => await rpc("aldeem_pos_customer_account", { p_customer: z.uuid().parse(customer), p_point: point ? z.uuid().parse(point) : null }) as AldeemCustomerAccount, "تعذر قراءة حساب العميل");
}
export async function findAldeemExchangeSales(point: string, query: string) {
  return actionResult(async () => await rpc("aldeem_pos_exchange_lookup", { p_point: z.uuid().parse(point), p_query: z.string().trim().min(1).max(100).parse(query) }) as AldeemExchangeSale[], "تعذر البحث عن فاتورة البيع");
}
export async function addAldeemPosCustomer(point: string, name: string, phone: string, requestId: string) {
  return actionResult(async () => await rpc("aldeem_pos_add_customer", { p_point: z.uuid().parse(point), p_name: z.string().trim().min(2).max(150).parse(name), p_phone: z.string().trim().min(5).max(20).parse(phone), p_request: z.uuid().parse(requestId) }) as AldeemPosCustomer, "تعذر إضافة العميل");
}
export async function findAldeemCustomerCard(point: string, code: string) {
  return actionResult(async () => await rpc("aldeem_pos_customer_card", { p_point: z.uuid().parse(point), p_code: z.string().trim().min(1).max(100).parse(code) }) as AldeemPosCustomer[], "تعذر قراءة كرت العميل");
}
// productId identifies the existing inventory item in Aldeem retail POS.
// The RPC supplies catalogSource and validates warehouse/unit/price server-side.
const line = z.object({ productId: z.uuid(), quantity: z.number().positive().max(1000), expectedUnitPrice: z.number().nonnegative().max(100000), priceEdit: z.enum(["price", "value", "gross"]).optional(), unitName: z.string().trim().min(1).max(100).optional() }).strict();
const salePayload = z.object({ pointId: z.uuid(), revision: z.number().int().positive(), partyId: z.uuid().nullable(), method: z.enum(["cash", "card", "credit"]), sellerId: z.uuid().nullable().optional(), networkId: z.uuid().nullable().optional(), deliveryCompanyId: z.uuid().nullable().optional(), directoryRevision: z.string().max(256).optional(), note:z.string().trim().max(240).optional(), cardAuthorization:z.string().trim().max(64).optional(), voucherCode: z.string().max(80).optional(), promotionSignature: z.string().max(5000).optional(), discountSignature: z.string().max(64).optional(), lines: z.array(line).min(1).max(100), redeemPoints: z.number().int().nonnegative().max(1000000), rounding: z.number().nonnegative().max(0.99).optional(), manualDiscount: z.number().nonnegative().max(100000000).optional(), manualDiscountMode: z.enum(["invoice", "line", "hasm"]).optional(), lineDiscounts: z.record(z.uuid(), z.number().nonnegative().max(100000000)).optional(), splitCard: z.number().nonnegative().max(100000000).optional(), splitNetworkId: z.uuid().nullable().optional(), cashCustomer: z.object({ name: z.string().trim().max(80), phone: z.string().trim().max(20) }).strict().optional(), expectedTotal: z.number().nonnegative().max(100000000) }).strict();
const commands = z.discriminatedUnion("action", [
  z.object({ action: z.literal("point"), payload: z.object({ id: z.uuid(), revision: z.number().int().min(0), name: z.string().trim().min(2).max(100), branchId: z.uuid(), employeeId: z.uuid(), warehouseId: z.uuid(), cashAccountId: z.uuid(), cardAccountId: z.uuid(), enabled: z.boolean() }).strict() }),
  z.object({ action: z.literal("prices"), payload: z.object({ pointId: z.uuid(), revision: z.number().int().positive(), prices: z.array(z.object({ productId: z.uuid(), price: z.number().nonnegative().max(100000) })).max(100) }).strict() }),
  z.object({ action: z.literal("sale"), payload: salePayload }),
  z.object({ action: z.literal("exchange"), payload: salePayload.extend({ method: z.enum(["cash", "card"]), saleId: z.uuid(), returnLines: z.array(z.object({ lineId: z.uuid(), quantity: z.number().positive().max(100000), expectedReturnedQuantity: z.number().nonnegative().max(100000) }).strict()).min(1).max(100), returnTotal: z.number().nonnegative().max(100000000) }).strict() }),
  z.object({ action: z.literal("cash_move"), payload: z.object({ pointId: z.uuid(), kind: z.enum(["receipt", "expense"]), amount: z.number().positive().max(1000000), category: z.enum(["other_income", "owner_funding", "operating_expense"]), subcategory: z.enum(["", "rent", "utilities", "maintenance", "wages", "other"]), note: z.string().trim().min(3).max(240) }).strict() }),
  z.object({ action: z.literal("lost_sale"), payload: z.object({ pointId: z.uuid(), item: z.string().trim().min(2).max(120), quantity: z.number().positive().max(1000).optional(), productId: z.uuid().nullable().optional() }).strict() }),
  z.object({ action: z.enum(["shift_open", "shift_close"]), payload: z.object({ pointId: z.uuid(), amount: z.number().nonnegative().max(100000000) }).strict() }),
]);
export async function writeAldeemPos(input: unknown, requestId: string) {
  try {
    const parsed = commands.safeParse(input);
    if (!parsed.success) throw new Error("راجع الحقول والمبالغ المطلوبة قبل الحفظ");
    const data = await rpc("aldeem_pos_execute", { p_action: parsed.data.action, p_payload: parsed.data.payload, p_request: z.uuid().parse(requestId) }) as FinanceCommandResult | null;
    if (!data?.id) throw new PosRpcError("تعذر تأكيد نتيجة الحفظ أعد المحاولة بنفس البيانات", true);
    return { ok: true as const, data };
  } catch (error) {
    return { ok: false as const, uncertain: error instanceof PosRpcError && error.uncertain, message: error instanceof Error && /[\u0600-\u06ff]/.test(error.message) && error.message.length < 400 ? error.message : "تعذر حفظ العملية بقي الطلب محفوظًا في السلة" };
  }
}

export async function readPointConfiguration(point: string) {
  return actionResult(async () => await rpc("aldeem_pos_operations_read", { p_point: z.uuid().parse(point) }) as PointConfiguration, "تعذر تحميل إعدادات الكاونتر");
}
export async function savePointConfiguration(point: string, revision: number, action: "sellers" | "network", data: unknown, request: string) {
  return actionResult(async () => {
    const payload = action === "sellers" ? z.object({
      employees: z.array(z.uuid()).max(1000), counter: z.object({ id: z.uuid(), name: z.string().trim().min(1).max(240), number: z.string().trim().min(1).max(16), center: z.uuid(), deliveryEnabled:z.boolean() }).nullable(),
    }).parse(data) : z.object({ id: z.uuid(), name: z.string().trim().min(1).max(100), bank: z.string().trim().min(1).max(100), accountId: z.uuid(), active: z.boolean() }).parse(data);
    return await rpc("aldeem_pos_operations_save", { p_point: z.uuid().parse(point), p_revision: z.number().int().positive().parse(revision), p_action: z.enum(["sellers","network"]).parse(action), p_data: payload, p_request: z.uuid().parse(request) }) as {id:string;revision:number};
  }, "تعذر حفظ إعدادات الكاونتر");
}
const counterSchema = z.object({
  id: z.uuid(), revision: z.number().int().nonnegative(), number: z.string().trim().regex(/^[0-9]{1,16}$/), name: z.string().trim().min(1).max(120), center: z.uuid(),
  type: z.enum(["مبيعات", "مرتجعات", "مبيعات ومرتجعات"]), deliveryCompanies: z.boolean(), defaultSale: z.enum(["", "نقدي", "شبكة"]),
  device: z.string().trim().max(60), salesMessage: z.string().trim().max(200), returnMessage: z.string().trim().max(200),
  receipts: z.boolean(), payments: z.boolean(), exchangeVoucher: z.boolean(), cashReturns: z.boolean(), printMain: z.boolean(), lostSales: z.boolean(), customerDisplay: z.boolean(),
}).strip();
/** Counter definitions of the account with the points and branches the viewer may manage (aldeem_pos_counters) */
export async function readPosCounters() {
  return actionResult(async () => await rpc("aldeem_pos_counters", { p_action: "read" }) as CounterRegister, "تعذر تحميل سجل الكاونترات");
}
export async function savePosCounter(counter: unknown) {
  return actionResult(async () => await rpc("aldeem_pos_counters", { p_action: "save", p_data: counterSchema.parse(counter) }) as CounterRegister, "تعذر حفظ تعريف الكاونتر");
}
export async function deletePosCounter(id: string, revision: number) {
  return actionResult(async () => await rpc("aldeem_pos_counters", { p_action: "delete", p_data: { id: z.uuid().parse(id), revision: z.number().int().positive().parse(revision) } }) as CounterRegister, "تعذر حذف تعريف الكاونتر");
}
/** One-time move of the definitions this browser kept before they were saved in the account */
export async function importPosCounters(rows: unknown) {
  return actionResult(async () => await rpc("aldeem_pos_counters", { p_action: "import", p_data: z.array(z.record(z.string(), z.unknown())).max(200).parse(rows) }) as CounterRegister, "تعذر نقل تعريفات الكاونترات المحفوظة على الجهاز");
}
export async function setCounterDelivery(counterId: string, enabled: boolean) {
  return actionResult(async () => await rpc("aldeem_pos_counter_delivery", { p_counter: z.uuid().parse(counterId), p_enabled: z.boolean().parse(enabled) }), "تعذر تحديث استخدام التوصيل في الكاونتر المرتبط");
}
export async function readPointActivity(point: string, transactions: boolean, offset: number) {
  return actionResult(async () => await rpc("aldeem_pos_activity", { p_point: z.uuid().parse(point), p_transactions: z.boolean().parse(transactions), p_offset: z.number().int().nonnegative().parse(offset) }) as PosEvent[], "تعذر تحميل حركة الكاونتر");
}
export async function readPosPromotions() {
  return actionResult(async () => await rpc("aldeem_pos_promotions_read", {}) as PromotionSettings, "تعذر تحميل الحوافز والعروض");
}
export async function savePosPromotion(change: PromotionChange) {
  return actionResult(async () => await rpc("aldeem_pos_promotions_save", { p_change: change }) as PromotionSettings, "تعذر حفظ التعريف");
}
export async function quotePosPromotion(point: string, payload: unknown) {
  return actionResult(async () => await rpc("aldeem_pos_promotions_quote", {
    p_point: z.uuid().parse(point), p_payload: z.object({ lines: z.array(line).min(1).max(100), sellerId: z.uuid().nullable(), partyId: z.uuid().nullable(), voucherCode: z.string().max(80) }).parse(payload),
  }) as CheckoutQuote, "تعذر احتساب عروض الفاتورة");
}
