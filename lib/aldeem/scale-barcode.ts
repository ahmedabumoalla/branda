// Scale labels (EAN-13 starting 20–29): the scale prints the item code and the weight or the price inside the barcode.
// Default layout used by common Saudi retail scales: 2 prefix digits, 5 item-code digits, 5 value digits, 1 check digit.
// The value is grams for a weight label, or halalas for a price label (prefixes 22, 26 and 29 by default)
export type ScaleLabel = { code: string; prefixCode: string; kind: "weight" | "price"; quantity?: number; amount?: number };

const PRICE_PREFIXES = new Set(["22", "26", "29"]);

function validCheckDigit(code: string) {
  const digits = code.split("").map(Number);
  const sum = digits.slice(0, 12).reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === digits[12];
}

/** Reads a scale label; null when the text is not one, so the cashier treats it as an ordinary barcode or SKU */
export function readScaleLabel(input: string): ScaleLabel | null {
  const text = input.trim().replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632));
  if (!/^2\d{12}$/.test(text) || !validCheckDigit(text)) return null;
  const prefix = text.slice(0, 2), code = text.slice(2, 7), value = Number(text.slice(7, 12));
  if (!value) return null;
  return PRICE_PREFIXES.has(prefix)
    ? { code, prefixCode: text.slice(0, 7), kind: "price", amount: value / 100 }
    : { code, prefixCode: text.slice(0, 7), kind: "weight", quantity: Math.round(value) / 1000 };
}

/** Whether an item is sold by weight, so the cart takes decimal quantities */
export const soldByWeight = (unit: string | null | undefined) => /كيلو|كجم|كغ|كلغ|جرام|غرام|kg|gram/i.test(unit ?? "");

/** Quantity from a scale label for a product at a unit price */
export function labelQuantity(label: ScaleLabel, unitPrice: number) {
  if (label.kind === "weight") return label.quantity ?? 0;
  return unitPrice > 0 ? Math.round(((label.amount ?? 0) / unitPrice) * 1000) / 1000 : 0;
}
