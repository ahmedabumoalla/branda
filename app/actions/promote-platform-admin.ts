"use server";

import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function promotePlatformAdminAction(input: string) {
  const actor = await requirePlatformAdmin();
  const parsed = z.string().trim().max(254).email().toLowerCase().safeParse(input);
  if (!parsed.success) return "أدخل بريدًا إلكترونيًا صحيحًا";

  const email = parsed.data;
  const db = await createClient();
  // Escape LIKE metacharacters in valid addresses before the case-insensitive lookup.
  const literal = email.replace(/[\\%_]/g, "\\$&");
  const profile = await db.from("profiles").select("id,email,role,status")
    .ilike("email", literal).maybeSingle();
  if (profile.error) return "تعذر تحديد حساب واحد بهذا البريد";
  const target = profile.data;
  if (!target || target.email?.toLowerCase() !== email) return "لم يُعثر على حساب بهذا البريد";
  if (target.status !== "active") return "الحساب غير نشط";

  // Profiles can carry a contact address different from the verified sign-in identity.
  const identity = await createAdminClient().auth.admin.getUserById(target.id);
  const user = identity.data.user;
  if (identity.error || !user || user.email?.toLowerCase() !== email || !user.email_confirmed_at) {
    return "تعذر التحقق من بريد تسجيل الدخول المؤكد لهذا الحساب";
  }
  if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return "الحساب موقوف";
  if (target.role === "platform_admin") return "الحساب مدير منصة بالفعل";
  if (target.role !== "customer") return "الترقية متاحة للحسابات بصلاحية عميل";

  // Use the signed-in administrator's client so RLS and the role guard apply at write time.
  const result = await db.from("profiles").update({ role: "platform_admin" })
    .eq("id", target.id).eq("email", target.email).eq("status", "active").eq("role", "customer")
    .select("id,role").maybeSingle();
  if (result.error || result.data?.id !== target.id || result.data?.role !== "platform_admin") {
    return "تعذر إتمام الترقية تحقق من حالة الحساب وصلاحيتك";
  }
  console.info("platform_admin_granted", { actorId: actor.id, targetId: target.id });
  return "تمت ترقية الحساب إلى مدير المنصة";
}
