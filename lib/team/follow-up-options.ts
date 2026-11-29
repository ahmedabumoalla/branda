/** The fixed answers a team member picks from. Kept in step with the checks on brand_follow_up_contacts. */
export const CONTACT_CHANNELS = [
  ["call", "اتصال"],
  ["whatsapp", "واتساب"],
  ["visit", "زيارة"],
  ["other", "طريقة ثانية"],
] as const;

export const CONTACT_RESULTS = [
  ["will_start", "بيبدأ يستخدم المنصة"],
  ["needs_help", "يحتاج مساعدة في الإعداد"],
  ["needs_training", "يحتاج شرح أو تدريب"],
  ["call_later", "طلب نتواصل معه لاحقاً"],
  ["no_answer", "ما رد"],
  ["not_interested", "غير مهتم حالياً"],
  ["wrong_number", "الرقم غلط أو مو له"],
  ["other", "نتيجة ثانية"],
] as const;

export type ContactChannel = typeof CONTACT_CHANNELS[number][0];
export type ContactResult = typeof CONTACT_RESULTS[number][0];

export const contactChannelLabel = (value: string) => CONTACT_CHANNELS.find(([id]) => id === value)?.[1] ?? "طريقة ثانية";
export const contactResultLabel = (value: string) => CONTACT_RESULTS.find(([id]) => id === value)?.[1] ?? "نتيجة ثانية";
