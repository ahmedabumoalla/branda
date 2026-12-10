import "server-only";

import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { normalizeOwnerPhone } from "@/lib/auth/owner-phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { cashierSessionCookie } from "@/lib/data/cashier";

const CHALLENGE_COOKIE = "barndaksa_staff_otp";
export type CashierOtpResult = { ok: boolean; message: string; retryAfterSeconds?: number; direct?: boolean };
const unregisteredStaffPhone = "هذا الرقم غير مسجل كموظف لدى أي براند مسجل في برندة يجب تسجيل الرقم من إدارة الموظفين ثم إضافة موظف";
const unavailable = (): CashierOtpResult => ({ ok: false, message: "تعذر تسجيل الدخول حاول مجددًا بعد قليل" });
function hash(value: string) {
  return createHmac("sha256", getSupabaseServiceRoleKey()).update(`staff-otp:v1:${value}`).digest("hex");
}
function digits(value: string) {
  return value.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776));
}

type StaffMatch = { id: string; cafe_id: string; full_name: string; phone: string };

/**
 * User's word of 2026-12-10: a staff member registered in a brand's cashier management enters directly without a
 * WhatsApp code when the number matches. The country code never decides the match: the last national digits do,
 * an exact full number wins when two brands share those digits, and a still ambiguous number is refused.
 */
export async function requestCashierOtp(phone: string): Promise<CashierOtpResult> {
  const raw = z.string().max(30).transform(digits).safeParse(phone);
  if (!raw.success) return { ok: false, message: "أدخل رقم جوال صحيحًا" };
  const plain = raw.data.replace(/\D/g, "").replace(/^00/, "");
  if (plain.replace(/^0+/, "").length < 8) return { ok: false, message: "أدخل رقم جوال صحيحًا" };
  const full = normalizeOwnerPhone(raw.data) ?? plain.replace(/^0+/, "");
  const key = full.slice(-9).length >= 9 ? full.slice(-9) : plain.replace(/^0+/, "");
  try {
    const admin = createAdminClient();
    const found = await admin.from("cafe_cashiers")
      .select("id,cafe_id,full_name,phone,cafes!inner(status,deleted_at)")
      .like("phone", `%${key}`).eq("auth_method", "whatsapp_otp").eq("active", true).is("owner_user_id", null)
      .is("cafes.deleted_at", null).in("cafes.status", ["active", "published"]).limit(10);
    if (found.error) return unavailable();
    const rows = (found.data ?? []) as unknown as StaffMatch[];
    const exact = rows.filter(row => row.phone === `+${full}`);
    const staff = exact.length === 1 ? exact[0] : rows.length === 1 ? rows[0] : null;
    if (!staff) {
      return rows.length ? { ok: false, message: "الرقم مسجل لأكثر من موظف اختر دولة الرقم الصحيحة ثم حاول مجددًا" } : { ok: false, message: unregisteredStaffPhone };
    }
    const created = await admin.from("cafe_cashier_sessions")
      .insert({ cashier_id: staff.id, cafe_id: staff.cafe_id }).select("token,expires_at").single();
    if (created.error || !/^[a-f0-9]{48}$/.test(created.data?.token ?? "")) return unavailable();
    const seconds = Math.floor((Date.parse(created.data.expires_at) - Date.now()) / 1000);
    if (!Number.isFinite(seconds) || seconds <= 0) return unavailable();
    await admin.from("cafe_cashiers").update({ last_login_at: new Date().toISOString() }).eq("id", staff.id);
    await admin.from("cafe_cashier_activity_logs").insert({
      cafe_id: staff.cafe_id, cashier_id: staff.id, action_type: "login", target_type: "cashier_session",
      details: { cashierName: staff.full_name, source: "direct_phone" },
    });
    (await cookies()).set(cashierSessionCookie, created.data.token, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: Math.min(seconds, 400 * 24 * 60 * 60),
    });
    return { ok: true, direct: true, message: "تم تسجيل الدخول" };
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
