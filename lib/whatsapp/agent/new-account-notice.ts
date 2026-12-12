import "server-only";
import { BRANDA_NOTIFICATIONS_TEAM_CHAT_ID } from "@/lib/whatsapp/green-api";
import { sendFromPrimary } from "@/lib/whatsapp/agent/primary";

/** User's word of 2026-12-12: every new account is announced from the notifications number to the second team phone */
export async function tellNewAccount(brandName: string, ownerPhone: string | null | undefined, by: string) {
  const phone = String(ownerPhone ?? "").replace(/\D/g, "");
  const message = ["حساب جديد في برندة ✅", `البراند: ${brandName.trim() || "بدون اسم"}`, phone ? `جوال المالك: +${phone}` : "", `انشأ من: ${by}`].filter(Boolean).join("\n");
  return sendFromPrimary(BRANDA_NOTIFICATIONS_TEAM_CHAT_ID, message, "notifications").catch(() => null);
}
