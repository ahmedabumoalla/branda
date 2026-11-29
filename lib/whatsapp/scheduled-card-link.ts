import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { getGreenApiCustomerPlatformSenders, isGreenApiBackupOnly, isGreenApiCustomerSenderReady, isGreenApiPlatformSender, postScheduledCardLink } from "@/lib/whatsapp/green-api";
import { FAWASEL_CAFE_ID, LOCO_CAFE_ID } from "@/lib/whatsapp/brand-connection-types";
import { NOTIFICATION_SENDER_PHONE, selectNotificationSender } from "@/lib/whatsapp/notification-sender";

export { fawaselRewardNotice } from "@/lib/whatsapp/green-api";
export const serviceRatingQuestion = "كيف تقيّم الخدمة من 1 إلى 5؟ رد على هذه الرسالة برقم";
const riyadhHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hourCycle: "h23" });
export function cardLinkSenderAt(time: Date) {
  return Number(riyadhHour.format(time)) < 12 ? "primary" : "notifications";
}

type Outcome = { status: "queued" | "unknown" | "rejected" | "deferred" | "skipped"; providerMessageId?: string };
export async function dispatchScheduledCardLink(admin: ReturnType<typeof createAdminClient>, source: "stamp" | "hospital" | "pos" | "fawasel_reward" | "fawasel_reward_google_checked",
  id: string, token: string, input: { phone: string; message: string }, cafeId?: string): Promise<Outcome> {
  if (process.env.BRANDA_PLATFORM_CARD_LINKS !== "on" || isGreenApiBackupOnly()) return { status: "deferred" };
  const rewardOnly = source === "fawasel_reward" || source === "fawasel_reward_google_checked";
  if ((cafeId === FAWASEL_CAFE_ID) !== rewardOnly) return { status: "skipped" };
  const privateOnly = cafeId === LOCO_CAFE_ID;
  let lane: string;
  let sender;
  if (privateOnly) {
    const { selectLocoLoyaltySender } = await import("@/lib/whatsapp/customer-routing");
    const linked = await selectLocoLoyaltySender(cafeId, true);
    if (!linked || isGreenApiPlatformSender(linked) || linked.expectedPhone === NOTIFICATION_SENDER_PHONE ||
        linked.expectedPhone === "966508424401") return { status: "deferred" };
    sender = linked;
    lane = `loco:${linked.generation}`;
  } else {
    lane = cardLinkSenderAt(new Date());
    sender = lane === "primary" ? getGreenApiCustomerPlatformSenders().primary : await selectNotificationSender();
    if (!sender || (lane === "primary" && !await isGreenApiCustomerSenderReady(sender))) return { status: "deferred" };
  }
  // Only the winning worker can POST. PostgreSQL allows four seconds for the permit to reach the worker.
  const started = performance.now();
  const { data, error } = await admin.rpc("reserve_scheduled_card_link", {
    p_source: source, p_id: id, p_token: token, p_lane: lane, p_phone: input.phone,
  });
  if (error) throw new Error("card_link_reservation_unavailable");
  if (data === "skip") return { status: "skipped" };
  if (data !== "ready" || performance.now() - started >= 4000 || (!privateOnly && cardLinkSenderAt(new Date()) !== lane)) return { status: "deferred" };
  try { return await postScheduledCardLink(sender, input, rewardOnly); }
  catch { return { status: "unknown" }; }
}
