"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { getOwnerFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { createClient } from "@/lib/supabase/server";

const discountSchema = z.object({
  stamp: z.number().int().min(1).max(99),
  percent: z.number().int().min(1).max(100),
}).nullable();

export async function saveStampMilestone(input: z.infer<typeof discountSchema>) {
  const [cafe, features] = await Promise.all([requireOwnerCafeContext(), getOwnerFeatureCodes()]);
  if ((cafe.role !== "owner" && cafe.role !== "platform_admin") || !featureCodesAllow(features, "loyalty")) {
    return { ok: false as const, message: "يتطلب تعديل الخصم حساب مالك العلامة وصلاحية الولاء" };
  }
  const discount = discountSchema.safeParse(input);
  if (!discount.success) {
    return { ok: false as const, message: "تحقق من رقم الختم ونسبة الخصم" };
  }
  const { error } = await (await createClient()).rpc("set_stamp_milestone", {
    p_cafe: cafe.id,
    p_stamp: discount.data?.stamp ?? null,
    p_percent: discount.data?.percent ?? null,
  });
  if (error) {
    if (error.code === "42501") return { ok: false as const, message: "يتطلب تعديل الخصم حساب مالك العلامة وصلاحية الولاء" };
    if (error.code === "P0002") return { ok: false as const, message: "احفظ إعدادات بطاقة الأختام أولًا ثم فعّل الخصم" };
    if (error.code === "23514" || error.code === "22023") {
      return { ok: false as const, message: "تحقق من تفعيل نظام الأختام واختر ختمًا قبل المكافأة النهائية ونسبة خصم بين ١٪ و١٠٠٪" };
    }
    return { ok: false as const, message: "تعذر حفظ الخصم تحقق من إعدادات بطاقة الأختام وحاول مرة أخرى" };
  }
  revalidatePath("/dashboard/loyalty");
  revalidatePath("/loyalty/[slug]", "page");
  return { ok: true as const };
}
