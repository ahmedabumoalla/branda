import { currencyText, type AccountCurrency } from "@/lib/currency/account-currency";
export const POINTS_CAFE_ID = "2e08901c-5aac-4bec-8c97-a135058e508b";

export type PointsMilestone = { points: number; reward: string };
export type PointsCredit = { valueSar: number; minPoints: number; maxPoints: number };
export type PointsProgram = {
  mode: "stamps" | "points";
  rateSar: number;
  rateQuantity: number;
  milestones: PointsMilestone[];
  credit?: PointsCredit;
};

export const defaultPointsProgram: PointsProgram = {
  mode: "stamps", rateSar: 1, rateQuantity: 1, milestones: [],
};

export function readPointsProgram(row: {
  points_mode?: unknown;
  points_rate_sar?: unknown;
  points_rate_quantity?: unknown;
  points_milestones?: unknown;
  points_credit?: unknown;
}): PointsProgram {
  const credit = row.points_credit as PointsCredit | null | undefined;
  return {
    ...(credit ? { credit: { valueSar: Number(credit.valueSar), minPoints: Number(credit.minPoints), maxPoints: Number(credit.maxPoints) } } : {}),
    mode: row.points_mode === "points" ? "points" : "stamps",
    rateSar: Number(row.points_rate_sar ?? 1),
    rateQuantity: Number(row.points_rate_quantity ?? 1),
    milestones: Array.isArray(row.points_milestones)
      ? row.points_milestones.map(({ points, reward }) => ({ points: Number(points), reward: String(reward) }))
      : [],
  };
}

/** currency: the brand's own; left out, the text reads in riyals as before. */
export function pointsCreditValue(credit: PointsCredit, balance: number, language: "ar" | "en" | "tr" = "ar", currency?: AccountCurrency) {
  const unitHalalas = Math.round(credit.valueSar * 100);
  if (!Number.isSafeInteger(unitHalalas) || unitHalalas < 1 || !Number.isSafeInteger(balance)) return "—";
  const halalas = BigInt(unitHalalas) * BigInt(balance);
  const whole = (halalas / BigInt(100)).toLocaleString(language);
  const cents = Number(halalas % BigInt(100));
  const fraction = cents ? new Intl.NumberFormat(language, { minimumFractionDigits: 2 }).format(cents / 100).slice(1) : "";
  const text = whole + fraction + (language !== "ar" ? " SAR" : " ريال");
  return currency ? currencyText(text, currency) : text;
}

export function pointsCreditTerms(credit: PointsCredit, language: "ar" | "en" | "tr" = "ar", currency?: AccountCurrency) {
  const value = pointsCreditValue(credit, 1, language, currency);
  if (language === "tr") return `Her puan ${value} değerindedir. Fatura başına ${credit.minPoints} ile ${credit.maxPoints} arasında puan kullanabilirsiniz`;
  return language === "en"
    ? `Each point is worth ${value}. Redeem ${credit.minPoints} to ${credit.maxPoints} points per invoice`
    : `قيمة النقطة ${value} ويمكن صرف ${credit.minPoints} إلى ${credit.maxPoints} نقطة لكل فاتورة`;
}
