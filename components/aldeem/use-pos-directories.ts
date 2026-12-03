"use client";

import { useEffect, useState } from "react";
import { readAldeemPosCheckoutDirectories } from "@/app/actions/aldeem-pos-directories";
import type { PosCheckoutDirectories } from "@/lib/aldeem/pos-directories";

export function usePosDirectories(point: string, customer: string | null, enabled: boolean) {
  const [refreshId, setRefresh] = useState(0);
  const [last, setLast] = useState<{ key: string; data?: PosCheckoutDirectories; error?: string }>();
  const key = JSON.stringify([point, customer, refreshId]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    readAldeemPosCheckoutDirectories(point, customer).then(result => {
      if (active) setLast({ key, ...(result.ok ? { data: result.data } : { error: result.message }) });
    }).catch(() => { if (active) setLast({ key, error: "تعذر تحميل بيانات العميل وشركات التوصيل" }); });
    return () => { active = false; };
  }, [key, point, customer, enabled]);
  const current = enabled && last?.key === key ? last : undefined;
  return { data: current?.data, error: current?.error, loading: enabled && !current, refresh: () => setRefresh(n => n + 1) };
}
