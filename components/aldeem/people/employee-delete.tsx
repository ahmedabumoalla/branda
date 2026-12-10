"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2Off, Lock, Trash2 } from "lucide-react";
import { AldeemDialog } from "./dialog";
import { deleteAldeemEmployeeAction, readAldeemEmployeeLinksAction, unlinkAldeemEmployeeAction } from "@/app/actions/aldeem-people";
import type { EmployeeLinks } from "@/lib/data/aldeem-people";
import { invalidateAldeem } from "@/lib/aldeem/client-cache";
import p from "./people.module.css";

const count = (value: number) => value.toLocaleString("ar-SA");

/** «حذف الموظف»: every place the employee is linked with a button to remove it, then delete, or delete with all data.
 *  Approved records (financial entries or decided requests) show as locked: such an employee is deactivated, not deleted */
export function EmployeeDeleteDialog({ id, name, onClose, onDeleted }: { id: string; name: string; onClose: () => void; onDeleted: () => void }) {
  const [data, setData] = useState<EmployeeLinks | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(async () => {
    const result = await readAldeemEmployeeLinksAction(id);
    if (result.ok) { setData(result.data); setError(""); } else setError(result.message);
  }, [id]);
  useEffect(() => { let live = true; readAldeemEmployeeLinksAction(id).then(result => { if (!live) return; if (result.ok) setData(result.data); else setError(result.message); }, () => { if (live) setError("تعذر الاتصال أعد فتح النافذة"); }); return () => { live = false; }; }, [id]);

  async function unlink(key: string) {
    setWorking(key); setError(""); setConfirmAll(false);
    try {
      const result = await unlinkAldeemEmployeeAction(id, key);
      if (result.ok) setData(result.data); else setError(result.message);
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { setWorking(null); }
  }
  async function remove(purge: boolean) {
    setWorking(purge ? "all" : "delete"); setError("");
    try {
      const result = await deleteAldeemEmployeeAction(id, null, purge);
      if (!result.ok) { setError(result.message); await load(); return; }
      invalidateAldeem("people:");
      onDeleted();
    } catch { setError("تعذر الاتصال حاول مجددًا"); }
    finally { setWorking(null); }
  }

  const links = data?.links ?? [];
  const locked = links.filter(link => link.locked > 0);
  const busy = working !== null;
  return <AldeemDialog open title="حذف الموظف" subtitle={name} icon={<Trash2 size={22} />} size="lg" onClose={() => { if (!busy) onClose(); }}
    footer={data && <div className={p.windowActions}>
      {!links.length
        ? <button type="button" className={p.danger} disabled={busy} onClick={() => void remove(false)}><Trash2 size={16} aria-hidden="true" />{working === "delete" ? "جار الحذف" : "تأكيد حذف الموظف"}</button>
        : <button type="button" className={p.danger} disabled={busy || locked.length > 0} onClick={() => { if (confirmAll) void remove(true); else setConfirmAll(true); }}>
          <Trash2 size={16} aria-hidden="true" />{working === "all" ? "جار حذف الموظف وبياناته" : confirmAll ? "تأكيد الحذف النهائي لكل البيانات" : "حذف الموظف وكل بياناته"}</button>}
      <button type="button" className={p.secondary} disabled={busy} onClick={onClose}>إلغاء</button>
    </div>}>
    <div className={p.deleteBody}>
      {!data && !error && <div className={p.skeleton} style={{ height: 140 }} aria-busy="true" />}
      {data && !links.length && <p className={p.hint}>لا توجد سجلات مرتبطة بالموظف. يُحذف ملفه وإعداداته نهائيًا، ويتوقف دخوله، ويُزال من خانة المدير المباشر عند من يتبعونه</p>}
      {links.length > 0 && <>
        <p className={p.hint}>{locked.length ? "للموظف سجلات معتمدة لا تُحذف، فيبقى ملفه وسجله كما هو ويمكن تعطيله من ملفه ليتوقف دخوله" : "الموظف مرتبط بالأماكن التالية. أزل كل ارتباط بزره، أو احذف الموظف مع كل بياناته مرة واحدة. الحذف نهائي ولا يمكن التراجع عنه"}</p>
        <ul className={p.linkList}>{links.map(link => <li key={link.key} className={p.linkRow} data-locked={link.removable === 0}>
          <div><strong>{link.label}</strong>
            <small>{link.removable > 0 && `${count(link.removable)} ${locked.length ? "سجل" : link.action === "detach" ? "يُفك ارتباطها" : "تُحذف"}`}{link.removable > 0 && link.locked > 0 && " · "}{link.locked > 0 && `${count(link.locked)} معتمدة ومحمية`}</small>
            {link.note && (link.locked > 0 || link.action === "detach") && <small className={p.linkNote}>{link.note}</small>}</div>
          {/* With approved records the employee stays, so nothing else of his history is offered for removal */}
          {link.removable > 0 && !locked.length
            ? <button type="button" className={p.action} disabled={busy} onClick={() => void unlink(link.key)}>{link.action === "detach" ? <Link2Off size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}{working === link.key ? "جار التنفيذ" : link.action === "detach" ? "فك الارتباط" : "حذف السجلات"}</button>
            : link.locked > 0 ? <span className={p.linkLocked}><Lock size={14} aria-hidden="true" />مقفل</span> : null}
        </li>)}</ul>
        {locked.length > 0 && <p className={p.error} role="status">لا يُحذف الموظف لأن له سجلات معتمدة في {locked.map(link => link.label).join(" و")}، وعطّله من ملفه بدلًا من حذفه</p>}
        {confirmAll && <p className={p.error} role="alert">سيُحذف الموظف وكل سجلاته المذكورة نهائيًا. اضغط الزر مرة أخرى للتأكيد</p>}
      </>}
      {error && <p className={p.error} role="alert">{error}</p>}
    </div>
  </AldeemDialog>;
}
