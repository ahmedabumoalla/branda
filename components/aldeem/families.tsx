"use client";

import { useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { getFamilies } from "@/app/actions/erp-families";
import { FamiliesWorkspace, familyViews, type FamilyView } from "@/components/erp/families/workspace";
import type { FamilySnapshot } from "@/lib/erp/families";
import { Action, aldeem as s } from "./aldeem-ui";

export function AldeemFamilies({ section }: { section: string }) {
  const [view, setView] = useState<FamilyView>();
  const [snapshot, setSnapshot] = useState<FamilySnapshot | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  async function load() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try {
      const result = await getFamilies("khayal-aldeem");
      if (result.ok) setSnapshot(result.data);
      else setError(result.message);
    } catch { setError("تعذر الاتصال حاول مرة أخرى"); }
    finally { busy.current = false; setPending(false); }
  }
  const mode = section === "producer-sales" ? "sales" : section === "producer-returns" ? "returns" : section === "producer-settlements" ? "settlements" : "accounts";
  return <section className={s.page} dir="rtl">
    <div className={s.toolbar}><Action disabled={pending} help="يعرض الاستلامات والمبيعات والمرتجعات والدفعات المسجلة فعليًا" onClick={load}><RefreshCw size={16} />{pending ? "جار التحميل" : error ? "إعادة المحاولة" : snapshot ? "تحديث" : "عرض حسابات الأسر"}</Action></div>
    {error && <p className={s.notice} role="alert">{error}</p>}
    {!snapshot && <nav className={s.tabs} aria-label="أقسام الأسر المنتجة">{familyViews.map(([id, label]) =>
      <button key={id} type="button" className={s.tab} disabled={pending} onClick={() => { setView(id); void load(); }}>{label}</button>
    )}</nav>}
    {snapshot ? <FamiliesWorkspace initialView={view} initialSnapshot={snapshot} section={mode} embedded /> : error && <div className={s.panel}><div className={s.empty}><strong>حسابات الأسر وحركة منتجاتها</strong><span>تعذر تحميل السجل يمكنك إعادة المحاولة</span></div></div>}
  </section>;
}
