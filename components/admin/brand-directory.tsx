"use client";

import { useRef, useState } from "react";
import { ArrowLeft, Building2, Check, ChevronLeft, ChevronRight, CircleDollarSign, ContactRound, FileSpreadsheet, Layers3, LoaderCircle, Search, Settings2, ShieldCheck, Plus } from "lucide-react";
import type { PlatformCafe, PlatformPlan } from "@/lib/platform/admin-data";
import type { MarketingConnectionStatus } from "@/lib/marketing/types";
import s from "./brand-directory.module.css";
import { BrandCountryOptions } from "@/components/admin/brand-country-options";
import { brandCountryName } from "@/lib/admin/brand-country-label";

type Props = { cafes: PlatformCafe[]; plans: PlatformPlan[]; onManage: (cafe: PlatformCafe) => void; onCreate?: () => void; configError?: string };
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" });
const pageSize = 12;
const excelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const connectionLabels: Record<MarketingConnectionStatus, string> = {
  disconnected: "غير متصل", provisioning: "جارٍ تجهيز الربط", pairing: "بانتظار مسح الرمز", connected: "متصل",
  mismatch: "الرقم غير مطابق", uncertain: "يحتاج التحقق", error: "تعذر الاتصال", disconnecting: "جارٍ فصل الاتصال",
};

function BrandWhatsAppStatus({ cafe }: { cafe: PlatformCafe }) {
  const sender = cafe.whatsappSender;
  if (!sender || sender.source === "unavailable") return <div className={s.whatsappSender}><strong className={s.whatsappWarning}>واتساب: تعذر قراءة حالة الربط</strong></div>;
  const connection = sender.connection;
  const validDate = connection?.updatedAt && Number.isFinite(Date.parse(connection.updatedAt));
  return <div className={s.whatsappSender}>
    <strong className={sender.source === "private" ? s.whatsappPrivate : s.whatsappPlatform}>واتساب العملاء: {sender.source === "private" ? "رقمهم الخاص" : "رقم برندة"}</strong>
    {sender.sendingPaused && <span className={s.whatsappWarning}>إرسال العلامة متوقف</span>}
    {connection ? <>
      <span>{connection.purpose === "campaigns" ? "رقم خاص للحملات" : "الرقم الخاص"}: {connectionLabels[connection.status] ?? "حالة غير معروفة"}</span>
      {connection.status === "connected" && connection.verifiedPhone && <bdi className={s.whatsappPhone} dir="ltr">+{connection.verifiedPhone}</bdi>}
      {sender.platformFallback && <span>برندة بديل عند تعذر الاتصال</span>}
      <details className={s.whatsappDetails}><summary>تفاصيل الربط</summary>
        <span>الرقم المطلوب <bdi dir="ltr">+{connection.requestedPhone}</bdi></span>
        {connection.verifiedPhone && <span>آخر رقم موثق <bdi dir="ltr">+{connection.verifiedPhone}</bdi></span>}
        <span>نسخة <bdi>Green API</bdi> <bdi dir="ltr">{connection.instanceId || "لم تُنشأ نسخة بعد"}</bdi></span>
        {validDate && <span>آخر تحديث مسجل <time dateTime={connection.updatedAt}>{date.format(new Date(connection.updatedAt))}</time></span>}
      </details>
    </> : <span>{sender.source === "private" ? "بانتظار ربط رقم العلامة" : "لا توجد نسخة خاصة مسجلة"}</span>}
  </div>;
}

function BrandCounts({ cafe }: { cafe: PlatformCafe }) {
  return <dl className={s.brandCounts}>{[
    ["بطاقات الولاء", cafe.loyaltyCardsCount], ["الأختام المسجلة", cafe.loyaltyStampsCount], ["المنتجات", cafe.productsCount],
  ].map(([label, value]) => <div key={String(label)}><dt>{label}</dt><dd>{typeof value === "number" && Number.isFinite(value) ? number.format(value) : "—"}</dd></div>)}</dl>;
}

function exportFilename(disposition: string | null, fallback: string) {
  const extended = disposition?.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i)?.[1];
  const plain = disposition?.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i);
  try {
    const filename = (extended ? decodeURIComponent(extended.trim()) : plain?.[1] ?? plain?.[2] ?? fallback).trim();
    return filename.length <= 180 && /^[\p{L}\p{N}][\p{L}\p{N} ._()-]*\.xlsx$/iu.test(filename) ? filename : fallback;
  } catch {
    return fallback;
  }
}

function BrandIdentity({ cafe, onManage }: { cafe: PlatformCafe; onManage: Props["onManage"] }) {
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  return <div className={s.identity}>
    <span className={s.avatar}>{cafe.logoUrl && failedLogo !== cafe.logoUrl
      // eslint-disable-next-line @next/next/no-img-element
      ? <img src={cafe.logoUrl} alt="" loading="lazy" width={44} height={44} onError={() => setFailedLogo(cafe.logoUrl ?? null)} />
      // eslint-disable-next-line @next/next/no-img-element
      : <img src="/brand/barndaksa-logo-brown.png" alt="شعار برندة" loading="lazy" width={44} height={44} />}</span>
    <div className={s.identityText}><button type="button" className={s.name} onClick={() => onManage(cafe)} aria-haspopup="dialog" aria-label={`فتح ملف ${cafe.name}`}><bdi>{cafe.name}</bdi></button>
      <bdi className={s.slug}>/{cafe.slug}</bdi><span className={s.account}><span>رقم الصيانة</span><bdi>{cafe.maintenanceAccountNumber || "غير مضاف"}</bdi></span>
      <span className={s.account}>دولة العلامة: {brandCountryName(cafe.phoneCountry)}</span>
      <BrandWhatsAppStatus cafe={cafe} />
    </div>
  </div>;
}

export function BrandPlanSummary({ cafe, plans }: { cafe: PlatformCafe; plans: PlatformPlan[] }) {
  const name = cafe.planName || plans.find(plan => plan.id === cafe.planId)?.name || (cafe.planId ? "باقة غير متاحة" : "بدون باقة");
  const validDate = cafe.planExpiresAt && Number.isFinite(Date.parse(cafe.planExpiresAt));
  return <div className={s.plan}>
    <strong>{name}</strong><span className={cafe.hasActivePlan ? s.planActive : s.planInactive}>{cafe.planId ? `اشتراك ${cafe.subscriptionStatus ?? (cafe.hasActivePlan ? "فعال" : "غير فعال")}` : "بدون اشتراك"}</span>
    <span className={s.expiry}>{cafe.trialAwaitingDelivery ? "جاهزة للتجهيز تبدأ مدة تجربة الباقات بعد إرسال الدخول" : cafe.subscriptionExpiryMixed ? "مواعيد مختلفة حدّد موعدًا موحدًا من الاشتراك" : validDate ? <>ينتهي في <time dateTime={cafe.planExpiresAt ?? undefined}>{date.format(new Date(cafe.planExpiresAt!))}</time></> : cafe.planId ? "بدون تاريخ انتهاء محدد" : "لم يتم تفعيل باقة"}</span>
  </div>;
}

function BrandActivity({ cafe }: { cafe: PlatformCafe }) {
  return <dl className={s.activity}>{[
    ["العروض", cafe.offersCount ?? 0], ["التوثيقات", cafe.experienceSubmissionsCount ?? 0],
    ["المكافآت", cafe.experienceRewardsCount ?? 0], ["الدعم", cafe.supportTicketsCount ?? 0],
  ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{number.format(Number(value))}</dd></div>)}</dl>;
}

function directoryStatus(cafe: PlatformCafe) {
  return cafe.signupPending && !cafe.cancellation ? "بانتظار التفعيل" : cafe.status;
}

function BrandStatus({ cafe }: { cafe: PlatformCafe }) {
  if (directoryStatus(cafe) === "بانتظار التفعيل") return <span className={s.statusPending}>بانتظار التفعيل{cafe.status === "موقوف" ? " · العلامة موقوفة" : ""}</span>;
  return <span className={cafe.status === "نشط" ? s.statusActive : s.statusStopped}><i aria-hidden="true" />{cafe.status}</span>;
}

function ManageButton({ cafe, onManage }: { cafe: PlatformCafe; onManage: Props["onManage"] }) {
  return <button type="button" className={s.manage} onClick={() => onManage(cafe)} aria-label={`إدارة ${cafe.name}`} aria-haspopup="dialog"><Settings2 aria-hidden="true" />إدارة<ChevronLeft aria-hidden="true" /></button>;
}

export function BrandDirectory({ cafes, plans, onManage, onCreate, configError }: Props) {
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("");
  const [status, setStatus] = useState("all");
  const [subscription, setSubscription] = useState("all");
  const [sort, setSort] = useState("default");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState<"directory" | "contact" | null>(null);
  const [exportMessage, setExportMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const exportPending = useRef(false);
  const countryCafes = cafes.filter(cafe => !country || (cafe.phoneCountry ?? "SA") === country);
  const pending = countryCafes.filter(cafe => directoryStatus(cafe) === "بانتظار التفعيل").length;
  const active = countryCafes.filter(cafe => directoryStatus(cafe) === "نشط").length;
  const cancelled = countryCafes.filter(cafe => Boolean(cafe.cancellation)).length;
  const subscribed = countryCafes.filter(cafe => cafe.hasActivePlan).length;
  const revenue = countryCafes.reduce((sum, cafe) => sum + cafe.totalRevenue, 0);
  const term = query.trim().toLocaleLowerCase();
  const filtered = countryCafes.filter(cafe => {
    const matchesQuery = !term || [cafe.name, cafe.ownerName, cafe.ownerPhone, cafe.ownerEmail, cafe.slug, cafe.maintenanceAccountNumber].some(value => value?.toLocaleLowerCase().includes(term));
    return matchesQuery && (status === "all" || directoryStatus(cafe) === status) && (subscription === "all" || (subscription === "active" ? Boolean(cafe.hasActivePlan) : !cafe.hasActivePlan));
  });
  if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name, "ar"));
  if (sort === "products") filtered.sort((a, b) => (b.productsCount ?? 0) - (a.productsCount ?? 0));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = Boolean(country || query || status !== "all" || subscription !== "all");
  const reset = () => { setCountry(""); setQuery(""); setStatus("all"); setSubscription("all"); setPage(1); };
  const exportBrands = async (kind: "directory" | "contact") => {
    if (exportPending.current || configError || cafes.length === 0) return;
    exportPending.current = true;
    setExporting(kind);
    setExportMessage(null);
    const reportName = kind === "contact" ? "تقرير التواصل والمتابعة" : "تقرير بيانات العلامات";
    try {
      const endpoint = kind === "contact" ? "/api/admin/brands/contact-report" : "/api/admin/brands/export";
      const response = await fetch(`${endpoint}${country ? `?country=${encodeURIComponent(country)}` : ""}`, {
        method: "GET", credentials: "same-origin", cache: "no-store", headers: { Accept: excelMime },
      });
      if (response.status === 401 || response.status === 403) {
        setExportMessage({ kind: "error", text: "تعذر التصدير لعدم توفر صلاحية الإدارة، أعد تسجيل الدخول وحاول مرة أخرى" });
        return;
      }
      if (!response.ok) {
        const payload = kind === "contact" && response.status === 503 ? await response.json().catch(() => null) : null;
        setExportMessage({ kind: "error", text: payload?.code === "report_not_installed"
          ? "تقرير التواصل والمتابعة بانتظار التفعيل في قاعدة البيانات"
          : `تعذر تجهيز ${reportName} حاول مجددًا` });
        return;
      }
      if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== excelMime) {
        throw new Error("Invalid export response");
      }
      const file = await response.blob();
      if (!file.size) throw new Error("Empty export response");
      const objectUrl = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      try {
        anchor.href = objectUrl;
        anchor.download = exportFilename(response.headers.get("content-disposition"), kind === "contact" ? "branda-activation-follow-up.xlsx" : "branda-brands.xlsx");
        anchor.hidden = true;
        document.body.appendChild(anchor);
        anchor.click();
      } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
      setExportMessage({ kind: "success", text: `بدأ تنزيل ${reportName}` });
    } catch {
      setExportMessage({ kind: "error", text: `تعذر تنزيل ${reportName} تحقق من الاتصال وحاول مجددًا` });
    } finally {
      exportPending.current = false;
      setExporting(null);
    }
  };
  const stats = [
    { label: "إجمالي العلامات", value: countryCafes.length, hint: country ? brandCountryName(country) : "علامة مسجلة على المنصة", icon: Building2 },
    { label: "العلامات النشطة", value: active, hint: `${number.format(countryCafes.length - active)} علامة غير نشطة`, icon: Check },
    { label: "الاشتراكات الفعالة", value: subscribed, hint: `${number.format(countryCafes.length - subscribed)} بدون اشتراك فعال`, icon: Layers3 },
    { label: "إجمالي إيراد الطلبات", value: revenue, hint: country ? `علامات ${brandCountryName(country)}` : "عبر جميع العلامات", icon: CircleDollarSign, currency: true },
  ];

  return <div className={s.directory} dir="rtl">
    <header className={s.header}><div><p className={s.eyebrow}><span aria-hidden="true" />إدارة المنصة</p><h1>العلامات التجارية</h1><p className={s.subtitle}>كل علامة بتفاصيلها من الاشتراك إلى الخدمات والصيانة</p></div><div className={s.headerActions}><div className={s.headerNote}><ShieldCheck aria-hidden="true" /><span>إدارة موحدة<br /><strong>لكل علاماتك</strong></span></div>
      {!configError && <>
        <button type="button" className={s.exportButton} onClick={() => exportBrands("directory")}
          disabled={!!exporting || cafes.length === 0} aria-busy={exporting === "directory"}
          aria-label="تنزيل تقرير بيانات العلامات" title="تنزيل بيانات جميع العلامات والباقات والاشتراكات">
          {exporting === "directory" ? <LoaderCircle className={s.exportSpinner} aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />}
          تقرير بيانات العلامات
        </button>
        <button type="button" className={s.exportButton} onClick={() => exportBrands("contact")}
          disabled={!!exporting || cafes.length === 0} aria-busy={exporting === "contact"}
          aria-label="تنزيل تقرير التواصل والمتابعة" title="تنزيل أرقام الملاك وحالة التفعيل وآخر نشاط">
          {exporting === "contact" ? <LoaderCircle className={s.exportSpinner} aria-hidden="true" /> : <ContactRound aria-hidden="true" />}
          تقرير التواصل والمتابعة
        </button>
      </>}
      {onCreate && !configError && <button type="button" className={s.createButton} onClick={onCreate} aria-haspopup="dialog"><Plus size={19} aria-hidden="true" />إنشاء حساب علامة</button>}</div></header>
    {!configError && exportMessage && <p className={s.exportFeedback} data-state={exportMessage.kind} role={exportMessage.kind === "error" ? "alert" : "status"}>{exportMessage.text}</p>}
    {configError ? <section className={s.error} role="alert"><Building2 aria-hidden="true" /><h2>تعذر تحميل العلامات التجارية</h2><p>{configError}</p><button type="button" className={s.manage} onClick={() => window.location.reload()}>إعادة المحاولة<ArrowLeft aria-hidden="true" /></button></section> : <>
      <section className={s.stats} aria-label="ملخص العلامات التجارية">{stats.map(({ label, value, hint, icon: Icon, currency }) => <article key={label}><div><span>{label}</span><Icon aria-hidden="true" /></div><strong><bdi>{number.format(value)}</bdi>{currency && <small>ريال</small>}</strong><p>{hint}</p></article>)}</section>
      <section className={s.panel} aria-labelledby="brand-directory-title">
        <div className={s.panelHeading}><div><h2 id="brand-directory-title">دليل العلامات</h2><p>راجع حالة العلامة وافتح ملفها لإدارة التفاصيل</p></div><span className={s.resultCount} role="status">{number.format(filtered.length)} علامة</span></div>
        <div className={s.toolbar}>
          <label className={s.select}><span>دولة العلامة</span><select aria-label="دولة العلامة" value={country} onChange={event => { setCountry(event.target.value); setPage(1); }}><BrandCountryOptions /></select></label>
          <label className={s.search}><Search aria-hidden="true" /><span className={s.srOnly}>البحث عن علامة تجارية</span><input type="search" placeholder="ابحث عن علامة أو مالك أو رقم صيانة" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
          <label className={s.select}><span>الاشتراك</span><select aria-label="حالة الاشتراك" value={subscription} onChange={event => { setSubscription(event.target.value); setPage(1); }}><option value="all">كل الاشتراكات</option><option value="active">اشتراك فعال</option><option value="inactive">بدون اشتراك فعال</option></select></label>
          <label className={s.select}><span>الترتيب</span><select aria-label="ترتيب العلامات" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}><option value="default">الترتيب الافتراضي</option><option value="name">حسب الاسم</option><option value="products">الأكثر منتجات</option></select></label>
        </div>
        <div className={s.filterRow}><div className={s.statusFilters} role="group" aria-label="حالة العلامة">{[["all", "كل العلامات", countryCafes.length], ["بانتظار التفعيل", "بانتظار التفعيل", pending], ["نشط", "النشطة", active], ["موقوف", "الموقوفة", countryCafes.length - active - pending - cancelled], ["ملغى بطلب المستخدم", "الملغاة والمؤرشفة", cancelled]].map(([value, label, count]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => { setStatus(String(value)); setPage(1); }}>{label}<span>{number.format(Number(count))}</span></button>)}</div>{hasFilters && <button type="button" className={s.reset} onClick={reset}>مسح التصفية</button>}</div>
        {visible.length > 0 ? <>
          <div className={s.desktopTable} role="region" aria-label="جدول العلامات التجارية" tabIndex={0}><table><caption className={s.srOnly}>العلامات التجارية وباقاتها ومؤشرات نشاطها</caption><thead><tr>{["العلامة ورقم الصيانة", "الباقة والاشتراك", "البطاقات والأختام والمنتجات", "النشاط والخدمات", "حالة العلامة", "الإدارة"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{visible.map(cafe => <tr key={cafe.id}>
            <td><BrandIdentity cafe={cafe} onManage={onManage} /></td><td><BrandPlanSummary cafe={cafe} plans={plans} /></td><td><BrandCounts cafe={cafe} /></td><td><BrandActivity cafe={cafe} /></td><td><BrandStatus cafe={cafe} /></td><td><ManageButton cafe={cafe} onManage={onManage} /></td>
          </tr>)}</tbody></table></div>
          <div className={s.mobileCards}>{visible.map(cafe => <article key={cafe.id} className={s.mobileCard}><BrandIdentity cafe={cafe} onManage={onManage} /><div className={s.mobilePlan}><BrandPlanSummary cafe={cafe} plans={plans} /></div><BrandCounts cafe={cafe} /><BrandActivity cafe={cafe} /><footer><span>حالة العلامة <BrandStatus cafe={cafe} /></span><ManageButton cafe={cafe} onManage={onManage} /></footer></article>)}</div>
        </> : <div className={s.empty}><Search aria-hidden="true" /><h3>{cafes.length ? "لا توجد علامات مطابقة" : "لم تُضف علامات تجارية بعد"}</h3><p>{cafes.length ? "جرّب اسمًا آخر أو غيّر خيارات التصفية" : "ستظهر العلامات هنا عند تسجيلها على المنصة"}</p>{hasFilters && <button type="button" className={s.manage} onClick={reset}>عرض كل العلامات<ArrowLeft aria-hidden="true" /></button>}</div>}
        <footer className={s.pagination}><p role="status">{filtered.length ? `عرض ${number.format((currentPage - 1) * pageSize + 1)} إلى ${number.format(Math.min(currentPage * pageSize, filtered.length))} من ${number.format(filtered.length)} علامة` : "لا توجد نتائج"}</p><nav aria-label="صفحات العلامات"><button type="button" aria-label="الصفحة السابقة" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronRight aria-hidden="true" /></button><span>صفحة <bdi>{currentPage}</bdi> من <bdi>{pages}</bdi></span><button type="button" aria-label="الصفحة التالية" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ChevronLeft aria-hidden="true" /></button></nav></footer>
      </section>
      <p className={s.footnote}><ShieldCheck aria-hidden="true" />حالة العلامة مستقلة عن صلاحية اشتراكها ويمكنك إدارة الاثنين من ملف العلامة</p>
      <p className={s.footnote}>حالة ربط واتساب حسب آخر تحديث محفوظ وقد تتغير عند التحقق من مزود الخدمة</p>
    </>}
  </div>;
}
