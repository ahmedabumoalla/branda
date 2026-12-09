"use client";

import Link from "next/link";
import { Monitor, WalletCards } from "lucide-react";
import { useCashierLanguage } from "./cashier-language";
import styles from "./cashier-system-switch.module.css";

export function CashierSystemSwitch({ active, compact = false, loyaltyHref = "/cashier/login?type=loyalty" }: { active?: "loyalty" | "sales"; compact?: boolean; loyaltyHref?: string }) {
  const { t, dir } = useCashierLanguage();
  return <nav className={`${styles.systems} ${compact ? styles.compact : ""}`} aria-label={t("اختيار نظام الدخول")} dir={dir}>
    <Link href={loyaltyHref} className={styles.system} aria-current={active === "loyalty" ? "page" : undefined}>
      <WalletCards aria-hidden="true" />
      <span>{t("نظام الولاء والبطاقات")}</span>
    </Link>
    <Link href="/cashier/login?type=sales" className={styles.system} aria-current={active === "sales" ? "page" : undefined}>
      <Monitor aria-hidden="true" />
      <span>{t("نقاط البيع")}</span>
    </Link>
  </nav>;
}
