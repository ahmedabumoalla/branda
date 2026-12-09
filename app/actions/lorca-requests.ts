"use server";

import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";
import { getSupabaseServiceRoleKey } from "@/lib/barndaksa/env";
import { getLorcaServices } from "@/lib/lorca/services";
import { getStandaloneMenu } from "@/lib/data/standalone-menu";
import { createAdminClient } from "@/lib/supabase/admin";

const inputSchema = z.object({
  id: z.uuid(), kind: z.enum(["booking", "consultation"]), name: z.string().trim().min(2).max(90),
  phone: z.string().trim().max(32), date: z.iso.date().nullable(), notes: z.string().trim().max(1000),
  serviceId: z.uuid().optional(), branchSlug: z.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
  website: z.literal(""),
}).strict();

function internationalPhone(raw: string) {
  const digits = raw.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/[\s()-]/g, "");
  if (/^(?:05\d{8}|0[234679]\d{7})$/.test(digits)) return "+971" + digits.slice(1);
  if (/^5\d{8}$/.test(digits)) return "+971" + digits;
  const phone = /^(?:00|971)/.test(digits) ? "+" + digits.replace(/^00/, "") : digits;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

export async function submitLorcaRequest(input: z.infer<typeof inputSchema>) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "راجع الاسم ورقم التواصل وبيانات الطلب" };
  const { id, kind, name, date, serviceId, branchSlug } = parsed.data;
  const phone = internationalPhone(parsed.data.phone);
  if (!phone) return { ok: false, message: "أدخل رقمًا إماراتيًا أو رقمًا دوليًا مع مفتاح الدولة" };
  try {
    let notes = parsed.data.notes;
    if (serviceId) {
      const menu = await getStandaloneMenu("brand-4e6abe01b815", false, branchSlug);
      const services = menu ? await getLorcaServices(menu) : [];
      const service = services.find(item => item.id === serviceId);
      if (!service) return { ok: false, message: "الخدمة المختارة غير متاحة الآن حدّث الصفحة واختر خدمة أخرى" };
      notes = ["الخدمة المطلوبة " + service.name, notes].filter(Boolean).join("\n");
      if (notes.length > 1000) return { ok: false, message: "اختصر تفاصيل الطلب ثم أعد الإرسال" };
    }
    const h = await headers();
    const address = process.env.VERCEL === "1" ? h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown" : "local";
    const addressHash = createHmac("sha256", getSupabaseServiceRoleKey()).update("lorca:requests:" + address).digest("hex");
    const { error } = await createAdminClient().rpc("submit_lorca_project_request", {
      p_id: id, p_kind: kind, p_name: name, p_phone: phone, p_date: date, p_notes: notes, p_address_hash: addressHash,
    });
    if (!error) return { ok: true, message: "وصل طلبك إلى فريق لوركا وسيتواصل معك على الرقم المسجل" };
    if (error.code === "P0429") return { ok: false, message: "وصلت للحد المؤقت للطلبات حاول لاحقًا" };
    if (error.code === "22023") return { ok: false, message: "راجع بيانات الطلب وتأكد من تاريخ الموعد المفضل" };
  } catch {
    // A retry with the same request id is safe if the first response was lost.
  }
  return { ok: false, message: "تعذر إرسال الطلب الآن حاول مرة أخرى" };
}
