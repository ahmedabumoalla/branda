"use server";

import { after } from "next/server";
import { enqueueOwnerPrivateNotice } from "@/lib/data/loyalty-customers";
import { dispatchPrivateNotice } from "@/lib/wallet";

export async function sendPrivateWalletNotice(input: { customerId: string; cardId: string; requestId: string; title: string; body: string }) {
  try {
    const job = await enqueueOwnerPrivateNotice(input);
    if (!job) return { ok: false, message: "لا توجد محفظة متاحة لإرسال إشعار إلى هذه البطاقة" };
    after(async () => {
      try { await dispatchPrivateNotice(job.cafeId, job.cardId, job.jobId); }
      catch { console.warn("[private-wallet-notice] deferred"); }
    });
    return { ok: true, message: "تم تسجيل الإشعار للإرسال إلى محفظة هذا العميل" };
  } catch { return { ok: false, message: "تعذر تأكيد الإرسال أعد المحاولة" }; }
}
