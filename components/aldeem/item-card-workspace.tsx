"use client";

import Link, { useRouter } from "@/components/erp/navigation";
import { ErpFiles } from "@/components/erp/files";
import { AldeemItemCard } from "./item-card";
import { useEffect, useState } from "react";
import { Archive, ArchiveRestore, Barcode, Trash2 } from "lucide-react";
import { archiveAldeemItemAction, deleteAldeemItemAction, readAldeemItemSheetAction } from "@/app/actions/aldeem-item-units";
import type { ErpFile } from "@/lib/erp/files";
import type { AldeemItemUnits } from "@/lib/aldeem/item-units";
import { usePageCan } from "./people/page-capability";
import { AldeemDialog } from "./people/dialog";
import styles from "./operational-workspace.module.css";
import css from "./item-sheet-workspace.module.css";

// The page remounts its record view when a fresher copy of the page arrives: both mounts read the sheet once
let shared: { itemId: string; at: number; promise: ReturnType<typeof readAldeemItemSheetAction> } | null = null;
function readSheet(itemId: string) {
  if (!shared || shared.itemId !== itemId || Date.now() - shared.at > 15000) shared = { itemId, at: Date.now(), promise: readAldeemItemSheetAction(itemId) };
  return shared.promise;
}

const money = new Intl.NumberFormat("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 3 });

export function AldeemItemCardWorkspace({ itemId, canUpdate = true, canFiles = true }: { itemId: string; canUpdate?: boolean; canFiles?: boolean }) {
  const router = useRouter();
  const page = usePageCan("inventory-products");
  const mayUpdate = canUpdate && (page.owner || page.can("update"));
  const mayDelete = page.owner || page.can("delete");
  const [pending, setPending] = useState(false);
  const [units, setUnits] = useState<AldeemItemUnits | null>(null);
  const [files, setFiles] = useState<ErpFile[] | null | undefined>(undefined);
  const [unitsError, setUnitsError] = useState("");
  const [confirm, setConfirm] = useState<"archive" | "restore" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let alive = true;
    // One request for units and attachments, shared by a remount of the card a moment later
    readSheet(itemId).then(result => { if (!alive) return; if (result.ok) { setUnits(result.data.units); setFiles(result.data.files); } else { setUnitsError(result.message); setFiles(null); } })
      .catch(() => { if (alive) { setUnitsError("تعذر قراءة وحدات الصنف"); setFiles(null); } });
    return () => { alive = false; };
  }, [itemId]);
  const archived = units?.status === "inactive";

  async function run() {
    if (!confirm || busy) return;
    setBusy(true); setError("");
    try {
      if (confirm === "delete") {
        const result = await deleteAldeemItemAction(itemId);
        if (!result.ok) { setError(result.message); return; }
        shared = null;
        setConfirm(null);
        router.push("/dashboard/system/inventory/items");
        return;
      }
      const result = await archiveAldeemItemAction(itemId, confirm === "archive");
      if (!result.ok) { setError(result.message); return; }
      shared = null;
      setUnits(current => current ? { ...current, status: result.data.status } : current);
      setNotice(confirm === "archive" ? "أُرشف الصنف ولن يظهر في الكاشير والفواتير والطلبات" : "استُعيد الصنف وعاد للبيع والطلب");
      setConfirm(null);
      router.refresh();
    } catch { setError("تعذر إتمام العملية أعد المحاولة"); }
    finally { setBusy(false); }
  }

  return <section dir="rtl" className={styles.workspace}>
    <nav className={css.navigation} aria-label="إجراءات بطاقة الصنف" aria-disabled={pending} onClickCapture={event => { if (pending) { event.preventDefault(); event.stopPropagation(); } }}>
      <Link href="/dashboard/system/inventory/items">العودة للمنتجات</Link>
      {mayUpdate && <Link href={`/dashboard/system/inventory/items/${itemId}/edit`}>تعديل بيانات الصنف</Link>}
      <Link href="/dashboard/system/inventory/requisitions/new?kind=transfer">تحويل مخزني</Link>
      {mayUpdate && units && <button type="button" className={css.action} disabled={pending} onClick={() => { setError(""); setConfirm(archived ? "restore" : "archive"); }}>
        {archived ? <ArchiveRestore size={16} aria-hidden="true" /> : <Archive size={16} aria-hidden="true" />}{archived ? "استعادة الصنف" : "أرشفة الصنف"}</button>}
      {mayDelete && units && <button type="button" className={css.danger} disabled={pending} onClick={() => { setError(""); setConfirm("delete"); }}><Trash2 size={16} aria-hidden="true" />حذف الصنف</button>}
    </nav>
    {archived && <p role="status" className={css.archived}>هذا الصنف مؤرشف فلا يظهر في الكاشير والفواتير والطلبات ويبقى سجله ورصيده</p>}
    {notice && <p role="status" className={css.notice}>{notice}</p>}
    <AldeemItemCard key={itemId} itemId={itemId} onPendingChange={setPending} />
    <section className={css.units} aria-label="باركود وسعر كل وحدة">
      <header><Barcode size={18} aria-hidden="true" /><h3>باركود وسعر كل وحدة</h3>{units && <small>{units.allowPrices ? "قالب الوحدات يسمح بسعر خاص لكل وحدة" : "السعر محسوب من سعر وحدة البيع بمعامل الوحدة"}</small>}</header>
      {unitsError ? <p role="alert" className={css.error}>{unitsError}</p> : !units ? <p role="status" className={css.muted}>جار قراءة وحدات الصنف</p> :
        <div className={css.table}><table><thead><tr><th>الوحدة</th><th>المعامل</th><th>الباركود</th><th>السعر</th></tr></thead>
          <tbody>{units.units.map(unit => <tr key={unit.name}>
            <td>{unit.name}{unit.sale && <span className={css.badge}>وحدة البيع</span>}</td>
            <td>{amount.format(unit.factor)} {units.baseUnit}</td>
            <td dir="ltr">{unit.barcode ?? "—"}</td>
            <td>{money.format(unit.effectivePrice)}{unit.price != null && <span className={css.badge}>سعر خاص</span>}</td>
          </tr>)}</tbody></table></div>}
    </section>
    {files === undefined ? <p role="status" className={css.muted}>جار تحميل المرفقات</p>
      : <ErpFiles entityType="inventory_item" recordId={itemId} slug="khayal-aldeem" canWrite={canFiles && mayUpdate} initialFiles={files ?? undefined} />}
    <AldeemDialog open={!!confirm} onClose={() => { if (!busy) setConfirm(null); }}
      title={confirm === "delete" ? "حذف الصنف" : confirm === "restore" ? "استعادة الصنف" : "أرشفة الصنف"}
      icon={confirm === "delete" ? <Trash2 size={20} /> : confirm === "restore" ? <ArchiveRestore size={20} /> : <Archive size={20} />}
      footer={<div className={css.footer}>
        <button type="button" className={confirm === "delete" ? css.danger : css.primary} disabled={busy} onClick={() => void run()}>
          {busy ? "جار التنفيذ" : confirm === "delete" ? "حذف نهائي" : confirm === "restore" ? "استعادة" : "أرشفة"}</button>
        <button type="button" className={css.action} disabled={busy} onClick={() => setConfirm(null)}>إلغاء</button></div>}>
      <p className={css.confirm}>{confirm === "delete" ? "يُحذف الصنف نهائيًا مع إعداداته فقط إذا لم تُسجَّل له أي حركة أو مستند وإلا فأرشفه ليبقى سجله"
        : confirm === "restore" ? "يعود الصنف للظهور في الكاشير والفواتير وطلبات الفروع" : "يتوقف الصنف عن الظهور في الكاشير والفواتير وطلبات الفروع ويبقى سجله ورصيده وحركاته"}</p>
      {error && <p role="alert" className={css.error}>{error}</p>}
    </AldeemDialog>
  </section>;
}
