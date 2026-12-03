"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { normalizeLoyaltyDigits } from "@/lib/loyalty/read-identifier";
import { actionResult } from "@/lib/platform/action-result";
import type { PosCheckoutDirectories, PosDirectoryChange, PosDirectorySnapshot } from "@/lib/aldeem/pos-directories";

const directoryRow = z.object({
  id: z.uuid(), name: z.string().trim().min(1).max(120),
  branchId: z.uuid().nullable(), active: z.boolean(), revision: z.number().int().nonnegative(),
}).strict();
const customerRow = z.object({
  id: z.uuid(), revision: z.string().min(1).max(200), groupId: z.uuid().nullable(),
  taxNumber: z.string().trim().max(64), legalName: z.string().trim().max(150),
  street: z.string().trim().max(200), city: z.string().trim().max(100),
}).strict();
const changeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("group"), input: directoryRow }).strict(),
  z.object({ action: z.literal("company"), input: directoryRow.extend({ phone: z.string().trim().max(25), pointIds: z.array(z.uuid()) }) }).strict(),
  z.object({ action: z.literal("customer"), input: customerRow }).strict(),
]);

async function context(ownerOnly: boolean) {
  const ctx = await getBrandFinanceContext("khayal-aldeem");
  if (ctx.cafe.slug !== "khayal-aldeem" || (ownerOnly && ctx.cafe.role !== "owner"))
    throw new Error("لا تملك صلاحية الوصول إلى إعدادات نقاط بيع الديم");
  return ctx;
}
function check(error: { code?: string; message?: string } | null, fallback: string) {
  if (!error) return;
  if (error.code === "40001") throw new Error("تغيرت البيانات منذ فتح الصفحة حدّث القائمة وراجع التغييرات");
  if (error.code === "42501") throw new Error("لا تملك صلاحية الوصول إلى هذه البيانات");
  if (error.message && /[\u0600-\u06ff]/.test(error.message) && error.message.length <= 300) throw new Error(error.message);
  throw new Error(fallback);
}

export async function readAldeemPosDirectories(search = "", partyId: string | null = null) {
  return actionResult(async (): Promise<PosDirectorySnapshot> => {
    if (typeof search !== "string" || search.length > 100 || (partyId !== null && !z.uuid().safeParse(partyId).success))
      throw new Error("راجع بيانات البحث عن العميل");
    const { cafe, client } = await context(true);
    const { data, error } = await client.rpc("aldeem_pos_directories_read", { p_cafe: cafe.id, p_search: normalizeLoyaltyDigits(search.trim()), p_party: partyId });
    check(error, "تعذر تحميل بيانات نقاط البيع");
    if (!data || !Array.isArray(data.customers) || !Array.isArray(data.branches) || !Array.isArray(data.points) || !Array.isArray(data.groups) || !Array.isArray(data.companies))
      throw new Error("تعذر تحميل بيانات نقاط البيع");
    return data as PosDirectorySnapshot;
  }, "تعذر تحميل بيانات نقاط البيع");
}

export async function saveAldeemPosDirectory(change: PosDirectoryChange, requestId: string) {
  return actionResult(async () => {
    const parsed = changeSchema.safeParse(change);
    if (!parsed.success || !z.uuid().safeParse(requestId).success) throw new Error("راجع الحقول المطلوبة قبل الحفظ");
    const { client, cafe } = await context(true);
    const { data, error } = await client.rpc("aldeem_pos_directories_save", {
      p_cafe: cafe.id, p_action: parsed.data.action, p_input: parsed.data.input, p_request: requestId,
    });
    check(error, "تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات");
    if (data?.id !== parsed.data.input.id || data.revision == null) throw new Error("تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات");
    return { id: parsed.data.input.id };
  }, "تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات");
}

export async function readAldeemPosCheckoutDirectories(pointId: string, partyId: string | null = null) {
  return actionResult(async (): Promise<PosCheckoutDirectories> => {
    if (!z.uuid().safeParse(pointId).success || (partyId !== null && !z.uuid().safeParse(partyId).success))
      throw new Error("تعذر تحديد نقطة البيع أو العميل");
    const { cafe, client } = await context(false);
    const { data, error } = await client.rpc("aldeem_pos_directories_checkout", { p_cafe: cafe.id, p_point: pointId, p_party: partyId });
    check(error, "تعذر تحميل خيارات تسليم الفاتورة وبيانات المشتري");
    if (!data || typeof data.revision !== "string" || !Array.isArray(data.companies) || (partyId && data.customer?.id !== partyId))
      throw new Error("تعذر تأكيد بيانات المشتري وخيارات التسليم");
    return data as PosCheckoutDirectories;
  }, "تعذر تحميل خيارات تسليم الفاتورة وبيانات المشتري");
}
