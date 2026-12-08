/** «الخصومات»: one percentage per brand, on every menu product or only on hospital orders placed through the menu */
export type MenuDiscount = { percent: number; scope: "all" | "hospital" };

export function parseMenuDiscount(value: unknown): MenuDiscount | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { percent?: unknown; scope?: unknown };
  const percent = Number(row.percent);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) return null;
  return { percent, scope: row.scope === "hospital" ? "hospital" : "all" };
}

/** The discounted value, rounded to halalas the way the database rounds the discount */
export function discounted(amount: number, percent: number) {
  const cents = Math.round(amount * 100);
  return (cents - Math.round(cents * percent / 100)) / 100;
}

export function discountAmount(amount: number, percent: number) {
  return Math.round(Math.round(amount * 100) * percent / 100) / 100;
}
