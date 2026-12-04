/** One row of public.agent_brand_monitor_rows() / admin_brand_monitor(). */
export type BrandMonitorRow = {
  id: string; name: string; slug: string; category: string | null; status: string; country: string | null; createdAt: string;
  ownerPhone: string | null; ownerName: string | null; hasLogo: boolean; signupPending: boolean;
  delivery: string | null; deliveredAt: string | null; selfSignup: boolean;
  ownerLastLogin: string | null; cashierLastLogin: string | null; staff: number; loyaltyEnabled: boolean; rewardSet: boolean;
  cards: number; newCards24: number; stamps24: number; redeems24: number; stamps7: number; orders24: number;
  lastActivity: string | null; lastUsage: string | null;
  subStatus: string | null; subStarted: string | null; subExpires: string | null; plan: string | null;
  outreachAttempts: number; outreachLast: string | null; outreachOptedOut: boolean; outreachHold: string | null;
};

export type BrandHealth = "active" | "warm" | "idle" | "new" | "pending" | "undelivered" | "expired" | "stopped";

export type BrandAssessment = {
  health: BrandHealth;
  label: string;
  reasons: string[];
  expiringDays: number | null;
  active24: boolean;
  idle72: boolean;
};

const HOUR = 3_600_000;
const ago = (value: string | null, now: number) => (value ? now - Date.parse(value) : Infinity);

export function isTestBrand(row: Pick<BrandMonitorRow, "name" | "slug">) {
  return /(تجرب|(^|[\s_-])(test|demo)([\s_-]|$))/i.test(row.name) || /(^|[-_])(test|demo|dev)([-_]|$)/i.test(row.slug)
    || ["test-cafe", "mens-barbershop-dev", "khayal-aldeem"].includes(row.slug);
}

/** Why a brand works or not, read from its own records. */
export function assessBrand(row: BrandMonitorRow, now = Date.now()): BrandAssessment {
  const usage = ago(row.lastUsage, now);
  const active24 = row.stamps24 + row.redeems24 + row.newCards24 + row.orders24 > 0 || usage <= 24 * HOUR;
  const age = ago(row.createdAt, now);
  // Brands older than the handoff records have no delivery row: only a recorded, unfinished handoff counts.
  const delivered = row.delivery === null || row.delivery === "sent" || row.selfSignup || Boolean(row.deliveredAt);
  const expiresIn = row.subExpires ? Date.parse(row.subExpires) - now : null;
  const expired = row.subStatus === "expired" || row.subStatus === "cancelled" || (expiresIn !== null && expiresIn <= 0);
  const expiringDays = expiresIn !== null && expiresIn > 0 && expiresIn <= 7 * 24 * HOUR ? Math.ceil(expiresIn / (24 * HOUR)) : null;

  const reasons: string[] = [];
  if (!row.ownerLastLogin) reasons.push("المالك ما دخل حسابه أبداً");
  else if (ago(row.ownerLastLogin, now) > 7 * 24 * HOUR) reasons.push("المالك ما دخل حسابه من أكثر من أسبوع");
  if (!row.hasLogo) reasons.push("بدون شعار");
  if (!row.loyaltyEnabled) reasons.push("الولاء غير مفعّل");
  else if (!row.rewardSet) reasons.push("ما ضبط المكافأة");
  if (row.staff === 0 && !row.cashierLastLogin) reasons.push("ما أضاف موظفًا ولا فتح صفحة الموظف");
  if (row.cards === 0) reasons.push("ما عنده عملاء ولاء");
  else if (usage > 72 * HOUR) reasons.push("ما سجل أختام من أكثر من ٣ أيام");

  let health: BrandHealth;
  let label: string;
  if (row.status !== "active" && row.status !== "published") { health = "stopped"; label = "موقوفة"; }
  else if (row.signupPending) { health = "pending"; label = "بانتظار التفعيل"; }
  else if (!delivered && !active24) { health = "undelivered"; label = "رسالة الدخول ما وصلت"; }
  else if (expired) { health = "expired"; label = "الاشتراك منتهي"; }
  else if (active24) { health = "active"; label = "نشطة اليوم"; }
  else if (usage <= 72 * HOUR) { health = "warm"; label = "نشاط خلال ٣ أيام"; }
  else if (age <= 72 * HOUR) { health = "new"; label = "جديدة"; }
  else { health = "idle"; label = "خاملة"; }

  return { health, label, reasons: health === "active" ? [] : reasons, expiringDays, active24, idle72: health === "idle" };
}
