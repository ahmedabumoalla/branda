"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpLeft, ClipboardCheck, Factory, LayoutGrid, LogOut, Monitor, Store, type LucideIcon } from "lucide-react";
import { logoutFinanceAction } from "@/app/actions/finance-access";
import { readWorkshopPendingAction } from "@/app/actions/aldeem-packaging";
import { AldeemCapabilityProvider } from "@/components/aldeem/people/page-capability";
import { AldeemSkeleton } from "@/components/aldeem/skeleton";
import { ALDEEM_EMPLOYEE_LOGIN, type AldeemEmployeeSelf } from "@/lib/aldeem/people";
import { normalizeActions, type PageActions } from "@/lib/aldeem/page-permissions";
import { aldeemEntryPlan, type AldeemEntrySectionId } from "@/lib/aldeem/entry-sections";
import s from "./section-entry.module.css";

// Each page's code downloads only when its section is first opened
const loading = () => <AldeemSkeleton label="جار فتح القسم" height={320} />;
const AldeemPosManagement = dynamic(() => import("@/components/dashboard/aldeem-pos-management").then(module => module.AldeemPosManagement), { loading });
const AldeemTransfersWorkspace = dynamic(() => import("@/components/aldeem/transfers/transfers-workspace").then(module => module.AldeemTransfersWorkspace), { loading });
const AldeemCourierBoard = dynamic(() => import("@/components/aldeem/transfers/courier-board").then(module => module.AldeemCourierBoard), { loading });
const AldeemFamilyReceiving = dynamic(() => import("@/components/aldeem/families/family-receiving").then(module => module.AldeemFamilyReceiving), { loading });
const AldeemSalesReturns = dynamic(() => import("@/components/dashboard/aldeem-sales-returns").then(module => module.AldeemSalesReturns), { loading });

const ICONS: Record<AldeemEntrySectionId, LucideIcon> = { pos: Monitor, workshop: Factory, showroom: Store };
const CHOOSER = "sections";
// Pages that open with their own Aldeem header, so the section does not repeat their title
const OWN_HERO = new Set(["workshop-product-order", "workshop-branch-requests", "workshop-deliveries", "workshop-courier", "producer-receiving"]);
type View = AldeemEntrySectionId | typeof CHOOSER;

function Page({ id }: { id: string }) {
  switch (id) {
    case "branch-pos-management": case "pos-active-shifts": case "pos-price-management": return <AldeemPosManagement section={id} />;
    case "workshop-product-order": return <AldeemTransfersWorkspace scope="workshop" view="order" />;
    case "workshop-branch-requests": return <AldeemTransfersWorkspace scope="workshop" view="requests" />;
    case "workshop-deliveries": return <AldeemTransfersWorkspace scope="workshop" view="deliveries" />;
    case "workshop-courier": return <AldeemCourierBoard />;
    case "producer-receiving": return <AldeemFamilyReceiving />;
    case "sales-returns": return <AldeemSalesReturns />;
    default: return null;
  }
}

/** The section and page in the address, so a refresh reopens where the employee was; nothing else enters the URL */
function writePlace(section: View, page: string | null) {
  const url = new URL(window.location.href);
  url.searchParams.set("section", section);
  if (page) url.searchParams.set("page", page); else url.searchParams.delete("page");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * A cashier-role employee who also holds workshop or showroom pages (user's word of 2026-12-09): after signing in he picks
 * the section he works on now, and the bar above every section switches between them without signing out. Each section
 * shows only the pages and buttons his ticks allow; the database checks the same ticks on every call
 */
export function AldeemSectionEntry({ employee, place }: { employee: AldeemEmployeeSelf; place?: { section: string | null; page: string | null } }) {
  const actions = useMemo(() => normalizeActions((employee.actions ?? employee.employee.pageActions) as PageActions | null, employee.employee.sidebarSections) ?? {}, [employee]);
  const plan = useMemo(() => aldeemEntryPlan(actions), [actions]);
  const capability = useMemo(() => ({ actions, owner: false, previewId: null }), [actions]);
  const multi = plan.sections.length + (plan.others.length ? 1 : 0) > 1;
  // The section the address names when it is one of his, otherwise the chooser (or his only section)
  const named = plan.sections.find(section => section.id === place?.section);
  const start: View = named?.id ?? (multi ? CHOOSER : plan.sections[0]?.id ?? CHOOSER);
  const [view, setView] = useState<View>(start);
  const [pages, setPages] = useState<Partial<Record<AldeemEntrySectionId, string>>>(() => named && named.pages.some(page => page.id === place?.page) ? { [named.id]: place!.page! } : {});
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState(false);
  const [pending, setPending] = useState<{ prepare: number; receive: number; courier?: number } | null>(null);
  const name = [employee.employee.firstName, employee.employee.lastName].filter(Boolean).join(" ") || "موظف الديم";
  const hasWorkshop = plan.sections.some(section => section.id === "workshop");

  // Workshop orders waiting for this employee, on the switch while the page is visible
  useEffect(() => {
    if (!hasWorkshop) return;
    let live = true;
    const read = () => { if (document.visibilityState === "visible") readWorkshopPendingAction().then(result => { if (live && result.ok) setPending(result.data); }, () => undefined); };
    read();
    const timer = window.setInterval(read, 60_000);
    document.addEventListener("visibilitychange", read);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", read); };
  }, [hasWorkshop]);

  const current = plan.sections.find(section => section.id === view) ?? null;
  const page = current ? (current.pages.find(item => item.id === pages[current.id]) ?? current.pages[0]) : null;
  // A visited page stays mounted (hidden) so an open cashier or a half-filled order survives a switch; recorded while rendering
  if (page && !visited.has(page.id)) setVisited(new Set([...visited, page.id]));

  const open = useCallback((next: View, pageId?: string) => {
    setView(next);
    if (next !== CHOOSER && pageId) setPages(currentPages => ({ ...currentPages, [next]: pageId }));
    writePlace(next, next === CHOOSER ? null : pageId ?? null);
    window.scrollTo({ top: 0 });
  }, []);
  const badge = (id: AldeemEntrySectionId) => id === "workshop" && pending ? pending.prepare + pending.receive + (pending.courier ?? 0) : 0;
  const pageBadge = (id: string) => !pending ? 0 : id === "workshop-branch-requests" ? pending.prepare : id === "workshop-deliveries" ? pending.receive : id === "workshop-courier" ? pending.courier ?? 0 : 0;
  const allPages = plan.sections.flatMap(section => section.pages.map(item => ({ section: section.id, id: item.id })));

  return <AldeemCapabilityProvider value={capability}>
    <div className={s.shell} dir="rtl">
      <header className={s.bar}>
        <div className={s.top}>
          <div className={s.who}>
            <span className={s.logo}><Image src="/aldeem/logo.webp" alt="الديم" width={389} height={73} priority /></span>
            <span className={s.name}><strong>{name}</strong><small>{[employee.jobRole ?? "الكاشير", employee.branch].filter(Boolean).join(" · ")}</small></span>
          </div>
          <button type="button" className={s.out} disabled={leaving} onClick={() => { setLeaving(true); void logoutFinanceAction().finally(() => window.location.replace(ALDEEM_EMPLOYEE_LOGIN)); }}>
            <LogOut size={16} aria-hidden="true" />{leaving ? "جار الخروج" : "تسجيل الخروج"}</button>
        </div>
        {multi && <nav className={s.switcher} aria-label="أقسام الدخول">
          <button type="button" className={s.switch} aria-current={view === CHOOSER ? "page" : undefined} onClick={() => open(CHOOSER)}><LayoutGrid size={17} aria-hidden="true" /><span>كل الأقسام</span></button>
          {plan.sections.map(section => { const Icon = ICONS[section.id]; const count = badge(section.id); return <button key={section.id} type="button" className={s.switch} aria-current={view === section.id ? "page" : undefined} onClick={() => open(section.id, pages[section.id])}>
            <Icon size={17} aria-hidden="true" /><span>{section.title}</span>{count > 0 && <b aria-label="طلبات بانتظارك">{count.toLocaleString("ar-SA")}</b>}</button>; })}
        </nav>}
      </header>

      <main className={s.body}>
        {view === CHOOSER && <section className={s.chooser} aria-labelledby="entry-title">
          <div className={s.greet}><span>خيال الديم · مساحة العمل</span><h1 id="entry-title">أهلًا {employee.employee.firstName || name}</h1><p>اختر القسم الذي تعمل عليه الآن وتنقل بين الأقسام من الشريط أعلى الصفحة متى شئت</p></div>
          {plan.sections.length || plan.others.length ? <div className={s.cards}>
            {plan.sections.map(section => { const Icon = ICONS[section.id]; const count = badge(section.id); return <article key={section.id} className={s.card} data-section={section.id}>
              <div className={s.cardHead}><span className={s.mark} aria-hidden="true"><Icon size={24} /></span><div><h2>{section.title}</h2><p>{section.hint}</p></div>{count > 0 && <b className={s.count} aria-label="طلبات بانتظارك">{count.toLocaleString("ar-SA")}</b>}</div>
              <ul className={s.pages}>{section.pages.map(item => <li key={item.id}><button type="button" onClick={() => open(section.id, item.id)}><span>{item.title}</span>{pageBadge(item.id) > 0 && <b>{pageBadge(item.id).toLocaleString("ar-SA")}</b>}<ArrowUpLeft size={15} aria-hidden="true" /></button></li>)}</ul>
              <button type="button" className={s.enter} onClick={() => open(section.id, pages[section.id])}>دخول {section.title}<ArrowUpLeft size={17} aria-hidden="true" /></button>
            </article>; })}
            {plan.others.length > 0 && <article className={s.card} data-section="others">
              <div className={s.cardHead}><span className={s.mark} aria-hidden="true"><ClipboardCheck size={24} /></span><div><h2>صفحاتي الأخرى</h2><p>صفحات فتحها لك مدير الحساب خارج الأقسام تفتح في صفحتك بنفس صلاحياتك</p></div></div>
              <ul className={s.pages}>{plan.others.map(item => <li key={item.id}><a href={item.href}><span>{item.title}<small>{item.group}</small></span><ArrowUpLeft size={15} aria-hidden="true" /></a></li>)}</ul>
            </article>}
          </div> : <div className={s.empty}><LayoutGrid size={30} aria-hidden="true" /><h2>لم تُفتح لك أقسام بعد</h2><p>يحدد مدير الحساب أقسامك من زر الصلاحيات في ملفك</p></div>}
        </section>}

        {current && (current.pages.length > 1 || !OWN_HERO.has(page?.id ?? "")) && <section className={s.section} aria-label={current.title}>
          <header className={s.sectionHead}>
            {!OWN_HERO.has(page?.id ?? "") && <div><span>{current.title}</span><h1>{page?.title}</h1></div>}
            {current.pages.length > 1 && <div className={s.tabs} role="tablist" aria-label={`صفحات ${current.title}`}>{current.pages.map(item => <button key={item.id} type="button" role="tab" aria-selected={page?.id === item.id} onClick={() => open(current.id, item.id)}>
              {item.title}{pageBadge(item.id) > 0 && <b>{pageBadge(item.id).toLocaleString("ar-SA")}</b>}</button>)}</div>}
          </header>
        </section>}
        {allPages.filter(item => visited.has(item.id)).map(item => <div key={item.id} className={s.page} hidden={item.id !== page?.id}><Page id={item.id} /></div>)}
      </main>
    </div>
  </AldeemCapabilityProvider>;
}
