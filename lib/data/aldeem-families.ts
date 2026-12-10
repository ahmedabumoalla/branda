import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { normalizeSaudiPhone } from "@/lib/auth/phone-utils";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { greenApiProviderInstanceKey } from "@/lib/whatsapp/green-api";
import type { CounterOptions, CounterReceipt, FamilyAction, FamilyDetail, FamilyOptions, FamilyPortal, FamilyReceiptRow, FamilyReturnRow, FamilyRow, FamilySalesReport, FamilySettlementRow } from "@/lib/aldeem/families";

// Aldeem productive families. Staff calls carry the signed-in session; the database checks the page ticks and warehouse rights.
// The family portal reads only the signed-in account's verified phone; no phone from the browser reaches a read

const SLUG = "khayal-aldeem";
const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)));
const phoneSchema = z.string().trim().max(30).transform(digits).refine(value => /^[+\d\s()-]+$/.test(value)).transform(normalizeSaudiPhone)
  .refine((value): value is string => value !== null, "أدخل رقم جوال سعودي صحيحًا");
const SAME_ANSWER = "إذا كان الرقم مسجلًا لأسرة منتجة لدى الديم فسيصلك رمز الدخول على واتساب";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function failure(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 200) throw new Error(error.message);
  throw new Error(fallback);
}
async function staff() {
  const { client, cafe } = await getBrandFinanceContext(SLUG);
  if (cafe.slug !== SLUG) throw new Error("هذه المساحة خاصة بحساب الديم");
  return { client, cafe: cafe.id };
}
async function read<T>(mode: string, id: string | null = null, filter: Record<string, unknown> = {}) {
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_read", { p_cafe: cafe, p_mode: mode, p_id: id, p_filter: filter });
  failure(error, "تعذر تحميل بيانات الأسر المنتجة");
  return data as T;
}

export const readFamilyList = () => read<FamilyRow[]>("list");
export const readFamilyOptions = () => read<FamilyOptions>("options");
export const readFamilyReceipts = () => read<FamilyReceiptRow[]>("receipts");
export const readFamilySettlements = () => read<FamilySettlementRow[]>("settlements");
export const readFamilyReturns = () => read<FamilyReturnRow[]>("returns");
export async function readFamilyDetail(id: string, from?: string, to?: string) {
  return read<FamilyDetail>("family", z.uuid().parse(id), { from: from ? date.parse(from) : "", to: to ? date.parse(to) : "" });
}
export async function readFamilySales(from: string, to: string) {
  return read<FamilySalesReport>("sales", null, { from: date.parse(from), to: date.parse(to) });
}

const quantity = z.number().positive().max(1_000_000).refine(value => Math.round(value * 1000) === value * 1000, "ثلاث خانات عشرية كحد أقصى");
const short = z.string().trim().max(160);
const payloads: Record<FamilyAction, z.ZodType> = {
  family: z.object({
    id: z.uuid().optional(), revision: z.number().int().positive().optional(), name: z.string().trim().min(2).max(160), active: z.boolean(),
    profile: z.object({ ownerName: short, phone: short, nationalId: short, licenseNumber: short, licenseExpiry: short, city: short, iban: short, bankName: short,
      defaultMode: z.enum(["cash", "after_sale"]), note: z.string().trim().max(1000) }).partial().strict(),
  }).strict(),
  item: z.object({ family: z.uuid(), item: z.uuid().optional(), name: z.string().trim().max(150).optional(), barcode: z.string().trim().max(64).optional(), unit: z.string().trim().max(30).optional(),
    flavor: z.string().trim().max(100).optional(), cost: z.number().min(0).max(1_000_000).optional(), price: z.number().min(0).max(1_000_000).optional() }).strict(),
  item_update: z.object({ family: z.uuid(), item: z.uuid(), name: z.string().trim().min(2).max(150), barcode: z.string().trim().max(64).optional(), unit: z.string().trim().max(30).optional(),
    flavor: z.string().trim().max(100).optional(), cost: z.number().min(0).max(1_000_000).optional(), price: z.number().min(0).max(1_000_000).optional() }).strict(),
  delete_family: z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict(),
  unlink: z.object({ family: z.uuid(), item: z.uuid() }).strict(),
  receive: z.object({ family: z.uuid(), warehouse: z.uuid(), mode: z.enum(["cash", "after_sale"]), note: z.string().max(1000).optional(),
    lines: z.array(z.object({ item: z.uuid(), quantity, cost: z.number().min(0).max(1_000_000) }).strict()).min(1).max(100) }).strict(),
  return: z.object({ family: z.uuid(), warehouse: z.uuid(), reason: z.string().trim().min(2).max(500), lines: z.array(z.object({ item: z.uuid(), quantity }).strict()).min(1).max(100) }).strict(),
  settle: z.object({ family: z.uuid(), amount: z.number().positive().max(100_000_000), note: z.string().max(1000).optional() }).strict(),
  pay: z.object({ id: z.uuid(), revision: z.number().int().positive(), account: z.uuid() }).strict(),
  cancel_settlement: z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict(),
  reverse_payment: z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict(),
};
export async function writeFamily(request: string, action: FamilyAction, payload: unknown) {
  const schema = payloads[action];
  if (!schema) throw new Error("إجراء غير صالح");
  const parsed = schema.parse(payload);
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_write", { p_cafe: cafe, p_request: z.uuid().parse(request), p_action: action, p: parsed });
  failure(error, "تعذر حفظ العملية");
  return data as string;
}

// ── Counter receipts: the cashier records quantities, an approver turns them into the family receipt (2026-12-05) ──
export async function readCounterOptions() {
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_counter_options", { p_cafe: cafe });
  failure(error, "تعذر تحميل الأسر المنتجة");
  return data as CounterOptions;
}
export async function recordCounterReceipt(request: string, payload: unknown) {
  const parsed = z.object({ family: z.uuid(), warehouse: z.uuid(), note: z.string().trim().max(1000).optional(),
    lines: z.array(z.object({ item: z.uuid(), quantity }).strict()).min(1).max(100) }).strict().parse(payload);
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_counter_receive", { p_cafe: cafe, p_request: z.uuid().parse(request), p: parsed });
  failure(error, "تعذر تسجيل الاستلام");
  return data as string;
}
export async function readCounterReceipts(status: "pending" | "approved" | "rejected") {
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_counter_list", { p_cafe: cafe, p_status: z.enum(["pending", "approved", "rejected"]).parse(status) });
  failure(error, "تعذر تحميل استلامات الكاشير");
  return data as CounterReceipt[];
}
export async function decideCounterReceipt(request: string, id: string, decision: "approve" | "reject", payload: unknown) {
  const parsed = decision === "approve"
    ? z.object({ mode: z.enum(["cash", "after_sale"]), note: z.string().max(1000).optional(),
        lines: z.array(z.object({ item: z.uuid(), quantity, cost: z.number().min(0).max(1_000_000) }).strict()).min(1).max(100) }).strict().parse(payload)
    : z.object({ reason: z.string().trim().min(2).max(500) }).strict().parse(payload);
  const { client, cafe } = await staff();
  const { data, error } = await client.rpc("aldeem_family_counter_decide", { p_cafe: cafe, p_request: z.uuid().parse(request), p_id: z.uuid().parse(id), p_decision: decision, p: parsed });
  failure(error, "تعذر حفظ القرار");
  return data as string;
}

// ── Family portal ──────────────────────────────────────────────────────────────────────────────────────────
/** Step one: a code only to a phone registered to an active Aldeem family; every phone gets the same answer */
export async function requestFamilyCode(input: string) {
  const parsed = phoneSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "أدخل رقم جوال سعودي صحيحًا" };
  const phone = parsed.data;
  if (process.env.PHONE_OTP_ENABLED?.trim().toLowerCase() !== "true" || process.env.WHATSAPP_PROVIDER?.trim().toLowerCase() !== "green_api") {
    return { ok: false as const, message: "الدخول برمز واتساب غير متاح مؤقتًا حاول لاحقًا" };
  }
  const admin = createAdminClient();
  const requestHeaders = await headers();
  const ip = process.env.VERCEL ? requestHeaders.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : "local";
  const ipHash = createHmac("sha256", getSupabaseServiceRoleKey()).update(`aldeem-family-otp:v1:ip:${ip || "unknown"}`).digest("hex");
  const configured = Number.parseInt(process.env.PHONE_OTP_MAX_UNIQUE_RECIPIENTS_PER_DAY ?? "", 10);
  const admission = await admin.rpc("begin_aldeem_family_otp_request", {
    p_phone_normalized: phone, p_provider_instance: greenApiProviderInstanceKey(), p_ip_hash: ipHash,
    p_global_daily_limit: Number.isFinite(configured) && configured > 0 ? configured : 20,
  });
  if (admission.error) return { ok: false as const, message: "تعذر طلب الرمز حاول بعد قليل" };
  const row = Array.isArray(admission.data) ? admission.data[0] : admission.data;
  if (!row || !["created", "unavailable"].includes(row.result)) {
    return { ok: false as const, message: row?.result === "cooldown" ? "انتظر دقيقة قبل طلب رمز جديد" : "بلغت حد طلب الرموز حاول لاحقًا" };
  }
  if (row.result === "created") {
    const supabase = await createClient();
    try {
      let sent = await supabase.auth.signInWithOtp({ phone: `+${phone}`, options: { shouldCreateUser: false } });
      if (sent.error) {
        // An admitted family without a Branda sign-in yet: a phone-only account marked as an Aldeem family, then the code
        const created = await admin.auth.admin.createUser({
          phone: `+${phone}`, phone_confirm: true, password: randomBytes(32).toString("base64url"), app_metadata: { aldeem_family: true },
        });
        if (created.error) throw new Error("Family code not sent");
        sent = await supabase.auth.signInWithOtp({ phone: `+${phone}`, options: { shouldCreateUser: false } });
        if (sent.error) throw new Error("Family code not sent");
      }
      await admin.rpc("complete_aldeem_family_otp_request", { p_request_id: row.request_id, p_accepted: true });
    } catch {
      try { await admin.rpc("complete_aldeem_family_otp_request", { p_request_id: row.request_id, p_accepted: false }); } catch { /* keep the same answer */ }
      return { ok: false as const, message: "تعذر إرسال الرمز انتظر دقيقة ثم حاول مجددًا" };
    }
  }
  return { ok: true as const, message: SAME_ANSWER };
}

/** Step two: the code signs in; the account is marked as an Aldeem family only after the code proves the phone */
export async function verifyFamilyCode(input: string, code: string) {
  const parsed = phoneSchema.safeParse(input);
  const token = digits(String(code ?? "")).replace(/\D/g, "");
  if (!parsed.success || !/^\d{6}$/.test(token)) return { ok: false as const, message: "تحقق من الرقم والرمز" };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ phone: `+${parsed.data}`, token, type: "sms" });
  if (error || !data.user) return { ok: false as const, message: "الرمز غير صحيح أو انتهت صلاحيته اطلب رمزًا جديدًا" };
  if (data.user.app_metadata?.aldeem_family !== true) {
    const admin = createAdminClient();
    const updated = await admin.auth.admin.updateUserById(data.user.id, { app_metadata: { ...(data.user.app_metadata ?? {}), aldeem_family: true } });
    if (updated.error) { await supabase.auth.signOut(); return { ok: false as const, message: "تعذر تجهيز صفحتك حاول مجددًا" }; }
  }
  const check = await supabase.rpc("aldeem_family_portal");
  if (check.error) { await supabase.auth.signOut(); return { ok: false as const, message: "لا توجد أسرة منتجة فعالة بهذا الرقم في الديم" }; }
  return { ok: true as const, redirectTo: "/aldeem/family" };
}

export async function readFamilyPortal(from?: string, to?: string): Promise<FamilyPortal | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_family_portal", { p_from: from ? date.parse(from) : null, p_to: to ? date.parse(to) : null });
  if (error || !data) return null;
  return data as FamilyPortal;
}
export async function readFamilyPortalPeriod(from: string, to: string): Promise<FamilyPortal> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_family_portal", { p_from: date.parse(from), p_to: date.parse(to) });
  failure(error, "تعذر تحميل المبيعات");
  return data as FamilyPortal;
}
export async function signOutFamily() {
  const supabase = await createClient();
  await supabase.auth.signOut();
}
