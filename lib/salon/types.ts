import type { AccountCurrencyCode } from "@/lib/currency/account-currency";

export const bookingStatuses = ["pending", "proposed", "confirmed", "rejected", "in_service", "completed", "cancelled"] as const;
export type BookingStatus = typeof bookingStatuses[number];
export type SalonBooking = {
  id: string; customerName: string; phone: string; status: BookingStatus; version: number;
  currencyCode?: AccountCurrencyCode;
  requestedStart: string; scheduledStart: string | null; proposedStart: string | null;
  service: { name?: string; price?: number | null; durationMinutes?: number | null; agreedPrice?: number; priceRevision?: number; items?: { id: string; name: string; price: number | null }[] }; createdAt: string;
  calledAt: string | null; completedAt: string | null; rating: number | null; review: string;
};
export type SalonMode = "owner" | "staff";
export type SalonCommand = "confirm" | "reject" | "propose" | "call" | "complete";
export type SalonFilter = { status?: "all" | "active" | "reviews" | BookingStatus; date?: string; page?: number; booking?: string };
export type SalonPage = { bookings: SalonBooking[]; total: number; page: number; clock?: SalonClock };
export type SalonAnnouncement = { id: string; title: string; description: string; active: boolean; service_id: string | null };
export const bookingLabels: Record<BookingStatus, string> = { pending: "بانتظار رد الصالون", proposed: "بانتظار موافقة العميل", confirmed: "مؤكد", rejected: "مرفوض", in_service: "تم النداء", completed: "اكتملت الخدمة", cancelled: "ملغي" };
/** The salon's own clock: its country's time zone, the name shown beside times, and whether booking updates reach the customer on WhatsApp. */
export type SalonClock = { timeZone: string; label: string; whatsapp: boolean };
const RIYADH = "Asia/Riyadh";
const SALON_ZONES: Record<string, [string, string]> = {
  SA: [RIYADH, "السعودية"], IQ: ["Asia/Baghdad", "بغداد"], AE: ["Asia/Dubai", "الإمارات"], OM: ["Asia/Muscat", "عُمان"], KW: ["Asia/Kuwait", "الكويت"],
  QA: ["Asia/Qatar", "قطر"], BH: ["Asia/Bahrain", "البحرين"], YE: ["Asia/Aden", "اليمن"], JO: ["Asia/Amman", "الأردن"], SY: ["Asia/Damascus", "سوريا"],
  LB: ["Asia/Beirut", "لبنان"], PS: ["Asia/Hebron", "فلسطين"], EG: ["Africa/Cairo", "مصر"], SD: ["Africa/Khartoum", "السودان"], LY: ["Africa/Tripoli", "ليبيا"],
  TN: ["Africa/Tunis", "تونس"], DZ: ["Africa/Algiers", "الجزائر"], MA: ["Africa/Casablanca", "المغرب"], TR: ["Europe/Istanbul", "تركيا"], GE: ["Asia/Tbilisi", "جورجيا"],
  DE: ["Europe/Berlin", "ألمانيا"], NO: ["Europe/Oslo", "النرويج"], NL: ["Europe/Amsterdam", "هولندا"], GB: ["Europe/London", "بريطانيا"], SE: ["Europe/Stockholm", "السويد"],
  DK: ["Europe/Copenhagen", "الدنمارك"], FR: ["Europe/Paris", "فرنسا"], BE: ["Europe/Brussels", "بلجيكا"],
};
export function salonClock(country: string | null | undefined, whatsapp = false): SalonClock {
  const [timeZone, label] = SALON_ZONES[String(country ?? "").toUpperCase()] ?? SALON_ZONES.SA;
  return { timeZone, label, whatsapp };
}
export const defaultSalonClock: SalonClock = salonClock("SA");
export function salonZoneNote(clock: SalonClock) { return `جميع الأوقات بتوقيت ${clock.label}`; }
export function salonTime(value: string | null, timeZone = RIYADH) {
  return value ? new Intl.DateTimeFormat("ar-SA", { timeZone, dateStyle: "medium", timeStyle: "short", calendar: "gregory" }).format(new Date(value)) : "لم يحدد";
}
/** The wall time of an instant in the salon's zone, as a date-time input value (YYYY-MM-DDTHH:MM). */
export function salonLocalInput(at: number, timeZone = RIYADH) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(at)).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function wallClock(value: string) {
  const [y, m, d, h, mi] = value.split(/[-T:]/).map(Number);
  return Date.UTC(y, m - 1, d, h, mi);
}
/** All appointment inputs and displays use the salon's local time. */
export function salonInputTime(value: string, timeZone = RIYADH) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("حدد تاريخ الموعد ووقته");
  const wall = wallClock(value);
  if (!Number.isFinite(wall)) throw new Error("الموعد غير صحيح");
  // Two passes settle the zone's offset, also across a daylight saving change
  let at = wall - (wallClock(salonLocalInput(wall, timeZone)) - wall);
  at = wall - (wallClock(salonLocalInput(at, timeZone)) - at);
  if (salonLocalInput(at, timeZone) !== value) throw new Error("الموعد غير صحيح");
  return new Date(at).toISOString();
}
export function salonToday(date = new Date(), timeZone = RIYADH) { return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }
