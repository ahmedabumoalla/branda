"use client";

import { useCallback, useState } from "react";
import { ArrowLeft, CheckCircle2, MapPin, PackageCheck, Truck, UserRound } from "lucide-react";
import { readCourierBoardAction } from "@/app/actions/aldeem-transfers";
import type { CourierRow } from "@/lib/aldeem/transfers";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import type { AldeemReport } from "@/lib/export/aldeem-report";
import { invalidateAldeem, useAldeemRead } from "@/lib/aldeem/client-cache";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import p from "@/components/aldeem/people/people.module.css";
import s from "./transfers.module.css";
import { TransferWindow } from "./transfers-workspace";

const count = (value: number) => value.toLocaleString("ar-SA");
const when = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "";
/** Where the order stands for the courier */
function stage(row: CourierRow): { label: string; tone: "gold" | "violet" | "green" | "muted" } {
  if (row.status === "received") return { label: "استلمه الفرع", tone: "green" };
  if (row.status !== "dispatched") return { label: "مغلق", tone: "muted" };
  if (row.deliveredAt) return { label: "سُلّم بانتظار تأكيد الفرع", tone: "green" };
  if (row.pickedUpAt) return { label: "معك في الطريق", tone: "violet" };
  return { label: row.assigned ? "مسند إليك بانتظار الاستلام" : "بانتظار مندوب", tone: "gold" };
}

/** «مندوب التوصيل بين الفروع»: workshop orders on the road. The courier confirms pickup from the workshop and handover
 *  to the branch; the branch then confirms receipt and any shortage. The database checks the page ticks on every step */
export function AldeemCourierBoard() {
  const page = usePageCan("workshop-courier");
  const [tab, setTab] = useState<"road" | "done">("road");
  const [openId, setOpenId] = useState<string | null>(null);
  const read = useAldeemRead("transfers:courier", readCourierBoardAction);
  const rows = read.data;
  const road = (rows ?? []).filter(row => row.status === "dispatched" && !row.deliveredAt);
  const done = (rows ?? []).filter(row => !(row.status === "dispatched" && !row.deliveredAt));
  const shown = tab === "road" ? road : done;
  const changed = useCallback(() => invalidateAldeem("transfers:"), []);

  function report(): AldeemReport {
    return { title: tab === "road" ? "طلبات التوصيل على الطريق" : "سجل التوصيل",
      columns: ["الرقم", "من", "إلى", "الفرع", { label: "عدد الأصناف", kind: "number" }, "الحالة", { label: "الإرسال", kind: "datetime" }, { label: "الاستلام من المعمل", kind: "datetime" }, { label: "التسليم للفرع", kind: "datetime" }],
      rows: shown.map(row => [`#${row.number}`, row.source, row.target, row.targetBranch, row.lines, stage(row).label, row.dispatchedAt, row.pickedUpAt, row.deliveredAt]) };
  }

  return <div className={p.page} dir="rtl">
    <header className={p.hero}>
      <div className={p.heroText}>
        <span className={p.eyebrow}><Truck size={16} aria-hidden="true" />المعمل</span>
        <h1>مندوب التوصيل بين الفروع</h1>
        <p>استلم طلبات الفروع الجاهزة من المعمل وسلّمها للفرع ثم يؤكد الفرع الاستلام ومطابقة الكميات</p>
      </div>
    </header>

    <section className={p.stats} aria-label="ملخص التوصيل">
      <article className={p.stat}><span><Truck size={21} aria-hidden="true" /></span><div><strong>{rows ? count(road.filter(row => !row.pickedUpAt).length) : "—"}</strong><small>بانتظار الاستلام من المعمل</small></div></article>
      <article className={p.stat}><span><MapPin size={21} aria-hidden="true" /></span><div><strong>{rows ? count(road.filter(row => row.pickedUpAt).length) : "—"}</strong><small>معك في الطريق</small></div></article>
      <article className={p.stat}><span><PackageCheck size={21} aria-hidden="true" /></span><div><strong>{rows ? count(done.length) : "—"}</strong><small>سلّمتها خلال 30 يومًا</small></div></article>
    </section>

    <div className={s.toolbarRow}>
      <nav className={p.filters} aria-label="طلبات التوصيل">
        <button type="button" aria-pressed={tab === "road"} onClick={() => setTab("road")}>على الطريق</button>
        <button type="button" aria-pressed={tab === "done"} onClick={() => setTab("done")}>سجل التوصيل</button>
      </nav>
      <AldeemReportExport end disabled={!shown.length} build={async () => report()} />
    </div>

    {read.error && <p className={p.error} role="alert">{read.error}</p>}
    {!page.can("update") && <p className={s.muted} role="status">تعرض الطلبات للاطلاع وتأكيد الاستلام والتسليم يحتاج صلاحية التعديل في صفحة المندوب</p>}
    {!rows ? <div className={p.skeleton} role="status" aria-label="جار تحميل طلبات التوصيل" aria-busy="true" />
      : shown.length ? <div className={p.grid}>{shown.map(row => { const state = stage(row); return <article key={row.id} className={p.card}>
        <div className={p.cardHead}><span className={p.badgeIcon} aria-hidden="true"><Truck size={22} /></span>
          <div className={p.cardTitle}><h3>طلب #{row.number}</h3><p className={s.flow}>{row.source}<ArrowLeft size={14} aria-label="إلى" />{row.target}</p></div></div>
        <div className={p.chips}><span className={s.state} data-tone={state.tone}>{state.label}</span>{row.targetBranch && <span className={p.chip}><MapPin size={13} aria-hidden="true" />{row.targetBranch}</span>}</div>
        <dl className={p.meta}>
          <div><dt>الأصناف المرسلة</dt><dd>{count(row.lines)}</dd></div>
          <div><dt>أرسله</dt><dd>{row.dispatchedBy ?? "—"} · {when(row.dispatchedAt)}</dd></div>
          {row.targetAddress && <div><dt>عنوان الاستلام</dt><dd>{row.targetAddress}</dd></div>}
          {row.pickedUpAt && <div><dt>استلمته من المعمل</dt><dd>{when(row.pickedUpAt)}</dd></div>}
          {row.deliveredAt && <div><dt>سلّمته للفرع</dt><dd>{when(row.deliveredAt)}</dd></div>}
        </dl>
        <div className={p.cardActions}><button type="button" className={p.action} onClick={() => setOpenId(row.id)}>
          {row.status === "dispatched" && !row.pickedUpAt && page.can("update") ? <><UserRound size={15} aria-hidden="true" />فتح الطلب وتأكيد الاستلام</>
            : row.status === "dispatched" && row.mine && !row.deliveredAt && page.can("update") ? <><PackageCheck size={15} aria-hidden="true" />فتح الطلب وتأكيد التسليم</>
            : <><CheckCircle2 size={15} aria-hidden="true" />عرض الطلب</>}</button></div>
      </article>; })}</div>
      : <div className={p.empty}><span><Truck size={28} aria-hidden="true" /></span><h2>{tab === "road" ? "لا توجد طلبات على الطريق" : "لا يوجد توصيل مسجل بعد"}</h2>
        <p>{tab === "road" ? "تظهر هنا طلبات الفروع بعد أن يجهزها المعمل ويرسلها" : "تظهر هنا الطلبات التي سلّمتها خلال آخر 30 يومًا"}</p></div>}

    {openId && <TransferWindow key={openId} id={openId} scope="workshop" may={() => false} showCost={false} trail={false} onClose={() => setOpenId(null)} onChanged={changed} />}
  </div>;
}
