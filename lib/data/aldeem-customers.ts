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
import type { AldeemCustomerInvoice, AldeemCustomerInvoices, AldeemCustomerLedger, AldeemCustomerPortal, AldeemPointsTrail } from "@/lib/aldeem/customer-portal";

// Aldeem customer page: sign-in with a WhatsApp code (migration 20261203140000_aldeem_customer_portal). The database decides who
// is a customer and reads only the signed-in account's verified phone; this file never passes a phone to a read.

const SLUG = "khayal-aldeem";
const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)));
const phoneSchema = z.string().trim().max(30).transform(digits).refine(value => /^[+\d\s()-]+$/.test(value)).transform(normalizeSaudiPhone)
  .refine((value): value is string => value !== null, "أدخل رقم جوال سعودي صحيحًا");
const SAME_ANSWER = "إذا كان الرقم مسجلًا لدى الديم فسيصلك رمز الدخول على واتساب";

function failure(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 200) throw new Error(error.message);
  throw new Error(fallback);
}

/** Step one: a code only to a phone the database admits as an Aldeem customer; every phone gets the same answer */
export async function requestCustomerCode(input: string) {
  const parsed = phoneSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: "أدخل رقم جوال سعودي صحيحًا" };
  const phone = parsed.data;
  if (process.env.PHONE_OTP_ENABLED?.trim().toLowerCase() !== "true" || process.env.WHATSAPP_PROVIDER?.trim().toLowerCase() !== "green_api") {
    return { ok: false as const, message: "الدخول برمز واتساب غير متاح مؤقتًا حاول لاحقًا" };
  }
  const admin = createAdminClient();
  const requestHeaders = await headers();
  const ip = process.env.VERCEL ? requestHeaders.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : "local";
  const ipHash = createHmac("sha256", getSupabaseServiceRoleKey()).update(`aldeem-customer-otp:v1:ip:${ip || "unknown"}`).digest("hex");
  const configured = Number.parseInt(process.env.PHONE_OTP_MAX_UNIQUE_RECIPIENTS_PER_DAY ?? "", 10);
  const admission = await admin.rpc("begin_aldeem_customer_otp_request", {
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
        // An admitted customer without a Branda sign-in yet: create a phone-only account marked as an Aldeem customer, then send
        const created = await admin.auth.admin.createUser({
          phone: `+${phone}`, phone_confirm: true, password: randomBytes(32).toString("base64url"), app_metadata: { aldeem_customer: true },
        });
        if (created.error) throw new Error("Customer code not sent");
        sent = await supabase.auth.signInWithOtp({ phone: `+${phone}`, options: { shouldCreateUser: false } });
        if (sent.error) throw new Error("Customer code not sent");
      }
      await admin.rpc("complete_aldeem_customer_otp_request", { p_request_id: row.request_id, p_accepted: true });
    } catch {
      try { await admin.rpc("complete_aldeem_customer_otp_request", { p_request_id: row.request_id, p_accepted: false }); } catch { /* keep the same answer */ }
      return { ok: false as const, message: "تعذر إرسال الرمز انتظر دقيقة ثم حاول مجددًا" };
    }
  }
  return { ok: true as const, message: SAME_ANSWER };
}

/** Step two: the code signs in; the account is marked as an Aldeem customer only after the code proves the phone */
export async function verifyCustomerCode(input: string, code: string) {
  const parsed = phoneSchema.safeParse(input);
  const token = digits(String(code ?? "")).replace(/\D/g, "");
  if (!parsed.success || !/^\d{6}$/.test(token)) return { ok: false as const, message: "تحقق من الرقم والرمز" };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ phone: `+${parsed.data}`, token, type: "sms" });
  if (error || !data.user) return { ok: false as const, message: "الرمز غير صحيح أو انتهت صلاحيته اطلب رمزًا جديدًا" };
  if (data.user.app_metadata?.aldeem_customer !== true) {
    const admin = createAdminClient();
    const updated = await admin.auth.admin.updateUserById(data.user.id, { app_metadata: { ...(data.user.app_metadata ?? {}), aldeem_customer: true } });
    if (updated.error) { await supabase.auth.signOut(); return { ok: false as const, message: "تعذر تجهيز صفحتك حاول مجددًا" }; }
  }
  const check = await supabase.rpc("aldeem_customer_portal");
  if (check.error) { await supabase.auth.signOut(); return { ok: false as const, message: "لا توجد صفحة عميل لهذا الرقم في الديم" }; }
  return { ok: true as const, redirectTo: "/aldeem/account" };
}

export async function readCustomerPortal(): Promise<AldeemCustomerPortal | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_customer_portal");
  if (error || !data) return null;
  return data as AldeemCustomerPortal;
}
export async function readCustomerLedger(offset: number): Promise<AldeemCustomerLedger> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_customer_points_ledger", { p_offset: z.number().int().min(0).max(100000).parse(offset) });
  failure(error, "تعذر تحميل حركة النقاط");
  return data as AldeemCustomerLedger;
}
export async function readCustomerInvoices(offset: number): Promise<AldeemCustomerInvoices> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_customer_invoices", { p_offset: z.number().int().min(0).max(100000).parse(offset) });
  failure(error, "تعذر تحميل الفواتير");
  return data as AldeemCustomerInvoices;
}
export async function readCustomerInvoice(id: string): Promise<AldeemCustomerInvoice> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_customer_invoice", { p_document: z.uuid().parse(id) });
  failure(error, "تعذر فتح الفاتورة");
  return data as AldeemCustomerInvoice;
}
export async function signOutCustomer() {
  const supabase = await createClient();
  await supabase.auth.signOut();
}

/** Owner and staff with the franchise settlements or customer points page: points earned, redeemed and their flow between branches */
export async function readPointsTrail(from: string, to: string): Promise<AldeemPointsTrail> {
  const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const { client, cafe } = await getBrandFinanceContext(SLUG);
  if (cafe.slug !== SLUG) throw new Error("هذا التقرير خاص بحساب الديم");
  const { data, error } = await client.rpc("aldeem_points_trail", { p_from: date.parse(from), p_to: date.parse(to) });
  failure(error, "تعذر تحميل مسار النقاط");
  return data as AldeemPointsTrail;
}
