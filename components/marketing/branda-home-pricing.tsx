"use client";

import { Check, SaudiRiyal } from "lucide-react";
import type { CSSProperties } from "react";
import type { PublicHomePlan } from "@/lib/platform/public-home-catalog";
import { platformFeatureRegistry } from "@/lib/platform/feature-registry";
import s from "./branda-home.module.css";

type Translate = (ar: string, en: string) => string;
const labels = new Map(platformFeatureRegistry.map(feature => [feature.id as string, feature.titleEn]));
const visible = (plan: PublicHomePlan) => plan.features.filter(feature => !["home", "subscription", "settings", "theme"].includes(feature.id));
const money = (amount: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(amount);
// "Unlimited products" is said only where a plan has products at all and the catalogue sets no limit for it
const hasProducts = (plan: PublicHomePlan) => plan.maxProductsMonthly == null && plan.features.some(feature => ["menu", "finance", "orders", "offers"].includes(feature.id));
const planOrder = ["pro", "starter", "plan-b523d348", "plan-2690ddc7", "finance", "plan-e544dced"];
const financeOptions = [
  ["نظرة مالية على أداء النشاط", "Financial overview"],
  ["المبيعات وكاشير نقطة البيع", "Sales and point of sale"],
  ["المشتريات وفواتير الموردين", "Purchases and supplier invoices"],
  ["العملاء والموردون", "Customers and suppliers"],
  ["الأصناف والمخزون", "Products and inventory"],
  ["الخزينة وأرصدة البنوك والنقدية", "Treasury, bank and cash balances"],
  ["الورديات والعهد", "Shifts and cash custody"],
  ["الدفاتر والتقارير المحاسبية", "Ledgers and accounting reports"],
  ["إعداد الطابعة والفواتير", "Printer and invoice settings"],
  ["إدارة الفريق والصلاحيات", "Team and permissions"],
] as const;

export function BrandaHomePricing({ plans: catalog, error, t, choosePlan }: { plans: PublicHomePlan[]; error: boolean; t: Translate; choosePlan: (name: string) => void }) {
  const priority = (id: string) => { const index = planOrder.indexOf(id); return index < 0 ? planOrder.length : index; };
  const plans = [...catalog].sort((a, b) => priority(a.id) - priority(b.id));
  const features = [...new Map(plans.flatMap(plan => visible(plan).map(feature => [feature.id, feature] as const))).values()];
  return <section id="pricing" className={`${s.section} ${s.pricing}`}><div className={`${s.container} ${s.pricingContainer}`}>
    <header className={s.sectionHeading}><span className={s.eyebrow}>{t("الباقات والأسعار", "Plans and pricing")}</span><h2>{t("اختر الباقة المناسبة لطريقة عملك", "Choose the plan that works for you")}</h2><p>{t("باقات برندة تجمع أدوات الإدارة والتشغيل وفق احتياجات نشاطك وطريقة عملك", "Branda plans bring together the tools your business needs")}</p></header>
    <p className={s.pricingNote}>{t("اشتراك شهر أو ثلاثة أشهر يُدفع مقدمًا · السعر المعروض هو السعر النهائي · التجربة المجانية بدون بطاقة دفع ولا تتحول لاشتراك مدفوع تلقائيًا", "One or three months, paid in advance · the price shown is the final price · a free trial needs no payment card and never becomes a paid subscription by itself")}</p>
    {error || !plans.length ? <p role="status" className={s.helpChoosing}>{t("الباقات غير متاحة حاليًا", "Plans are currently unavailable")} <a href="#contact">{t("تواصل معنا لتفاصيل الباقات", "Contact us for plan details")}</a></p> : <>
      <div className={s.plans} style={{ "--plan-count": plans.length } as CSSProperties}>{plans.map(plan => {
        const quarter = plan.durations.find(duration => duration.months === 3);
        return <article key={plan.id} className={s.plan} data-plan-id={plan.id}><small>{t("باقات برندة", "Branda plans")}</small><h3>{plan.name}</h3><p>{plan.description || t("أدوات تناسب نشاطك في باقة واحدة", "Tools for your business in one plan")}</p>
          <div className={s.price}><strong dir="ltr">{money(plan.priceMonthly)}</strong><SaudiRiyal className={s.riyal} aria-label={t("ريال سعودي", "Saudi riyal")} /><span>{t("/ شهر", "/ month")}</span></div>
          <p className={s.annual}>{quarter && quarter.discountPercent > 0 ? t(`خصم ${quarter.discountPercent}% لثلاثة أشهر`, `${quarter.discountPercent}% off three months`) : t("اشتراك شهر أو ثلاثة أشهر", "One or three months")}{quarter && <span className={s.quarterTotal}>{t("إجمالي ثلاثة أشهر", "Three-month total")} <bdi>{money(quarter.totalAmount)}</bdi> <SaudiRiyal className={s.riyal} aria-label={t("ريال سعودي", "Saudi riyal")} /></span>}</p>
          <a href="#contact" onClick={() => choosePlan(plan.name)} className={s.primary}>{t("اختر", "Choose")} {plan.name}</a>
          <div className={s.planList}><b>{t("تشمل:", "Includes:")}</b><ul>{visible(plan).flatMap(feature => feature.id === "finance" ? financeOptions.map(([ar, en]) => <li key={en}><Check size={15} aria-hidden="true" />{t(ar, en)}</li>) : [<li key={feature.id}><Check size={15} aria-hidden="true" />{t(feature.label, labels.get(feature.id) ?? feature.label)}</li>])}{hasProducts(plan) && <li><Check size={15} aria-hidden="true" />{t("منتجات غير محدودة", "Unlimited products")}</li>}{Boolean(plan.maxBranches) && <li><Check size={15} aria-hidden="true" />{t(`حتى ${plan.maxBranches} فروع`, `Up to ${plan.maxBranches} branches`)}</li>}{Boolean(plan.maxOrdersMonthly) && <li><Check size={15} aria-hidden="true" />{t(`حتى ${plan.maxOrdersMonthly} طلب في الشهر`, `Up to ${plan.maxOrdersMonthly} orders a month`)}</li>}{Boolean(plan.trialDays) && <li><Check size={15} aria-hidden="true" />{t(`تجربة مجانية ${plan.trialDays} يومًا`, `${plan.trialDays}-day free trial`)}</li>}</ul></div>
        </article>;
      })}</div>
      <div className={s.comparison}><h3>{t("قارن بين الباقات", "Compare plans")}</h3><div className={s.tableScroll} tabIndex={0} role="region" aria-label={t("مقارنة مزايا الباقات", "Plan features comparison")}><table><thead><tr><th scope="col">{t("الميزة", "Feature")}</th>{plans.map(plan => <th scope="col" key={plan.id}><b>{plan.name}</b><small>{money(plan.priceMonthly)} <SaudiRiyal className={s.riyal} aria-label={t("ريال سعودي", "Saudi riyal")} /> {t("/ شهر", "/ month")}</small></th>)}</tr></thead><tbody>{features.map(feature => <tr key={feature.id}><th scope="row">{t(feature.label, labels.get(feature.id) ?? feature.label)}</th>{plans.map(plan => <td key={plan.id}>{plan.features.some(item => item.id === feature.id) ? <><Check aria-hidden="true" size={17} /><span className={s.srOnly}>{t("مشمول", "Included")}</span></> : <><span aria-hidden="true">—</span><span className={s.srOnly}>{t("غير مشمول", "Not included")}</span></>}</td>)}</tr>)}<tr><th scope="row">{t("المنتجات", "Products")}</th>{plans.map(plan => <td key={plan.id}>{hasProducts(plan) ? t("بلا حد", "Unlimited") : <><span aria-hidden="true">—</span><span className={s.srOnly}>{t("غير مشمول", "Not included")}</span></>}</td>)}</tr></tbody><tfoot><tr><td />{plans.map(plan => <td key={plan.id}><a href="#contact" onClick={() => choosePlan(plan.name)} className={s.primary}>{t("اختر", "Choose")}</a></td>)}</tr></tfoot></table></div><p>{t("راجع تفاصيل الأدوات في كل باقة، واختر ما يناسب احتياجات نشاطك اليوم", "Compare the tools in each plan and choose what your business needs today")}</p></div>
    </>}
    <p className={s.helpChoosing}>{t("تحتاج مساعدة في الاختيار؟", "Need help choosing?")} <a href="#contact">{t("تواصل معنا", "Contact us")}</a> {t("وفريقنا يساعدك على تحديد الباقة المناسبة لنشاطك", "and our team will help you find the right fit")}</p>
  </div></section>;
}
