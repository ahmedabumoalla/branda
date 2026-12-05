"use client";
import { aldeem as s } from "./aldeem-ui";
import { AldeemWorkshopOrders } from "./workshop-orders";
import presentation from "./branch-order-showcase.module.css";

/** The earlier workshop order record, opened by the owner from the workshop pages: live records only
 *  (the meeting showcase was removed, user's word 2026-12-04 «لا تخلي شي للعرض فقط»). Opening it is the request, so it reads at once */
export function AldeemWorkshop({ section }: { section: string }) {
  const view = section === "workshop-product-order" ? "employee" : section === "workshop-deliveries" ? "deliveries" : "lab";
  return <section className={s.page} dir="rtl">
    <header className={presentation.heading}><div><span className={presentation.eyebrow}>المعمل / خدمة طلبات الفروع</span><h2>من طلب الفرع إلى التجهيز والإرسال</h2><p>يطلب موظف الفرع المنتجات والكميات ثم يستعرض المعمل الطلب ويجهزه ويرسله ويؤكد الفرع الاستلام</p></div></header>
    <AldeemWorkshopOrders key={section} initialView={view} recordsRequested />
  </section>;
}
