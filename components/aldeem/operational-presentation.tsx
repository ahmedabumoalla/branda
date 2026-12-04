"use client";

import { AldeemOperationalWorkspace } from "./operational-workspace";
import s from "./operational-presentation.module.css";

/** Live records only: the setup diagram created nothing real, so it was removed (user's word 2026-12-04 «لا تخلي شي للعرض فقط») */
export function AldeemOperationalPresentation({ section }: { section: "inventory-warehouses" | "finance-treasuries" }) {
  return <section className={s.page} dir="rtl">
    <AldeemOperationalWorkspace section={section} recordsRequested />
  </section>;
}
