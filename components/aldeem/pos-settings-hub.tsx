"use client";

import { ArrowLeft, BadgeCheck, BadgePercent, Bike, Cable, ClipboardCheck, Contact, CreditCard, Gift, History, Landmark, Layers, Megaphone, MessageSquareText, MonitorSmartphone, ReceiptText, Settings, Sparkles, Ticket, UserCheck, UsersRound, type LucideIcon } from "lucide-react";
import styles from "./pos-settings-hub.module.css";

type Page = { id: string; title: string };
type Meta = { icon: LucideIcon; description: string };

/** One line per page saying what it holds, so the owner picks the right one without opening each */
const META: Record<string, Meta> = {
  "pos-setting-tax-approvals": { icon: BadgeCheck, description: "طلبات الموظفين بإضافة رقم ضريبي لفاتورة قبل اعتمادها" },
  "pos-setting-counters": { icon: MonitorSmartphone, description: "كاونترات كل فرع وخياراتها وطريقة عملها" },
  "pos-setting-sellers": { icon: UserCheck, description: "البائعون من موظفي الحساب ومن يبيع على كل نقطة" },
  "pos-setting-counter-sellers": { icon: Cable, description: "من يعمل على كل كاونتر من البائعين" },
  "pos-setting-counter-activity": { icon: History, description: "سجل فتح الكاونترات وإغلاقها وحركتها" },
  "pos-setting-networks": { icon: Landmark, description: "شبكات الدفع البنكية وأجهزتها لكل نقطة" },
  "pos-setting-transactions": { icon: ReceiptText, description: "معاملات نقاط البيع وحركاتها المسجلة" },
  "pos-setting-vouchers": { icon: Ticket, description: "القسائم الشرائية وقيمتها وصلاحيتها" },
  "pos-setting-customers": { icon: Contact, description: "عملاء نقاط البيع وبياناتهم" },
  "pos-setting-customer-group": { icon: UsersRound, description: "مجموعات العملاء وما يخص كل مجموعة" },
  "pos-setting-tax-customers": { icon: ClipboardCheck, description: "العملاء المسجلون برقم ضريبي لفواتيرهم" },
  "pos-setting-discount-offers": { icon: BadgePercent, description: "عروض الخصم على المنتجات وفتراتها" },
  "pos-setting-promotions": { icon: Megaphone, description: "العروض الترويجية وشروطها على نقاط البيع" },
  "pos-setting-bonus": { icon: Gift, description: "قواعد البونص على المنتجات والكميات" },
  "pos-setting-bonus-groups": { icon: Layers, description: "مجموعات المنتجات التي يجمعها بونص واحد" },
  "pos-setting-general-bonus": { icon: Sparkles, description: "البونص العام المطبق على فرع كامل" },
  "pos-setting-sms": { icon: MessageSquareText, description: "رسائل العملاء عبر SMS وواتساب من نقاط البيع" },
  "pos-setting-delivery-companies": { icon: Bike, description: "شركات التوصيل وربطها بالطلبات" },
};

const GROUPS: { id: string; title: string; hint: string; icon: LucideIcon; pages: string[] }[] = [
  { id: "counters", title: "الكاونترات والبائعون", hint: "من يبيع وأين ومتى", icon: MonitorSmartphone, pages: ["pos-setting-tax-approvals", "pos-setting-counters", "pos-setting-sellers", "pos-setting-counter-sellers", "pos-setting-counter-activity"] },
  { id: "payments", title: "الدفع والشبكات والمعاملات", hint: "طرق التحصيل وسجل المعاملات", icon: CreditCard, pages: ["pos-setting-networks", "pos-setting-transactions", "pos-setting-vouchers"] },
  { id: "customers", title: "العملاء", hint: "عملاء النقاط ومجموعاتهم والضريبيون", icon: UsersRound, pages: ["pos-setting-customers", "pos-setting-customer-group", "pos-setting-tax-customers"] },
  { id: "offers", title: "العروض والبونص", hint: "الخصومات والعروض وقواعد البونص", icon: Gift, pages: ["pos-setting-discount-offers", "pos-setting-promotions", "pos-setting-bonus", "pos-setting-bonus-groups", "pos-setting-general-bonus"] },
  { id: "messages", title: "الرسائل والتوصيل", hint: "تواصل العملاء وشركات التوصيل", icon: MessageSquareText, pages: ["pos-setting-sms", "pos-setting-delivery-companies"] },
];

/** «إعدادات نقاط البيع الرئيسية»: the pages the viewer may open, grouped, in the Aldeem hero and card style */
export function AldeemPosSettingsHub({ pages, taxPending, onOpen }: { pages: readonly Page[]; taxPending: number; onOpen: (id: string) => void }) {
  const shown = new Map(pages.map(page => [page.id, page]));
  const grouped = GROUPS.map(group => ({ ...group, items: group.pages.flatMap(id => shown.get(id) ?? []) })).filter(group => group.items.length);
  // A page added to the list later still shows, under its own group, until it is placed in one
  const placed = new Set(GROUPS.flatMap(group => group.pages));
  const rest = pages.filter(page => !placed.has(page.id));
  if (rest.length) grouped.push({ id: "more", title: "إعدادات أخرى", hint: "", icon: Settings, pages: [], items: rest });
  return <div className={styles.root} dir="rtl">
    <header className={styles.hero}>
      <div className={styles.heroText}>
        <span className={styles.eyebrow}><Settings size={15} aria-hidden="true" />نقاط البيع</span>
        <h1>إعدادات نقاط البيع الرئيسية</h1>
        <p>الكاونترات والبائعون والدفع والعملاء والعروض والرسائل لكل نقاط البيع في الفروع</p>
        <div className={styles.heroMeta}><span>{pages.length.toLocaleString("ar-SA")} صفحة إعدادات</span><span>{grouped.length.toLocaleString("ar-SA")} مجموعات</span></div>
      </div>
    </header>
    {taxPending > 0 && shown.has("pos-setting-tax-approvals") && <div className={styles.pending} role="status">
      <BadgeCheck size={20} aria-hidden="true" />
      <strong>طلبات إضافة رقم ضريبي بانتظار الاعتماد</strong>
      <b>{taxPending.toLocaleString("ar-SA")}</b>
      <button type="button" onClick={() => onOpen("pos-setting-tax-approvals")}>مراجعة الطلبات</button>
    </div>}
    {grouped.map(group => <section key={group.id} className={styles.group} aria-labelledby={`pos-group-${group.id}`}>
      <div className={styles.groupHead}>
        <span className={styles.groupIcon}><group.icon size={18} aria-hidden="true" /></span>
        <div><h2 id={`pos-group-${group.id}`}>{group.title}</h2>{group.hint && <p>{group.hint}</p>}</div>
      </div>
      <div className={styles.cards}>
        {group.items.map(item => {
          const meta = META[item.id];
          const Icon = meta?.icon ?? Settings;
          const badge = item.id === "pos-setting-tax-approvals" && taxPending > 0 ? taxPending : 0;
          return <button key={item.id} type="button" className={styles.card} onClick={() => onOpen(item.id)}>
            <span className={styles.cardIcon}><Icon size={20} aria-hidden="true" /></span>
            <span className={styles.cardText}><strong>{item.title}</strong>{meta && <small>{meta.description}</small>}</span>
            {badge > 0 ? <b className={styles.badge} aria-label="طلبات بانتظار الاعتماد">{badge.toLocaleString("ar-SA")}</b> : <ArrowLeft size={16} className={styles.arrow} aria-hidden="true" />}
          </button>;
        })}
      </div>
    </section>)}
  </div>;
}
