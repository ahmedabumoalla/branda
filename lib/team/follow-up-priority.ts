const DAY_MS = 86_400_000;

export function daysSince(value: string | null, now: number) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? Math.max(0, Math.floor((now - time) / DAY_MS)) : null;
}

export function remainingTrialDays(end: string | null, now: number) {
  const time = end ? Date.parse(end) : NaN;
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - now) / DAY_MS)) : null;
}

type Signals = { cards: number | null; trialDaysRemaining: number | null; idleDays: number | null; ageDays: number | null };

function trialBand(days: number | null) {
  if (days === null || days === 0) return 0;
  if (days <= 3) return 3;
  if (days <= 7) return 2;
  return days <= 14 ? 1 : 0;
}

export function contactPriority(row: Signals) {
  const hasCards = (row.cards ?? 0) > 0;
  const band = trialBand(row.trialDaysRemaining);
  const quiet = row.idleDays ?? row.ageDays ?? 0;
  const priorityLabel = hasCards && band >= 2 ? "عاجلة" : hasCards || band >= 2 ? "عالية" : quiet >= 7 || band ? "متوسطة" : "عادية";
  const factors = [hasCards ? "لديه بطاقات ولاء" : row.cards === 0 ? "لم يصدر بطاقات ولاء" : ""];
  if (band) factors.push("التجربة تقترب من نهايتها");
  if (row.idleDays !== null && row.idleDays >= 7) factors.push("مضى أسبوع أو أكثر على آخر نشاط");
  else if (row.idleDays === null && (row.ageDays ?? 0) >= 7) factors.push("لم يُرصد نشاط منذ إنشاء الحساب");
  return { priorityLabel, priorityReason: factors.filter(Boolean).join(" · ") };
}

export function compareTeamPriority(a: Signals & { id: string }, b: Signals & { id: string }) {
  const aBand = trialBand(a.trialDaysRemaining), bBand = trialBand(b.trialDaysRemaining);
  return Number((b.cards ?? 0) > 0) - Number((a.cards ?? 0) > 0)
    || bBand - aBand
    || (aBand ? (a.trialDaysRemaining ?? 0) - (b.trialDaysRemaining ?? 0) : 0)
    || (b.idleDays ?? b.ageDays ?? 0) - (a.idleDays ?? a.ageDays ?? 0)
    || (b.ageDays ?? 0) - (a.ageDays ?? 0)
    || (b.cards ?? 0) - (a.cards ?? 0)
    || a.id.localeCompare(b.id);
}
