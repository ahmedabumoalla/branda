/** Khayal Aldeem seller tax identity, entered in «إعدادات الضرائب». The rules and messages are the ones the database applies in
 *  aldeem_tax_identity_save and in the readiness check of every invoice and cashier sale (migration 20261209160000) */
export const ALDEEM_IDENTIFIER_TYPES: Readonly<Record<string, string>> = {
  CRN: "السجل التجاري", MOM: "ترخيص البلدية", MLS: "ترخيص الموارد البشرية", SAG: "ترخيص الاستثمار", "700": "رقم 700",
  TIN: "الرقم المميز", NAT: "الهوية الوطنية", IQA: "الإقامة", GCC: "هوية خليجية",
};
const TEN_DIGITS = new Set(["CRN", "700", "NAT", "IQA"]);

export type AldeemTaxIdentity = {
  taxNumber: string; identifierType: string; identifier: string;
  building: string; street: string; secondary: string; district: string; city: string; postal: string; shortAddress: string;
};
export const aldeemTaxIdentityFields = ["taxNumber", "identifierType", "identifier", "building", "street", "secondary", "district", "city", "postal", "shortAddress"] as const;

/** The first problem of each field, empty when the identity is complete */
export function aldeemTaxIdentityIssues(v: AldeemTaxIdentity): Partial<Record<keyof AldeemTaxIdentity, string>> {
  const t = (value: string) => value.trim();
  const issues: Partial<Record<keyof AldeemTaxIdentity, string>> = {};
  if (!/^3[0-9]{13}3$/.test(t(v.taxNumber))) issues.taxNumber = "الرقم الضريبي يتكون من 15 رقمًا ويبدأ وينتهي بالرقم 3";
  if (!Object.hasOwn(ALDEEM_IDENTIFIER_TYPES, v.identifierType)) issues.identifierType = "اختر نوع معرّف المنشأة";
  else if (TEN_DIGITS.has(v.identifierType) && !/^[0-9]{10}$/.test(t(v.identifier))) issues.identifier = "رقم المعرّف يتكون من 10 أرقام";
  if (!issues.identifier && (t(v.identifier).length < 1 || t(v.identifier).length > 50)) issues.identifier = "أدخل رقم معرّف المنشأة";
  if (!/^[0-9]{4}$/.test(t(v.building))) issues.building = "رقم المبنى 4 أرقام";
  if (t(v.street).length < 2 || t(v.street).length > 200) issues.street = "أدخل اسم الشارع";
  if (!/^([0-9]{4})?$/.test(t(v.secondary))) issues.secondary = "الرقم الإضافي 4 أرقام";
  if (t(v.district).length < 2 || t(v.district).length > 100) issues.district = "أدخل الحي";
  if (t(v.city).length < 2 || t(v.city).length > 100) issues.city = "أدخل المدينة";
  if (!/^[0-9]{5}$/.test(t(v.postal))) issues.postal = "الرمز البريدي 5 أرقام";
  if (!/^([A-Za-z]{4}[0-9]{4})?$/.test(t(v.shortAddress))) issues.shortAddress = "العنوان المختصر 4 أحرف لاتينية و4 أرقام";
  return issues;
}
