"use client";
import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, CircleAlert, CircleCheck, Eye, Plus, Search, Pencil, Trash2, UsersRound, X } from "lucide-react";
import { executeBrandFinanceAction } from "@/app/actions/brand-finance";
import { AldeemCustomerForm } from "@/components/finance/aldeem-customer-form";
import { manageAldeemCustomer, readAldeemCustomerDirectory, saveAldeemCustomerAction, type AldeemCustomerDirectory, type AldeemCustomerDirectoryRow } from "@/app/actions/aldeem-customer-save";
import customerDesign from "@/components/finance/aldeem-customer-form.module.css";
import { Modal } from "@/components/aldeem/aldeem-modal";
import type { FinanceParty } from "@/lib/finance/brand-finance";
import styles from "./aldeem-sales-register.module.css";
import { readAldeemCustomerAccount } from "@/app/actions/aldeem-pos";
import type { AldeemCustomerAccount } from "@/lib/aldeem/pos";
import { AldeemCustomerAccountView } from "./aldeem-customer-account";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { collectPages } from "@/lib/export/aldeem-report";

const locale = "ar-SA-u-nu-latn";
const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const count = new Intl.NumberFormat(locale).format;
const PAGE = 20;
// The archive state lives in the customer's details; the edit form never carries it, the database keeps it on save
const archiveKeys = new Set(["archived", "archivedAt", "archivedBy"]);
const editable = (party: AldeemCustomerDirectoryRow): FinanceParty => ({ ...party, details: Object.fromEntries(Object.entries(party.details ?? {}).filter(([key]) => !archiveKeys.has(key))) as FinanceParty["details"] });

export function AldeemCustomers() {
  const customersPage = usePageCan("customer-management");
  const [ask, confirmElement] = useAldeemConfirm();
  const [account, setAccount] = useState<AldeemCustomerAccount | null>(null), [opening, setOpening] = useState<string | null>(null);
  async function openAccount(id: string) {
    if (opening) return;
    setOpening(id); setError("");
    try { const result = await readAldeemCustomerAccount(id); if (result.ok) setAccount(result.data); else setError(result.message); }
    catch { setError("تعذر قراءة حساب العميل أعد المحاولة"); }
    finally { setOpening(null); }
  }
  const [query, setQuery] = useState("");
  // The page opens with the current customers at once; the archive is a separate view of the same register
  const [request, setRequest] = useState({ query: "", archived: false, revision: 1 });
  const [data, setData] = useState<AldeemCustomerDirectory | null>(null), [loading, setLoading] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const [editing, setEditing] = useState<FinanceParty | "new" | null>(null), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState("");
  const saveIdentity = useRef({ signature: "", id: "" });
  const rows = data?.rows ?? [];
  useEffect(() => {
    if (request.revision === 0) return;
    let current = true;
    queueMicrotask(() => {
      if (!current) return;
      setLoading(true); setError("");
      void readAldeemCustomerDirectory({ query: request.query, archived: request.archived, offset: 0, limit: PAGE }).then(result => {
        if (!current) return;
        if (result.ok) setData(result.data); else setError(result.message);
      }).catch(() => { if (current) setError("تعذر عرض العملاء أعد المحاولة"); }).finally(() => { if (current) setLoading(false); });
    });
    return () => { current = false; };
  }, [request]);
  const search = (value = query) => setRequest(previous => ({ ...previous, query: value.trim(), revision: previous.revision + 1 }));
  const showArchive = (archived: boolean) => { if (archived === request.archived) return; setNotice(""); setRequest(previous => ({ ...previous, archived, revision: previous.revision + 1 })); };
  const reload = () => setRequest(previous => ({ ...previous, revision: previous.revision + 1 }));
  async function loadMore() {
    if (loading || !data) return;
    setLoading(true); setError("");
    try {
      const result = await readAldeemCustomerDirectory({ query: request.query, archived: request.archived, offset: data.rows.length, limit: PAGE });
      if (!result.ok) { setError(result.message); return; }
      setData(previous => previous ? { ...result.data, rows: [...new Map([...previous.rows, ...result.data.rows].map(row => [row.id, row])).values()] } : result.data);
    } catch { setError("تعذر تحميل المزيد من العملاء أعد المحاولة"); }
    finally { setLoading(false); }
  }
  async function manage(action: "archive" | "restore" | "delete", party: AldeemCustomerDirectoryRow) {
    if (working) return;
    const message = {
      archive: `أرشفة ${party.name}؟ يختفي من الكاشير ومن اختيار العملاء في الفواتير وعروض الأسعار ويبقى سجله وفواتيره ونقاطه كما هي`,
      restore: `استعادة ${party.name}؟ يعود ظاهرًا في الكاشير واختيار العملاء`,
      delete: `حذف ${party.name} نهائيًا؟ يُحذف العميل الذي لا يملك أي فاتورة أو دفعة أو نقاط أو سجل ولا يمكن التراجع عن الحذف`,
    }[action];
    if (!await ask(message, { archive: "أرشفة العميل", restore: "استعادة العميل", delete: "حذف العميل" }[action])) return;
    setWorking(party.id); setError(""); setNotice("");
    try {
      const result = await manageAldeemCustomer(action, party.id);
      if (!result.ok) { setError(result.message); return; }
      setNotice({ archive: `تمت أرشفة ${party.name} ويمكن استعادته من الأرشيف`, restore: `تمت استعادة ${party.name}`, delete: `تم حذف ${party.name}` }[action]);
      reload();
    } catch { setError("تعذر تأكيد تنفيذ الطلب حدّث القائمة للتحقق"); }
    finally { setWorking(null); }
  }
  const credit = (party: FinanceParty) => party.details?.creditEnabled === "true";
  const archivedView = request.archived;
  const canArchive = customersPage.can("update"), canDelete = customersPage.can("delete");
  const shownTotal = data ? (archivedView ? data.archivedTotal : data.total) : 0;
  return <div className={styles.page}>
    <header className={styles.toolbar}>
      <div><p>بيانات التواصل والعناوين وسياسة البيع الآجل لكل عميل مع أرشيف العملاء المتوقفين</p></div>
      {customersPage.can("create") && <div className={styles.toolbarActions}><button type="button" className={styles.primary} onClick={() => { setSaveError(""); setEditing("new"); }}><Plus size={17} aria-hidden="true" />إضافة عميل</button></div>}
    </header>
    <div className={styles.body}>
      <section className={styles.filters} aria-label="البحث عن العملاء">
        <div className={styles.filterRow}>
          <div className={styles.segment} role="group" aria-label="حالة العملاء">
            <button type="button" aria-pressed={!archivedView} onClick={() => showArchive(false)}><UsersRound size={16} aria-hidden="true" />العملاء الحاليون{data ? ` (${count(data.total)})` : ""}</button>
            <button type="button" aria-pressed={archivedView} onClick={() => showArchive(true)}><Archive size={16} aria-hidden="true" />الأرشيف{data ? ` (${count(data.archivedTotal)})` : ""}</button>
          </div>
        </div>
        <form className={styles.filterRow} role="search" onSubmit={event => { event.preventDefault(); search(); }}>
          <label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" aria-label="البحث عن العميل" placeholder="اسم العميل أو رقمه أو الباركود" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" className={styles.clearSearch} aria-label="مسح البحث" onClick={() => { setQuery(""); search(""); }}><X size={15} aria-hidden="true" /></button>}</label>
          <button type="submit" className={styles.ghost} disabled={loading}><Search size={16} aria-hidden="true" />{loading ? "جار البحث" : query.trim() ? "بحث" : archivedView ? "عرض الأرشيف" : "عرض أحدث العملاء"}</button>
          <AldeemReportExport end disabled={!rows.length} build={async () => {
            // Every customer of the view on screen, 500 at a time through the same register reader
            const all = await collectPages(async from => {
              const result = await readAldeemCustomerDirectory({ query: request.query, archived: archivedView, offset: from, limit: 500 });
              if (!result.ok) throw new Error(result.message);
              return { rows: result.data.rows, more: result.data.rows.length >= 500 };
            });
            return { title: archivedView ? "أرشيف العملاء" : "العملاء", filters: [archivedView ? "العملاء المؤرشفون" : "العملاء الحاليون", request.query ? `البحث: ${request.query}` : null],
              columns: ["العميل", "الجوال", "البريد الإلكتروني", "البيع الآجل", { label: "الحد الائتماني", kind: "money" }, { label: "مدة السداد بالأيام", kind: "number" }, "الحالة", { label: "تاريخ الأرشفة", kind: "datetime" }],
              rows: all.rows.map(party => [party.name, party.phone || null, party.email || null, credit(party) ? "مفعّل" : "غير مفعّل", credit(party) ? Number(party.details?.creditLimit ?? 0) : null, credit(party) ? Number(party.details?.creditDays ?? 0) : null, party.archived ? "مؤرشف" : "نشط", party.archived ? party.archivedAt : null]),
              notes: [all.capped ? `يعرض الملف أول ${all.rows.length} عميل ضيّق البحث لاستخراج البقية` : null, archivedView ? "العميل المؤرشف لا يظهر في الكاشير ولا في اختيار العملاء ويبقى سجله كاملًا" : null] };
          }} />
        </form>
      </section>
      {notice && <div role="status" className={styles.notice}><CircleCheck size={18} aria-hidden="true" /><span>{notice}</span></div>}
      {error && <div role="alert" className={styles.error}><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button type="button" className={styles.ghost} disabled={loading} onClick={() => { setError(""); reload(); }}>تحديث القائمة</button></div>}
      <section hidden={!data && !!error} className={styles.register} aria-label="عملاء الديم" aria-busy={loading}>
        {!data && !error ? <div className={styles.skeletonTable} role="status" aria-label="جار تحميل العملاء">{[0, 1, 2, 3, 4].map(index => <span key={index} />)}</div>
          : rows.length > 0 && <div className={styles.tableScroll} role="region" tabIndex={0} aria-label="جدول العملاء"><table>
            <thead><tr><th scope="col">العميل</th><th scope="col">البريد الإلكتروني</th><th scope="col">البيع الآجل</th><th scope="col" className={styles.end}>الحد الائتماني</th><th scope="col">مدة السداد</th><th scope="col">الحالة</th><th scope="col"><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
            <tbody>{rows.map(party => <tr key={party.id}>
              <td><span className={styles.customer}><i aria-hidden="true">{party.name.slice(0, 1)}</i><span><strong>{party.name}</strong>{party.phone && <small dir="ltr">{party.phone}</small>}</span></span></td>
              <td>{party.email ? <span dir="ltr">{party.email}</span> : "—"}</td>
              <td><span className={styles.grade} data-grade={credit(party) ? "paid" : "refunded"}>{credit(party) ? "مفعّل" : "غير مفعّل"}</span></td>
              <td className={`${styles.money} ${styles.end}`}>{credit(party) ? `${money(Number(party.details?.creditLimit ?? 0))} ر س` : "—"}</td>
              <td>{credit(party) ? `${count(Number(party.details?.creditDays ?? 0))} يوم` : "—"}</td>
              <td><span className={styles.grade} data-grade={party.archived ? "archived" : "active"}>{party.archived ? "مؤرشف" : "نشط"}</span></td>
              <td><div className={styles.rowActions}>
                <button type="button" className={styles.rowButton} disabled={!!opening} aria-busy={opening === party.id} onClick={() => void openAccount(party.id)}><Eye size={15} aria-hidden="true" />{opening === party.id ? "جار الفتح" : "حساب العميل"}</button>
                {customersPage.can("update") && !party.archived && <button type="button" className={styles.rowButton} onClick={() => { setSaveError(""); setEditing(editable(party)); }}><Pencil size={15} aria-hidden="true" />تعديل</button>}
                {canArchive && <button type="button" className={styles.rowButton} disabled={!!working} aria-busy={working === party.id} onClick={() => void manage(party.archived ? "restore" : "archive", party)}>{party.archived ? <ArchiveRestore size={15} aria-hidden="true" /> : <Archive size={15} aria-hidden="true" />}{party.archived ? "استعادة" : "أرشفة"}</button>}
                {canDelete && <button type="button" className={styles.rowButton} data-tone="danger" disabled={!!working} title={party.deletable === false ? "للعميل سجل في النظام فلا يحذف ويمكن أرشفته" : undefined} onClick={() => void manage("delete", party)}><Trash2 size={15} aria-hidden="true" />حذف</button>}
              </div></td>
            </tr>)}</tbody>
          </table></div>}
        {data && !loading && !rows.length && <div className={styles.empty}>
          <span className={styles.emptyIcon}>{archivedView ? <Archive size={30} strokeWidth={1.5} aria-hidden="true" /> : <UsersRound size={30} strokeWidth={1.5} aria-hidden="true" />}</span>
          <h3>{request.query ? "لا يوجد عميل مطابق" : archivedView ? "لا يوجد عملاء في الأرشيف" : "لا يوجد عملاء بعد"}</h3>
          <p role="status">{request.query ? "جرّب اسمًا آخر أو رقم الجوال أو كود العميل" : archivedView ? "يظهر هنا العملاء الذين تمت أرشفتهم مع إمكانية استعادتهم" : "أضف أول عميل لتسجيل بياناته وسياسة البيع الآجل له"}</p>
          {request.query ? <button type="button" className={styles.ghost} onClick={() => { setQuery(""); search(""); }}>مسح البحث</button>
            : !archivedView && customersPage.can("create") && <button type="button" className={styles.primary} onClick={() => { setSaveError(""); setEditing("new"); }}><Plus size={17} aria-hidden="true" />إضافة عميل</button>}
        </div>}
        {data && rows.length > 0 && <footer className={styles.footer}><span>{count(rows.length)} من {count(shownTotal)} عميل{request.query ? " مطابق للبحث" : ""}</span>{rows.length % PAGE === 0 && rows.length < shownTotal && <button type="button" className={styles.ghost} disabled={loading} onClick={() => void loadMore()}>{loading ? "جار التحميل" : "تحميل المزيد"}</button>}</footer>}
      </section>
    </div>
    <Modal open={editing !== null} title={editing === "new" ? "إضافة عميل" : "تعديل العميل"} onClose={() => { if (!saving) setEditing(null); }} panelClassName={customerDesign.dialog}>
      {editing && <AldeemCustomerForm values={editing === "new" ? {} : editing} pending={saving} error={saveError} onCancel={() => { if (!saving) setEditing(null); }} onSaved={() => { setEditing(null); setNotice(""); if (request.archived) showArchive(false); else reload(); }} onSubmit={async (operation, payload) => {
        setSaving(true); setSaveError("");
        const signature = JSON.stringify(payload);
        if (saveIdentity.current.signature !== signature) saveIdentity.current = { signature, id: crypto.randomUUID() };
        try { const result = operation === "party" ? await saveAldeemCustomerAction(payload, saveIdentity.current.id) : await executeBrandFinanceAction({ operation, payload, requestId: saveIdentity.current.id }, "khayal-aldeem"); if (!result.ok) { setSaveError(result.message); return false; } saveIdentity.current = { signature: "", id: "" }; return true; }
        catch { setSaveError("تعذر تأكيد حفظ العميل أعد المحاولة"); return false; }
        finally { setSaving(false); }
      }} />}
    </Modal>
    {account && <Modal open title="حساب العميل" onClose={() => setAccount(null)} panelClassName={customerDesign.dialog}><AldeemCustomerAccountView account={account} exportable /></Modal>}
    {confirmElement}
  </div>;
}
