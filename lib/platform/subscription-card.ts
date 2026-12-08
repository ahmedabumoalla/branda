// What the owner's subscription page knows about card payment. The card's token never reaches this shape.
export type SubscriptionCardState = {
  cafeId: string;
  publishableKey: string;
  testMode: boolean;
  card: {
    brand: string; lastFour: string; expMonth: number | null; expYear: number | null;
    autoRenew: boolean; failureCount: number; lastFailureAt: string | null;
  } | null;
  /** The plans the saved card renews, with what each renewal costs */
  renewals: { subscriptionId: string; planId: string; planName: string; expiresAt: string; durationMonths: number; amount: number }[];
};

/** What the bank's return page reports in the address, turned into the owner's words */
export const CARD_RETURN_MESSAGES: Record<string, { text: string; error: boolean }> = {
  paid: { text: "تم الدفع بالبطاقة وتفعّل اشتراكك", error: false },
  pending: { text: "استلمنا عودتك من صفحة البنك ولم يكتمل تأكيد الدفع بعد اضغط «تحديث حالة الدفع» بعد دقيقة", error: false },
  failed: { text: "لم ينجح الدفع ولم يُخصم منك شيء جرّب مرة أخرى أو استخدم بطاقة أخرى", error: true },
  refunded: { text: "تم الدفع لكن تعذر تفعيل الطلب فأعدنا المبلغ كاملًا إلى بطاقتك أنشئ طلبًا جديدًا", error: true },
  refund: { text: "تم الدفع لكن تعذر تفعيل الطلب وسنعيد المبلغ إلى بطاقتك تواصل معنا إن لم يصلك خلال أيام العمل", error: true },
  unknown: { text: "لم نتعرف على عملية الدفع حدّث الصفحة وتحقق من حالة طلبك", error: true },
  off: { text: "الدفع بالبطاقة غير متاح حاليًا تواصل معنا عبر واتساب", error: true },
};

/** The bank's words on a refused payment, as a short code the return address may carry and the owner's sentence */
export const CARD_FAILURE_REASONS: Record<string, string> = {
  insufficient: "رصيد البطاقة غير كافٍ أو تجاوزت حد الشراء الإلكتروني",
  authentication: "لم يكتمل التحقق من البنك أو انتهت مهلته",
  expired: "البطاقة منتهية الصلاحية",
  declined: "رفض البنك العملية تواصل مع البنك أو استخدم بطاقة أخرى",
  other: "رفض البنك العملية جرّب مرة أخرى أو استخدم بطاقة أخرى",
};

export function cardFailureCode(message: string | null | undefined) {
  const text = String(message ?? "");
  if (/insufficient|exceed|limit/i.test(text)) return "insufficient";
  if (/3-?d|authenticat|otp/i.test(text)) return "authentication";
  if (/expired card|card expired|expiry/i.test(text)) return "expired";
  if (/declin|honou?r|not permitted|restricted|reject|blocked|stolen|lost/i.test(text)) return "declined";
  return "other";
}

export function cardBrandName(brand: string) {
  const value = brand.toLowerCase();
  if (value === "mada") return "مدى";
  if (value === "visa") return "Visa";
  if (value === "master" || value === "mastercard") return "Mastercard";
  if (value === "amex") return "American Express";
  return "بطاقة بنكية";
}
