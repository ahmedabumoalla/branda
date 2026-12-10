import { inventoryImageUrl, isInventoryImagePath } from "@/lib/finance/inventory-catalog";
import "server-only";
import { cashierPermissionsSchema } from "@/lib/finance/cashier-permissions";
import { employeePermissionsSchema, type EmployeePermissions } from "@/lib/finance/employee-permissions";
import { withEmployeeApproval } from "./employee-rpc-approval";
import { cache } from "react";
import { getActiveUser } from "@/lib/auth/active-user";
import { getFinanceCashierMaintenance } from "@/lib/data/finance-cashier-maintenance";
import { canFinanceOperation, type FinanceRole } from "@/lib/finance/permissions";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { erpRequestSlug } from "@/lib/erp/request-context";
import { financeProductMedia } from "@/lib/finance/product-media-server";
import type { FinanceCommandResult, FinanceHistory, FinanceProduct, FinanceSnapshot } from "@/lib/finance/brand-finance";
import { getFinanceMaintenanceActor, resetFinanceBalances } from "./finance-shifts";
import { after } from "next/server";
import { dispatchShiftAlerts } from "./finance-shift-alerts";
import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { normalizeFinanceContactPhones } from "@/lib/finance/contact-phones";
import { normalizeBrandPhone } from "@/lib/auth/brand-phone";
import { prepareFinancePosCustomerPayload } from "@/lib/finance/pos-customer-server";
import { posPurchaseSchema, posSupplierPayoutSchema } from "@/lib/finance/pos-purchases";
import { dispatchFinancePosCustomerMessages } from "./finance-pos-customer-messages";
import { LOCO_CAFE_ID } from "@/lib/whatsapp/brand-connection-types";
import { notifyLocoRewardRedeemed } from "@/lib/loyalty/loco-redemption-alert";

const commandSchema = z.object({
  operation: z.enum(["opening_balances", "supplier_payout", "shift_purchase", "shift_variance_settle", "finance_reset", "sale", "purchase", "refund", "refund_approve", "refund_reject", "party", "account", "item", "warehouse", "stock_adjust", "stock_transfer", "treasury", "settlement", "shift_open", "shift_close", "shift_handover", "shift_accept", "settings", "staff", "journal"]),
  requestId: z.uuid(), payload: z.record(z.string(), z.unknown()),
});

function throwIfFinanceUnavailable(error: { code?: string } | null) {
  if (error && (!error.code || /^(08|53|57P|PGRST00)/.test(error.code))) {
    const unavailable = new Error("الخدمة غير متاحة مؤقتًا ستستأنف المزامنة تلقائيًا");
    unavailable.name = "FinanceUnavailable";
    throw unavailable;
  }
}

// Resolve aliases first so an implicit owner route and its explicit-slug child
// share one authorized database read within this request, never between users.
const readFinanceContext = cache(async (client: Awaited<ReturnType<typeof createClient>>, target: string) => {
  const { data, error } = await client.rpc("brand_finance_context", { p_slug: target });
  throwIfFinanceUnavailable(error);
  if (error) throw new Error("لا تملك صلاحية المالية لهذه العلامة أو أن الباقة غير مفعلة");
  // The database checks the audited session; the web additionally checks its signed cookie.
  if (data?.maintenance && !await getFinanceCashierMaintenance(data.id)) {
    throw new Error("انتهت جلسة الصيانة افتح صيانة العلامة مجددًا");
  }
  const cafe = data as { id: string; name: string; slug: string; role: FinanceRole; businessCategory?: string; maintenance?: boolean; employeePermissions?: EmployeePermissions };
  const needsApproval = cafe.role !== "owner" && Object.values(cafe.employeePermissions ?? {}).some(rule => rule.enabled && !!rule.approverId);
  return { client: withEmployeeApproval(client, cafe.id, needsApproval), cafe };
});

export const getBrandFinanceContext = cache(async (slug?: string) => {
  const client = await createClient();
  const user = await getActiveUser(client);
  if (!user) throw new Error("سجل الدخول للوصول إلى برندة المالية");
  const scopedSlug = slug ?? erpRequestSlug();
  const target = scopedSlug ? z.string().trim().min(1).max(120).regex(/^[a-z0-9-]+$/).parse(scopedSlug) : (await requireOwnerCafeContext()).slug;
  return readFinanceContext(client, target);
});

export async function getBrandFinanceSnapshot(slug?: string): Promise<FinanceSnapshot> {
  return readBrandFinanceSnapshot(await getBrandFinanceContext(slug));
}

/** Reuse authority only within the same server request, never from a client payload. */
export async function readBrandFinanceSnapshot({ client, cafe }: Awaited<ReturnType<typeof getBrandFinanceContext>>, { signMenuImages = true } = {}): Promise<FinanceSnapshot> {
  // These reads share the already-authorized request and do not depend on the
  // financial result. Start them together instead of adding another round trip.
  const [{ data, error }, resetActor, owner, phoneCountry] = await Promise.all([
    client.rpc("brand_finance_snapshot", { p_cafe_id: cafe.id }),
    getFinanceMaintenanceActor(cafe.id),
    cafe.maintenance ? client.from("cafes").select("owner_user_id").eq("id", cafe.id).single() : Promise.resolve(null),
    getBrandPhoneCountry(cafe.id),
  ]);
  if (error) throw new Error("تعذر تحميل المالية حاول مجددا");
  const snapshot = data as FinanceSnapshot;
  snapshot.cafe.phoneCountry = phoneCountry;
  if (snapshot.cafe.businessCategory === "butcher_shops") {
    const seller = await client.rpc("brand_finance_receipt_seller", { p_cafe_id: cafe.id });
    if (seller.error) throw new Error("تعذر تحميل بيانات البائع للإيصال حاول مجددًا");
    snapshot.receiptSeller = seller.data;
  }
  const [cashierMaintenance, products] = await Promise.all([
    snapshot.canAdminister ? Promise.resolve(null) : getFinanceCashierMaintenance(cafe.id),
    financeProductMedia(cafe, snapshot.products as (FinanceProduct & { imageStoragePath?: string | null })[], signMenuImages),
  ]);
  if (owner?.error) throw new Error("تعذر تحميل مستخدمي إعدادات المالية حاول مجددًا");
  // Maintenance grants owner capabilities, but never changes the user's identity.
  snapshot.ownerUserId = cafe.maintenance ? owner?.data?.owner_user_id ?? undefined : snapshot.role === "owner" ? snapshot.userId : undefined;
  snapshot.canManageCashiers = snapshot.canAdminister || !!cashierMaintenance;
  snapshot.items = snapshot.items.map(item => ({ ...item, imageUrl: isInventoryImagePath(item.image_path, cafe.id) ? inventoryImageUrl(item.image_path, cafe.slug) : null }));
  snapshot.canResetBalances = !!resetActor;
  snapshot.products = products;
  return snapshot;
}

export async function executeBrandFinanceCommand(input: unknown, slug?: string): Promise<FinanceCommandResult> {
  const command = commandSchema.parse(input);
  if (JSON.stringify(command.payload).length > 100_000) throw new Error("بيانات العملية أكبر من الحد المسموح");
  const { client, cafe } = await getBrandFinanceContext(slug);
  if (command.operation === "party" && command.payload.kind === "customer") {
    const phone = typeof command.payload.phone === "string" ? command.payload.phone.trim() : "";
    if (!phone && cafe.slug !== "khayal-aldeem") throw new Error("أدخل رقم جوال العميل");
    if (phone.length > 30) throw new Error("رقم الجوال يجب ألا يتجاوز ٣٠ حرفًا");
    command.payload.phone = phone;
  }
  if (command.operation === "party" && typeof command.payload.phone === "string" && command.payload.phone.trim() && await getBrandPhoneCountry(cafe.id) === "PS") {
    const phone = normalizeBrandPhone(command.payload.phone, "PS");
    if (!phone) throw new Error("أدخل رقم جوال فلسطيني صحيح");
    command.payload.phone = phone;
  }
  if (command.operation === "staff" && cafe.role !== "owner") {
    const maintenance = await getFinanceCashierMaintenance(cafe.id);
    if (!maintenance) throw new Error("إدارة الكاشير تتطلب صلاحية المالك أو جلسة صيانة سارية");
    const payload = z.object({ userId: z.uuid(), name: z.string().trim().min(2).max(100), role: z.literal("cashier"), active: z.boolean(), posPermissions: cashierPermissionsSchema.optional(), employeePermissions: employeePermissionsSchema.optional() }).parse(command.payload);
    const result = await maintenance.execute("update", payload);
    if (result.error || !result.data?.id) throw new Error("تعذر تعديل الكاشير تحقق من جلسة الصيانة وحاول مجددًا");
    return result.data as FinanceCommandResult;
  }
  if (!canFinanceOperation(cafe.role, command.operation, cafe.employeePermissions)) throw new Error("لا تملك صلاحية تنفيذ هذه العملية");
  if (command.operation === "supplier_payout" && Object.hasOwn(command.payload, "supplierId")) {
    const parsed = posSupplierPayoutSchema.safeParse(command.payload);
    if (!parsed.success) throw new Error("راجع المورد والمبلغ وبيانات السداد");
    if (parsed.data.newSupplier || parsed.data.supplierPhone) {
      const country = await getBrandPhoneCountry(cafe.id);
      if (parsed.data.newSupplier) normalizeFinanceContactPhones(parsed.data.newSupplier, country);
      const contact = { phone: parsed.data.supplierPhone };
      normalizeFinanceContactPhones(contact, country);
      parsed.data.supplierPhone = contact.phone;
    }
    command.payload = parsed.data;
  }
  if (command.operation === "shift_purchase" && Object.hasOwn(command.payload, "invoice")) {
    const { expectedTotal, ...purchase } = command.payload;
    const parsed = posPurchaseSchema.safeParse(purchase);
    const total = z.number().finite().nonnegative().safeParse(expectedTotal);
    if (!parsed.success || !total.success) throw new Error("راجع بيانات فاتورة المشتريات والمورد والأصناف");
    if (parsed.data.newSupplier) normalizeFinanceContactPhones(parsed.data.newSupplier, await getBrandPhoneCountry(cafe.id));
    command.payload = { ...parsed.data, expectedTotal: total.data };
  }
  if (command.operation === "finance_reset") return resetFinanceBalances(cafe.id, command.payload, command.requestId);
  const butcherSale = command.operation === "sale" && cafe.businessCategory === "butcher_shops";
  if (butcherSale) {
    // This category never enrolls, stamps, pages or messages a customer at checkout
    delete command.payload.customerPhone;
    delete command.payload.redeemRewardId;
    delete command.payload.pagerFeedbackHash;
  } else if (command.operation === "sale") prepareFinancePosCustomerPayload(command.payload, command.requestId, command.payload.customerPhone ? await getBrandPhoneCountry(cafe.id) : undefined);
  // Loyalty points spent on this sale: checked and recorded by the database in the same transaction as the sale
  const redeemPoints = command.operation === "sale" ? command.payload.redeemPoints : undefined;
  delete command.payload.redeemPoints;
  if (redeemPoints !== undefined && (butcherSale || typeof redeemPoints !== "number" || !Number.isInteger(redeemPoints) || redeemPoints <= 0 || redeemPoints > 1000000 || !command.payload.customerPhone)) throw new Error("راجع رقم جوال العميل وعدد النقاط المطلوب استبدالها");
  const customerDetails = command.operation === "party" && command.payload.kind === "customer" && Object.hasOwn(command.payload, "details");
  const { data, error } = customerDetails
    ? await client.rpc(cafe.slug === "khayal-aldeem" ? "aldeem_save_customer" : "brand_finance_save_customer", { p_cafe_id: cafe.id, p_payload: command.payload, p_request_id: command.requestId })
    : redeemPoints !== undefined
    ? await client.rpc("erp_points_sale", { p_cafe: cafe.id, p_payload: command.payload, p_request: command.requestId, p_points: redeemPoints })
    : await client.rpc("brand_finance_execute", { p_cafe_id: cafe.id, p_operation: command.operation, p_payload: command.payload, p_request_id: command.requestId });
  if (error) {
    throwIfFinanceUnavailable(error);
    if (command.operation === "shift_open" && error.code === "23505") {
      if (error.message.includes('"bf_one_live_drawer"')) {
        throw new Error("الصندوق مرتبط بوردية مفتوحة أو بانتظار التسليم يجب على صاحب الوردية تسليمها لك أو إقفالها قبل بدء وردية جديدة أو اختر صندوقًا آخر");
      }
      if (error.message.includes('"bf_one_live_shift"')) {
        throw new Error("لديك وردية مفتوحة أو بانتظار التسليم حدث الصفحة وأكمل ورديتك الحالية قبل بدء وردية جديدة");
      }
    }
    if (/[\u0600-\u06ff]/.test(error.message) && error.message.length < 300) throw new Error(error.message);
    // The employee approval catalog (employee_access_private.assert_and_consume) raises these two in English
    if (error.message === "Approved request matching this operation is required") throw new Error("تحتاج هذه العملية طلبًا معتمدًا مطابقًا لها قدّم الطلب وانتظر اعتماده ثم أعد المحاولة");
    if (error.message === "Assigned approver is unavailable") throw new Error("المسؤول المحدد لاعتماد هذه العملية غير متاح راجع مالك الحساب");
    if (error.code === "42501") throw new Error("لا تملك صلاحية تنفيذ هذه العملية");
    throw new Error("لم تحفظ العملية راجع البيانات والأرصدة ثم أعد المحاولة بنفس الطلب");
  }
  if (["shift_open", "shift_close", "shift_handover", "shift_accept"].includes(command.operation)) {
    after(async () => { try { await dispatchShiftAlerts(cafe.id); } catch { /* Persisted outbox remains available to the scheduled worker */ } });
  }
  if (command.operation === "sale" && !butcherSale && command.payload.customerPhone) {
    after(async () => { try { await dispatchFinancePosCustomerMessages(cafe.id); } catch { /* Committed customer outbox is retried by the scheduled worker */ } });
  }
  const redeemedRewardId = command.operation === "sale" && typeof command.payload.redeemRewardId === "string" ? command.payload.redeemRewardId : null;
  if (redeemedRewardId && cafe.id === LOCO_CAFE_ID) {
    // Loco only: the brand number hears about a reward spent at the point of sale
    const actor = await getActiveUser(client).catch(() => null);
    const redeemedBy = String(actor?.user_metadata?.full_name ?? "").trim() || "موظف نقطة البيع";
    try { after(() => notifyLocoRewardRedeemed({ cafeId: cafe.id, rewardInstanceId: redeemedRewardId, redeemedBy })); } catch { /* optional notice */ }
  }
  return data as FinanceCommandResult;
}

export async function getBrandFinanceHistory(kind: unknown, offset: unknown, slug?: string): Promise<FinanceHistory> {
  const parsedKind = z.enum(["documents", "journal", "movements"]).parse(kind);
  const parsedOffset = z.number().int().min(0).max(10_000_000).parse(offset);
  const { client, cafe } = await getBrandFinanceContext(slug);
  const { data, error } = await client.rpc("brand_finance_history", { p_cafe_id: cafe.id, p_kind: parsedKind, p_offset: parsedOffset });
  if (error) throw new Error("تعذر تحميل السجل المالي حاول مجددا");
  return data as FinanceHistory;
}
