"use client";

import { useEffect, useState } from "react";
import { quotePosPromotion } from "@/app/actions/aldeem-pos";
import type { CheckoutQuote } from "@/lib/aldeem/pos-operations";

export function usePosPromotionQuote(point: string, payload: {
  lines: { productId: string; quantity: number; expectedUnitPrice: number }[];
  sellerId: string | null; partyId: string | null; voucherCode: string;
}, enabled: boolean) {
  const key = enabled && payload.lines.length ? JSON.stringify(payload) : "";
  const [attempt, setAttempt] = useState(0);
  const [last, setLast] = useState<{ point: string; key: string; attempt: number; data?: CheckoutQuote; error?: string }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await quotePosPromotion(point, JSON.parse(key));
        if (active) setLast({ point, key, attempt, ...(result.ok ? { data: result.data } : { error: result.message }) });
      } catch { if (active) setLast({ point, key, attempt, error: "تعذر احتساب عروض الفاتورة" }); }
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [point, key, attempt]);
  const current = key && last?.key === key && last.point === point && last.attempt === attempt ? last : undefined;
  return { data: current?.data, error: current?.error, pending: !!key && !current, refresh: () => setAttempt(v => v + 1) };
}
