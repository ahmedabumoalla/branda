// Scale labels (EAN-13 starting 20–29): the scale prints the item code and the weight or the price inside the barcode.
// Default layout used by common Saudi retail scales: 2 prefix digits, 5 item-code digits, 5 value digits, 1 check digit.
// The value is grams for a weight label, or halalas for a price label (prefixes 22, 26 and 29 by default)
// «إعدادات الباركود» of the Aldeem account narrows or replaces this: reading can be switched off, a custom layout
// (X item code, W weight, P price, N ignored digits) replaces the default one, and the two divisors scale the values
export type ScaleLabel = { code: string; prefixCode: string; kind: "weight" | "price"; quantity?: number; amount?: number };
/** The barcode and unit keys of the inventory settings that the cashier and the sales invoice read */
export type ScaleSettings = {
  embeddedBarcode?: boolean;
  barcodePattern?: string;
  barcodeWeightDivisor?: number;
  barcodePriceDivisor?: number;
  barcodeMerge?: boolean;
  barcodeFormat?: string;
  multiUnits?: boolean;
};

const PRICE_PREFIXES = new Set(["22", "26", "29"]);

function validCheckDigit(code: string) {
  const digits = code.split("").map(Number);
  const sum = digits.slice(0, 12).reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === digits[12];
}

const positive = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
/** A custom layout is used only when it is complete: an item code and a weight or a price */
export const validScalePattern = (pattern: unknown): pattern is string =>
  typeof pattern === "string" && /^[XWPN]{2,64}$/.test(pattern) && pattern.includes("X") && (pattern.includes("W") || pattern.includes("P"));

/** Reads a scale label; null when the text is not one, so the cashier treats it as an ordinary barcode or SKU */
export function readScaleLabel(input: string, settings?: ScaleSettings | null): ScaleLabel | null {
  if (settings?.embeddedBarcode === false) return null;
  const text = input.trim().replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632));
  const weightDivisor = positive(settings?.barcodeWeightDivisor, 1000), priceDivisor = positive(settings?.barcodePriceDivisor, 100);
  const pattern = settings?.barcodePattern;
  if (validScalePattern(pattern)) {
    if (text.length !== pattern.length || !/^\d+$/.test(text) || (text.length === 13 && !validCheckDigit(text))) return null;
    const part = (key: string) => [...text].filter((_, index) => pattern[index] === key).join("");
    const code = part("X"), weight = part("W"), price = part("P");
    const quantity = weight ? Math.round((Number(weight) / weightDivisor) * 1000) / 1000 : 0, amount = price ? Number(price) / priceDivisor : 0;
    if (!quantity && !amount) return null;
    // The scale prefix (20 to 29) may or may not be part of the product's saved code: both are tried
    const short = /^2\d/.test(code) && code.length > 2 ? code.slice(2) : code;
    return quantity ? { code: short, prefixCode: code, kind: "weight", quantity, ...(amount ? { amount } : {}) }
      : { code: short, prefixCode: code, kind: "price", amount };
  }
  if (!/^2\d{12}$/.test(text) || !validCheckDigit(text)) return null;
  const prefix = text.slice(0, 2), code = text.slice(2, 7), value = Number(text.slice(7, 12));
  if (!value) return null;
  return PRICE_PREFIXES.has(prefix)
    ? { code, prefixCode: text.slice(0, 7), kind: "price", amount: value / priceDivisor }
    : { code, prefixCode: text.slice(0, 7), kind: "weight", quantity: Math.round((value / weightDivisor) * 1000) / 1000 };
}

/** Whether an item is sold by weight, so the cart takes decimal quantities */
export const soldByWeight = (unit: string | null | undefined) => /كيلو|كجم|كغ|كلغ|جرام|غرام|kg|gram/i.test(unit ?? "");

/** Quantity from a scale label for a product at a unit price */
export function labelQuantity(label: ScaleLabel, unitPrice: number) {
  if (label.kind === "weight") return label.quantity ?? 0;
  return unitPrice > 0 ? Math.round(((label.amount ?? 0) / unitPrice) * 1000) / 1000 : 0;
}

/** A weight label is kilograms: a line counts the product's sale unit, so convert through its units; null when it has no kilogram or gram unit */
export function weightInSaleUnits(product: { units?: { name: string; factor: number }[]; unitFactor?: number }, kilograms: number) {
  const units = product.units ?? [];
  const kilo = units.find(unit => /كيلو|كجم|كغ|كلغ|kg/i.test(unit.name));
  const gram = units.find(unit => /جرام|غرام|gram/i.test(unit.name) && !/كيلو|kg/i.test(unit.name));
  const kgFactor = kilo ? Number(kilo.factor) : gram ? Number(gram.factor) * 1000 : 0;
  const saleFactor = Number(product.unitFactor ?? 1);
  if (!(kgFactor > 0) || !(saleFactor > 0)) return null;
  return Math.round((kilograms * kgFactor / saleFactor) * 1000) / 1000;
}

/** The symbology a label is drawn in: EAN-13 only for a valid 13-digit code when the account chose EAN 13 */
export const labelFormat = (code: string, format?: string) => format === "EAN13" && /^\d{13}$/.test(code) && validCheckDigit(code) ? "EAN13" : "CODE128";
