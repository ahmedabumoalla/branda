"use server";

import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";

/** Weekdays on which stamps are allowed, 0 Sunday to 6 Saturday. null means every day. Every brand since 2026-12-07 */
export async function getStampDaysSettings(days: number[] | null = null, revision: number | null = null) {
  try {
    const cafe = await requireOwnerCafeContext();
    if (cafe.staff) return { ok: false as const, message: "هذا الإعداد غير متاح لهذا الحساب" };
    if (revision !== null && (!Number.isSafeInteger(revision) || revision < 0)) return { ok: false as const, message: "حدّث الصفحة ثم أعد الحفظ" };
    if (days !== null && (!Array.isArray(days) || days.length > 7 || days.some(day => !Number.isInteger(day) || day < 0 || day > 6))) {
      return { ok: false as const, message: "اختر أيام الأسبوع المسموح فيها بالختم" };
    }
    const client = await createClient();
    const { data, error } = await client.rpc("loyalty_stamp_days_settings", { p_cafe: cafe.id, p_days: revision === null ? null : days ?? [], p_revision: revision });
    if (error || !data) return { ok: false as const, message: error?.code === "40001" ? "تغيّر الإعداد من جلسة أخرى حدّث الصفحة قبل الحفظ" : "تعذر الوصول إلى إعداد أيام الختم" };
    return { ok: true as const, days: (data.days as number[] | null) ?? null, revision: data.revision as number };
  } catch {
    return { ok: false as const, message: "تعذر الوصول إلى إعداد أيام الختم" };
  }
}
