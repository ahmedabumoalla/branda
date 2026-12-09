"use client";

import { useEffect, useState } from "react";
import { readAldeemInventoryPreferences } from "@/app/actions/aldeem-inventory-preferences";
import type { AldeemInventoryPreferences } from "@/lib/aldeem/inventory-preferences";

/** The «إعدادات المخزون» options as the Aldeem screens apply them, read once when the screen opens.
 *  null until read or when the read fails: the scale labels then follow the default layout and every option keeps its default */
export function useAldeemInventoryPreferences(enabled = true) {
  const [preferences, setPreferences] = useState<AldeemInventoryPreferences | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void readAldeemInventoryPreferences().then(result => { if (active && result.ok) setPreferences(result.data); }).catch(() => undefined);
    return () => { active = false; };
  }, [enabled]);
  return enabled ? preferences : null;
}
