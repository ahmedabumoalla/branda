import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBrandCustomerWhatsAppCredentials } from "@/lib/data/brand-whatsapp";
import { getGreenApiMarketingAccount, sendGreenApiMarketingMessage } from "@/lib/whatsapp/green-api-marketing";
import { normalizeInternationalPhone } from "@/lib/auth/brand-phone";
import { couponCardPath } from "@/lib/coupons/config";

/**
 * WhatsApp messages about coupon orders (user's word of 2026-12-06): only from the brand's own linked number and only
 * while the brand's switch is on. The owner hears of each new order, and the customer hears the owner's or cashier's
 * answer. Branda's own numbers never send these. One send per event and no retry after an uncertain send.
 */
const ORIGIN = "https://barndaksa.com";
const coupons = (count: number) => count === 1 ? "كوبون واحد" : count === 2 ? "كوبونان" : `${count} كوبونات`;
const couponsEn = (count: number) => count === 1 ? "1 coupon" : `${count} coupons`;

export async function couponWhatsAppOn(cafeId: string): Promise<boolean> {
  const { data } = await createAdminClient().rpc("coupon_whatsapp_orders", { p_cafe: cafeId });
  return data === true;
}

/** The brand's own number, linked and still the phone it was verified as; null when there is none */
export async function couponBrandSender(cafeId: string) {
  const linked = await getBrandCustomerWhatsAppCredentials(cafeId, false, "card_link").catch(() => null);
  if (!linked) return null;
  const account = await getGreenApiMarketingAccount(linked).catch(() => null);
  return account?.phone === linked.expectedPhone ? linked : null;
}

/** A new order from a card reaches the owner's WhatsApp */
export async function sendCouponOrderToOwner(cafeId: string, order: { customerName: string; itemName: string; cost: number }) {
  if (!await couponWhatsAppOn(cafeId)) return "off";
  const sender = await couponBrandSender(cafeId);
  if (!sender) return "not_linked";
  const { data } = await createAdminClient().from("cafe_settings").select("owner_phone").eq("cafe_id", cafeId).maybeSingle();
  const raw = String((data as { owner_phone?: unknown } | null)?.owner_phone ?? "");
  const phone = (raw.trim().startsWith("+") || /^00/.test(raw.trim()) ? raw.replace(/\D/g, "").replace(/^00/, "") : normalizeInternationalPhone(raw)?.replace(/\D/g, "")) ?? "";
  if (!/^[1-9]\d{6,14}$/.test(phone)) return "no_owner_phone";
  const message = [
    `طلب كوبون جديد 🔔`, `${order.customerName} يطلب «${order.itemName}» · ${coupons(order.cost)}`, "",
    `New coupon order: ${order.customerName} asks for «${order.itemName}» · ${couponsEn(order.cost)}`, "",
    `${ORIGIN}/dashboard/offers?view=coupons`,
  ].join("\n");
  await sendGreenApiMarketingMessage(sender, { phone, message });
  return "sent";
}

type Notice = { status: string; itemName: string; cost: number; source: string; customerName: string; customerPhone: string | null;
  available: number; cardCode: string; token: string; whatsapp: boolean };

/** The owner's or cashier's answer to a card order reaches the customer's WhatsApp */
export async function sendCouponReplyToCustomer(cafeId: string, redemptionId: string) {
  const { data } = await createAdminClient().rpc("coupon_request_notice", { p_cafe: cafeId, p_redemption: redemptionId });
  const notice = data as Notice | null;
  if (!notice || notice.source !== "remote" || !notice.whatsapp || !["confirmed", "rejected"].includes(notice.status)) return "skip";
  const phone = String(notice.customerPhone ?? "").replace(/\D/g, "");
  if (!/^[1-9]\d{6,14}$/.test(phone)) return "no_phone";
  const sender = await couponBrandSender(cafeId);
  if (!sender) return "not_linked";
  const link = `${ORIGIN}${couponCardPath(notice.cardCode, notice.token)}`;
  const message = (notice.status === "confirmed" ? [
    `أهلًا ${notice.customerName}، قبلنا طلبك «${notice.itemName}» ✅`, `خُصم ${coupons(notice.cost)} وباقي لك ${notice.available}`, "",
    `Hi ${notice.customerName}, your order «${notice.itemName}» is accepted ✅`, `${couponsEn(notice.cost)} taken, ${notice.available} left`,
  ] : [
    `أهلًا ${notice.customerName}، نعتذر ما قدرنا نجهز طلبك «${notice.itemName}» هالمرة`, `ما خُصم شي من كوبوناتك`, "",
    `Hi ${notice.customerName}, sorry, we couldn't prepare «${notice.itemName}» this time`, `No coupon was taken`,
  ]).concat(["", link]).join("\n");
  await sendGreenApiMarketingMessage(sender, { phone, message });
  return "sent";
}
