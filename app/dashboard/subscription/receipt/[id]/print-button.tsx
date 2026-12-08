"use client";

import { Printer } from "lucide-react";

export function PrintReceiptButton() {
  return <button type="button" onClick={() => window.print()}><Printer size={17} aria-hidden="true" />طباعة أو حفظ PDF</button>;
}
