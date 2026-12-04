export const ownerCompanionGuides = {
  setup: {
    url: "https://barndaksa.com/guides/owner-loyalty-setup-20261118.mp4",
    filename: "branda-loyalty-account-setup.mp4",
    caption: "١ من ٣ — إعداد حساب الولاء\nيوضح هذا المقطع كيف تجهز حسابك وبطاقة الولاء من لوحة التحكم\nإذا احتجت مساعدة في أي خطوة رد علينا هنا",
  },
  cashier: {
    url: "https://barndaksa.com/guides/cashier-loyalty-20261118.mp4",
    filename: "branda-loyalty-cashier.mp4",
    caption: "٢ من ٣ — كيف يستخدم الموظف نظام الولاء\nأضف الموظف أولًا من إدارة الموظفين في لوحة التحكم ثم يفتح رابط دخول الموظفين الخاص به\nيوضح هذا المقطع كيف يقرأ بطاقة العميل أو يدخل رقم جواله ويسجل له ختمًا وكيف يصرف المكافأة",
  },
  customer: {
    url: "https://barndaksa.com/guides/customer-loyalty-card-20261119.mp4",
    filename: "branda-customer-loyalty-card.mp4",
    caption: "٣ من ٣ — كيف يحمل العميل بطاقة الولاء\nشارك العميل رابط التسجيل أو باركود الولاء الخاص بعلامتك\nيوضح هذا المقطع خطوات التسجيل وتحميل البطاقة في محفظة الجوال ثم عرضها للموظف لتسجيل الأختام",
  },
} as const;
export type OwnerCompanionGuide = keyof typeof ownerCompanionGuides;

/**
 * User's word of 2026-12-01, after the primary number was restricted: an owner no longer receives the three
 * tutorials as three video messages. One text message carries one link to the page that plays all three,
 * and it leaves with the first of the three queued jobs; the other two send nothing.
 */
export const OWNER_GUIDES_LINK = "https://barndaksa.com/guides";
/** Recorded for the two jobs that send nothing, where a provider's message id would be. */
export const OWNER_GUIDE_IN_LINK = "included-in-guides-link";

/**
 * User's word of 2026-12-02 («أوقف الثلاثة كلها»), after the primary number was logged out a second time, four
 * minutes after it was linked again, when one card link and three of these messages had left to people who had
 * not written: the tutorials message does not leave at all. The setup job sends nothing as well and is recorded
 * with this marker, so the queue empties and nothing flushes when a number is linked again. Owners find the
 * tutorials in their dashboard and on the public page, and the agent gives the link to an owner who writes.
 * Do not bring the message back without the user's word: it leaves only when `next.config.ts` declares
 * `BRANDA_OWNER_GUIDES_MESSAGE: "on"`.
 */
export const OWNER_GUIDE_NOT_SENT = "not-sent-tutorials-stopped";
export function ownerGuidesMessageStopped(): boolean {
  return process.env.BRANDA_OWNER_GUIDES_MESSAGE?.trim() !== "on";
}

const ARABIC_CALLING_CODES = ["966", "971", "973", "965", "968", "974", "967", "962", "970", "961", "963", "964", "20", "249", "218", "216", "213", "212", "222", "252", "253", "269"];

/** The one message: the activation line when the account was just activated, the link, and an invitation to reply. */
export function ownerGuidesMessage(phone: string, activation: boolean): string {
  const arabic = ARABIC_CALLING_CODES.some(code => phone.startsWith(code));
  return (arabic ? [
    activation ? "تم تفعيل حسابك في برندة ويمكنك الآن تسجيل الدخول" : "",
    "شرح حسابك في ثلاثة مقاطع قصيرة: تجهيز الحساب وعمل الموظف وبطاقة العميل",
    OWNER_GUIDES_LINK,
    "إذا احتجت مساعدة في أي خطوة رد علينا هنا",
  ] : [
    activation ? "Your Branda account is now active and you can sign in" : "",
    "Three short videos on your account: setting it up, the cashier and the customer card",
    OWNER_GUIDES_LINK,
    "Reply here if you need help with any step",
  ]).filter(Boolean).join("\n");
}
