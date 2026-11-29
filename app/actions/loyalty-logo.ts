"use server";

import { assertOwnerServiceEnabled } from "@/lib/data/owner-service-access";
import { prepareLoyaltyLogo } from "@/lib/cafe/prepare-loyalty-logo";

/**
 * Returns the failure as a value: a thrown error reaches the owner in production as an
 * unreadable React message instead of the Arabic reason.
 */
export async function prepareLoyaltyLogoAction(form: FormData, scope: "settings" | "loyalty" = "settings") {
  if (scope !== "settings" && scope !== "loyalty") throw new Error("خدمة غير متاحة");
  await assertOwnerServiceEnabled(scope);
  const file = form.get("file");
  if (!(file instanceof File) || file.size > 10 * 1024 * 1024) return { ok: false as const, message: "اختر صورة شعار لا تتجاوز 10 ميجابايت" };
  try {
    return { ok: true as const, ...(await prepareLoyaltyLogo(new Uint8Array(await file.arrayBuffer()))) };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error && error.message ? error.message : "تعذر تجهيز الشعار جرّب صورة أخرى" };
  }
}
