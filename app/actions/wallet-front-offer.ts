"use server";

import { revalidatePath } from "next/cache";
import { requireOwnerCafeContext } from "@/lib/data/cafes";
import { createClient } from "@/lib/supabase/server";

export async function saveWalletFrontOffer(input: string) {
  if (typeof input !== "string" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input) || [...input.trim()].length > 48) {
    return { ok: false as const, message: "اكتب العرض في سطر واحد بحد أقصى ٤٨ حرفًا" };
  }
  const offer = input.trim();
  if (offer && !/[\p{L}\p{N}\p{P}\p{S}]/u.test(offer)) return { ok: false as const, message: "اكتب نصًا ظاهرًا للعرض" };
  try {
    const cafe = await requireOwnerCafeContext();
    if (cafe.role !== "owner" && cafe.role !== "platform_admin") return { ok: false as const, message: "يتطلب تعديل العرض صلاحية مالك العلامة" };
    const { data, error } = await (await createClient()).rpc("save_wallet_front_offer", { p_cafe: cafe.id, p_offer: offer });
    if (error || data !== offer) return { ok: false as const, message: "تعذر حفظ عرض البطاقة حاول مرة أخرى" };
    revalidatePath("/dashboard/loyalty");
    return { ok: true as const, offer };
  } catch {
    return { ok: false as const, message: "تعذر حفظ عرض البطاقة حاول مرة أخرى" };
  }
}
