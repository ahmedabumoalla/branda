import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { getGreenApiCustomerPlatformSenders, isGreenApiBackupOnly, isGreenApiCustomerSenderReady, isGreenApiPlatformSender, postScheduledCardLink } from "@/lib/whatsapp/green-api";
import { ATHEER_SPA_CAFE_ID, FAWASEL_CAFE_ID, LOCO_CAFE_ID } from "@/lib/whatsapp/brand-connection-types";
import { NOTIFICATION_SENDER_PHONE, selectNotificationSender } from "@/lib/whatsapp/notification-sender";

export { fawaselRewardNotice } from "@/lib/whatsapp/green-api";
export const serviceRatingQuestion = "كيف تقيّم الخدمة من 1 إلى 5؟ رد على هذه الرسالة برقم";
const riyadhHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hourCycle: "h23" });
export function cardLinkSenderAt(time: Date) {
  return Number(riyadhHour.format(time)) < 12 ? "primary" : "notifications";
}

/** `limited`: the brand or the sending number reached its limit on Branda's numbers and the database already closed the job. */
type Outcome = { status: "queued" | "unknown" | "rejected" | "deferred" | "skipped"; providerMessageId?: string; limited?: true };
export async function cardLinksRequirePrivateSender(admin: ReturnType<typeof createAdminClient>, cafeId: string) {
  if (cafeId === LOCO_CAFE_ID) return true;
  try {
    const { data, error } = await admin.rpc("card_links_require_private_sender", { p_cafe: cafeId });
    return !error && typeof data === "boolean" ? data : null;
  } catch { return null; }
}

export async function dispatchScheduledCardLink(admin: ReturnType<typeof createAdminClient>, source: "stamp" | "hospital" | "pos" | "fawasel_reward" | "fawasel_reward_google_checked",
  id: string, token: string, input: { phone: string; message: string }, cafeId: string): Promise<Outcome> {
  if (process.env.BRANDA_PLATFORM_CARD_LINKS !== "on" || isGreenApiBackupOnly()) return { status: "deferred" };
  const rewardOnly = source === "fawasel_reward" || source === "fawasel_reward_google_checked";
  if ((cafeId === FAWASEL_CAFE_ID) !== rewardOnly) return { status: "skipped" };
  const privateOnly = await cardLinksRequirePrivateSender(admin, cafeId);
  if (privateOnly === null) return { status: "deferred" };
  const atheerNotifications = source === "stamp" && cafeId === ATHEER_SPA_CAFE_ID;
  if (atheerNotifications && privateOnly) return { status: "deferred" };
  let lane: string;
  let sender;
  if (privateOnly) {
    const { selectVerifiedBrandWhatsAppSender } = await import("@/lib/whatsapp/customer-routing");
    const linked = await selectVerifiedBrandWhatsAppSender(cafeId, "card_link");
    if (!linked || isGreenApiPlatformSender(linked) || linked.expectedPhone === NOTIFICATION_SENDER_PHONE ||
        linked.expectedPhone === "966508424401" || linked.expectedPhone === "966508333556") return { status: "deferred" };
    sender = linked;
    lane = `brand:${linked.generation}:${linked.expectedPhone}`;
  } else {
    lane = atheerNotifications ? "notifications" : cardLinkSenderAt(new Date());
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
  // User's word of 2026-12-01: every brand has a daily limit on the card messages that leave from Branda's own
  // numbers, so one busy brand cannot get the number restricted. Each of the two numbers also has a total for its
  // half of the day and for any one hour, because a limit for each brand does not bound the number's own total.
  // The permit counts and decides (migrations 20261201020000 and 20261201030000); a brand that sends from its
  // own linked number is not counted and not limited.
  if (data === "limit") return { status: "skipped", limited: true };
  if (data !== "ready" || performance.now() - started >= 4000 ||
      (!privateOnly && !atheerNotifications && cardLinkSenderAt(new Date()) !== lane)) return { status: "deferred" };
  try { return await postScheduledCardLink(sender, input, rewardOnly); }
  catch { return { status: "unknown" }; }
}
