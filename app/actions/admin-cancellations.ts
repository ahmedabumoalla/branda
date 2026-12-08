"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { approveCancellation, getAdminCancellations, rejectCancellation } from "@/lib/data/admin-cancellations";
import { actionResult } from "@/lib/platform/action-result";

export async function fetchCancellationsAction(input: unknown) {
  return actionResult(() => getAdminCancellations(input), "تعذر تحميل الطلبات حاول مجددًا");
}

export async function decideCancellationAction(input: unknown) {
  return actionResult(async () => {
    const { id, decision, note } = z.object({
      id: z.string().uuid(),
      decision: z.enum(["approve", "reject"]),
      note: z.string().trim().max(1000).default(""),
    }).parse(input);
    const result = decision === "approve" ? { kind: "approve" as const, ...(await approveCancellation(id)) } : { kind: "reject" as const, ...(await rejectCancellation(id, note)) };
    revalidatePath("/admin/subscription-cancellations");
    revalidatePath("/admin/cafes");
    revalidatePath("/dashboard", "layout");
    return result;
  }, "تعذر تنفيذ القرار حدّث القائمة وتحقق من حالة الطلب");
}
