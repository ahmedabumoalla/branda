import type { PublicLoyaltyLanguage } from "./public-language";

export type IssuedStampMilestone = {
  percent: number;
  status: "available" | "redeemed" | "expired" | "cancelled";
};

export function stampMilestoneCopy(
  setting: { stamp: number; percent: number } | null | undefined,
  issued: IssuedStampMilestone | undefined,
  language: PublicLoyaltyLanguage = "ar",
) {
  if (!setting) return null;
  const en = language === "en";
  const percent = issued?.percent ?? setting.percent;
  if (language === "tr") {
    const label = `%${percent} indirim`;
    const states = { available: "Kullanıma hazır", redeemed: "Bu dönemde kullanıldı", expired: "Süresi doldu", cancelled: "İptal edildi" };
    const status = issued ? states[issued.status] : `Her dönemin ${setting.stamp}. damgasında`;
    return { label, status, summary: `${label} · ${status}` };
  }
  const label = en ? `${percent}% off` : `خصم ${percent}٪`;
  const states = en
    ? { available: "Ready to use", redeemed: "Used this cycle", expired: "Expired", cancelled: "Cancelled" }
    : { available: "متاح للاستخدام", redeemed: "استُخدم في هذه الدورة", expired: "انتهت الصلاحية", cancelled: "أُلغي الخصم" };
  const status = issued ? states[issued.status] : en ? `At stamp ${setting.stamp} each cycle` : `عند الختم رقم ${setting.stamp} من كل دورة`;
  return { label, status, summary: `${label} · ${status}` };
}
