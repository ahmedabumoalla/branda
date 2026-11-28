import { normalizeLoyaltyDigits } from "./read-identifier";

export function invoiceHalalas(input: string) {
  const value = normalizeLoyaltyDigits(input).replace("٫", ".");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return 0;
  const [riyals, fraction = ""] = value.split(".");
  const amount = Number(riyals) * 100 + Number(fraction.padEnd(2, "0"));
  return amount <= 100_000_000 ? amount : 0;
}
