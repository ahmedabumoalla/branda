"use client";

import { useEffect, useState } from "react";
import { quotePosDiscountAction } from "@/app/actions/aldeem-suppliers";
import type { PosDiscountQuote } from "@/lib/aldeem/suppliers";

/** The branch or branch-staff discount of the cart, read from the server; the sale recomputes it and refuses a changed one */
export function useAldeemDiscountQuote(point: string, lines: { productId: string; quantity: number }[], partyId: string | null, promotion: { sellerId: string | null; voucherCode: string } | null = null) {
  const key = lines.length ? JSON.stringify({ lines: lines.map(line => ({ productId: line.productId, quantity: line.quantity })), partyId, ...(promotion ?? {}) }) : "";
  const [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<{ point: string; key: string; attempt: number; data?: PosDiscountQuote; error?: string }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await quotePosDiscountAction(point, JSON.parse(key));
        if (active) setLast({ point, key, attempt, ...(result.ok ? { data: result.data } : { error: result.message }) });
      } catch { if (active) setLast({ point, key, attempt, error: "تعذر احتساب خصم الفاتورة" }); }
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [point, key, attempt]);
  const current = key && last?.key === key && last.point === point && last.attempt === attempt ? last : undefined;
  return { data: current?.data, error: current?.error, pending: !!key && !current, refresh: () => setAttempt(value => value + 1) };
}
