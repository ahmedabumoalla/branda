import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendTeamNoticeFromPrimary } from "@/lib/whatsapp/green-api";

export async function deliverBrandLinkTeamNotice() {
  const db = createAdminClient();
  const claimed = await db.rpc("claim_brand_whatsapp_link_notice");
  if (claimed.error) throw new Error("brand_link_notice_claim_failed");
  if (!claimed.data) return false;

  const { id, attempt, brandName, phone } = claimed.data as {
    id: string; attempt: string; brandName: string; phone: string;
  };
  const name = brandName.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").trim().slice(0, 180);
  const message = [`ربطت علامة ${name} رقم واتساب بنجاح`, `الرقم المرتبط +${phone}`].join("\n");
  const result = await sendTeamNoticeFromPrimary(message);
  for (let retry = 0; retry < 3; retry++) {
    const ack = await db.rpc("finish_brand_whatsapp_link_notice", { p_id: id, p_attempt: attempt, p_result: result });
    if (!ack.error && ack.data === true) return true;
  }
  throw new Error("brand_link_notice_ack_failed");
}
