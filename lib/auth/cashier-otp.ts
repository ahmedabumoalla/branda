import "server-only";

import { createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { normalizeOwnerPhone } from "@/lib/auth/owner-phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendGreenApiCustomerMessage, sendGreenApiCashierOtp } from "@/lib/whatsapp/green-api";
import { selectBrandOtpSender } from "@/lib/whatsapp/customer-routing";
import { MERAM_CAFE_ID } from "@/lib/commerce/meram-profile";
import { cashierSessionCookie } from "@/lib/data/cashier";

const CHALLENGE_COOKIE = "barndaksa_staff_otp";
// User's word of 2026-12-10: these registered staff numbers enter without a WhatsApp code
// They still pass every database eligibility check of begin_staff_otp and verify_staff_otp
const DIRECT_LOGIN_PHONES = new Set<string>(["971544444855"]);
export type CashierOtpResult = { ok: boolean; message: string; retryAfterSeconds?: number; direct?: boolean };
const unregisteredStaffPhone = "هذا الرقم غير مسجل كموظف لدى أي براند مسجل في برندة يجب تسجيل الرقم من إدارة الموظفين ثم إضافة موظف";
const unavailable = (): CashierOtpResult => ({ ok: false, message: "تعذر إرسال رمز واتساب حاول مجددًا بعد قليل" });
function hash(value: string) {
  return createHmac("sha256", getSupabaseServiceRoleKey()).update(`staff-otp:v1:${value}`).digest("hex");
}
function digits(value: string) {
  return value.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776));
}

export async function requestCashierOtp(phone: string): Promise<CashierOtpResult> {
  const parsed = z.string().max(30).transform(digits).transform(value => normalizeOwnerPhone(value)).refine(Boolean).safeParse(phone);
  if (!parsed.success) return { ok: false, message: "أدخل رقم جوال صحيحًا مع مفتاح الدولة" };
  try {
    const admin = createAdminClient();
    // Direct numbers skip the code and its attempt counter but must still be an active registered staff member of an active brand
    if (DIRECT_LOGIN_PHONES.has(parsed.data!)) {
      const staff = await admin.from("cafe_cashiers")
        .select("id,cafe_id,full_name,cafes!inner(status,deleted_at)")
        .eq("phone", `+${parsed.data}`).eq("auth_method", "whatsapp_otp").eq("active", true).is("owner_user_id", null)
        .is("cafes.deleted_at", null).in("cafes.status", ["active", "published"]).maybeSingle();
      if (staff.error) return unavailable();
      if (!staff.data) return { ok: false, message: unregisteredStaffPhone };
      const created = await admin.from("cafe_cashier_sessions")
        .insert({ cashier_id: staff.data.id, cafe_id: staff.data.cafe_id }).select("token,expires_at").single();
      if (created.error || !/^[a-f0-9]{48}$/.test(created.data?.token ?? "")) return unavailable();
      const seconds = Math.floor((Date.parse(created.data.expires_at) - Date.now()) / 1000);
      if (!Number.isFinite(seconds) || seconds <= 0) return unavailable();
      await admin.from("cafe_cashiers").update({ last_login_at: new Date().toISOString() }).eq("id", staff.data.id);
      await admin.from("cafe_cashier_activity_logs").insert({
        cafe_id: staff.data.cafe_id, cashier_id: staff.data.id, action_type: "login", target_type: "cashier_session",
        details: { cashierName: staff.data.full_name, source: "direct_phone" },
      });
      (await cookies()).set(cashierSessionCookie, created.data.token, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: Math.min(seconds, 400 * 24 * 60 * 60),
      });
      return { ok: true, direct: true, message: "تم تسجيل الدخول" };
    }
    const id = randomUUID(), secret = randomBytes(32).toString("hex");
    const sessionHash = hash(`session:${id}:${secret}`);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const requestHeaders = await headers();
    const ip = process.env.VERCEL ? requestHeaders.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : "local";
    const started = await admin.rpc("begin_staff_otp", {
      p_id: id, p_phone: `+${parsed.data}`, p_phone_hash: hash(`phone:${parsed.data}`),
      p_ip_hash: hash(`ip:${ip || "unknown"}`), p_session_hash: sessionHash, p_code_hash: hash(`code:${id}:${code}`),
    });
    if (started.error) return unavailable();
    if (!started.data?.ok) return { ok: false, message: "انتظر قليلًا قبل طلب رمز آخر أو حاول لاحقًا إذا بلغت حد المحاولات", retryAfterSeconds: 60 };
    // User's word of 2026-12-05: a number no brand registered as staff is told so, and where the owner adds it
    if (!started.data.brandName) return { ok: false, message: unregisteredStaffPhone };
    const cafeId = z.uuid().parse(started.data.cafeId);
    if (cafeId === MERAM_CAFE_ID) {
      const sender = await selectBrandOtpSender(cafeId);
      if (!sender) return unavailable();
      const result = await sendGreenApiCustomerMessage(sender, {
        phone: parsed.data!,
        message: `رمز التحقق لعلامة ميرام: ${code}\nصالح لمدة 5 دقائق\nلا تشارك الرمز مع أي شخص\nإذا لم تطلبه فتجاهل الرسالة`,
      }, 25_000, "otp");
      if (result.status !== "queued") return unavailable();
    } else {
      await sendGreenApiCashierOtp({ phoneNormalized: parsed.data!, brandName: String(started.data.brandName), code, role: "staff" });
    }
    const marked = await admin.rpc("mark_staff_otp_sent", { p_id: id, p_session_hash: sessionHash });
    if (marked.error || marked.data !== true) return unavailable();
    (await cookies()).set(CHALLENGE_COOKIE, `${id}.${secret}`, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 10 * 60,
    });
    return { ok: true, message: "أرسلنا رمز التحقق على واتساب وهو صالح لخمس دقائق", retryAfterSeconds: 60 };
  } catch { return unavailable(); }
}

export async function verifyCashierOtp(code: string): Promise<CashierOtpResult> {
  const parsed = z.string().max(6).transform(digits).refine(value => /^\d{6}$/.test(value)).safeParse(code);
  if (!parsed.success) return { ok: false, message: "أدخل رمز التحقق المكوّن من ستة أرقام" };
  try {
    const store = await cookies();
    const [id, secret, extra] = (store.get(CHALLENGE_COOKIE)?.value ?? "").split(".");
    if (extra !== undefined || !z.string().uuid().safeParse(id).success || !/^[a-f0-9]{64}$/.test(secret ?? "")) {
      return { ok: false, message: "اطلب رمز تحقق جديدًا" };
    }
    const result = await createAdminClient().rpc("verify_staff_otp", {
      p_id: id, p_session_hash: hash(`session:${id}:${secret}`), p_code_hash: hash(`code:${id}:${parsed.data}`),
    });
    const session = result.data;
    if (result.error || !session?.ok || !/^[a-f0-9]{48}$/.test(session.token ?? "")) {
      return { ok: false, message: "الرمز غير صحيح أو منتهي اطلب رمزًا جديدًا عند الحاجة" };
    }
    const seconds = Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000);
    if (!Number.isFinite(seconds) || seconds <= 0) return { ok: false, message: "اطلب رمز تحقق جديدًا" };
    store.set(cashierSessionCookie, session.token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: Math.min(seconds, 400 * 24 * 60 * 60),
    });
    store.delete(CHALLENGE_COOKIE);
    return { ok: true, message: "تم تسجيل الدخول" };
  } catch { return { ok: false, message: "تعذر بدء جلسة نقطة التشغيل حاول مجددًا" }; }
}
