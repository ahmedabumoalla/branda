import { z } from "zod";

const amount = z.number().finite().nonnegative().max(99_999_999_999_999.99);

/** A customer-safe projection of a posted invoice, not the internal finance document. */
export const financeCustomerReceiptSchema = z.object({
  brandName: z.string().trim().min(1).max(300),
  receiptSeller: z.object({ name: z.string().trim().min(1).max(300), vatNumber: z.string().max(30) }).strict().nullable().optional(),
  cafeId: z.uuid().optional(),
  number: z.number().int().positive().safe(),
  // The account number printed instead of the document identity, such as an Aldeem cashier credit note from its numbering
  displayNumber: z.string().trim().min(1).max(80).optional(),
  createdAt: z.string().datetime({ offset: true }),
  localReference: z.string().max(160).nullable(),
  subtotal: amount,
  discount: amount,
  tax: amount,
  total: amount,
  paid: amount,
  customerPhone: z.string().max(30).nullable().optional(),
  customerName: z.string().max(500).nullable().optional(),
  customerTaxNumber: z.string().max(100).nullable().optional(),
  /** A business buyer's address, sent by the Aldeem cashier receipt for a buyer from the B2B directory */
  customerAddress: z.string().max(1000).nullable().optional(),
  note: z.string().max(10000).optional(),
  /** A counter's message printed at the foot of the receipt (Khayal Aldeem «تعريف الكاونترات») */
  footerMessage: z.string().trim().min(1).max(200).optional(),
  outstanding: amount.optional(),
  refunded: z.boolean().optional(),
  refundedTotal: amount.optional(),
  vatRate: z.number().finite().min(0).max(100).nullable(),
  taxInclusive: z.boolean().nullable(),
  paymentMethod: z.enum(["cash", "pos", "bank", ""]),
  lines: z.array(z.object({
    name: z.string().trim().min(1).max(500),
    quantity: z.number().finite().positive().max(999_999_999),
    unitPrice: amount,
    net: amount,
    tax: amount,
  }).strict()).min(1).max(5000),
}).strict();

export type FinanceCustomerReceipt = z.infer<typeof financeCustomerReceiptSchema>;
export type FinanceCustomerReceiptFonts = { regular: string; bold: string };
