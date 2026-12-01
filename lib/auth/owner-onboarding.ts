export const brandaRegistrationPhone = "0508333556";
export const brandaRegistrationWhatsApp = "https://wa.me/966" + brandaRegistrationPhone.slice(1);

// Older open forms can still call their server actions. Return instructions without
// issuing a challenge, verifying a code, or creating an Auth identity.
export function manualOwnerRegistration() {
  return {
    ok: false as const,
    message: `لتفعيل حسابك أرسل شعار العلامة واسمها وموقعها عبر واتساب إلى رقم برندة الأساسي ${brandaRegistrationPhone}`,
  };
}
