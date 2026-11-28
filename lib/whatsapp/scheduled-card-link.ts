import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { getGreenApiCustomerPlatformSenders, isGreenApiBackupOnly, isGreenApiCustomerSenderReady, postScheduledCardLink } from "@/lib/whatsapp/green-api";
import { selectNotificationSender } from "@/lib/whatsapp/notification-sender";

export const serviceRatingQuestion = "كيف تقيّم الخدمة من 1 إلى 5؟ رد على هذه الرسالة برقم";
const riyadhHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", hourCycle: "h23" });
export function cardLinkSenderAt(time: Date) {
  return Number(riyadhHour.format(time)) < 12 ? "primary" : "notifications";
}

type Outcome = { status: "queued" | "unknown" | "rejected" | "deferred" | "skipped"; providerMessageId?: string };
export async function dispatchScheduledCardLink(admin: ReturnType<typeof createAdminClient>, source: "stamp" | "hospital" | "pos",
  id: string, token: string, input: { phone: string; message: string }): Promise<Outcome> {
  if (process.env.BRANDA_PLATFORM_CARD_LINKS !== "on" || isGreenApiBackupOnly()) return { status: "deferred" };
  const lane = cardLinkSenderAt(new Date());
  const sender = lane === "primary" ? getGreenApiCustomerPlatformSenders().primary : await selectNotificationSender();
  if (!sender || (lane === "primary" && !await isGreenApiCustomerSenderReady(sender))) return { status: "deferred" };
  // Only the winning worker can POST. PostgreSQL allows four seconds for the permit to reach the worker.
  const started = performance.now();
  const { data, error } = await admin.rpc("reserve_scheduled_card_link", {
    p_source: source, p_id: id, p_token: token, p_lane: lane, p_phone: input.phone,
  });
  if (error) throw new Error("card_link_reservation_unavailable");
  if (data === "skip") return { status: "skipped" };
  if (data !== "ready" || performance.now() - started >= 4000 || cardLinkSenderAt(new Date()) !== lane) return { status: "deferred" };
  try { return await postScheduledCardLink(sender, input); }
  catch { return { status: "unknown" }; }
}
