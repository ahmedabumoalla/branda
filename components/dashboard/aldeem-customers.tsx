"use client";
import { useEffect, useRef, useState } from "react";
import { CircleAlert, Eye, Plus, Search, Pencil, UsersRound, X } from "lucide-react";
import { searchAldeemCustomersPage, searchAldeemInvoiceCustomers } from "@/app/actions/aldeem-invoice-lookups";
import { executeBrandFinanceAction } from "@/app/actions/brand-finance";
import { AldeemCustomerForm } from "@/components/finance/aldeem-customer-form";
import { saveAldeemCustomerAction } from "@/app/actions/aldeem-customer-save";
import customerDesign from "@/components/finance/aldeem-customer-form.module.css";
import { Modal } from "@/components/aldeem/aldeem-modal";
import type { FinanceParty } from "@/lib/finance/brand-finance";
import styles from "./aldeem-sales-register.module.css";
import { readAldeemCustomerAccount } from "@/app/actions/aldeem-pos";
import type { AldeemCustomerAccount } from "@/lib/aldeem/pos";
import { AldeemCustomerAccountView } from "./aldeem-customer-account";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { collectPages } from "@/lib/export/aldeem-report";

const locale = "ar-SA-u-nu-latn";
const money = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format;
const count = new Intl.NumberFormat(locale).format;

export function AldeemCustomers() {
  const customersPage = usePageCan("customer-management");
  const [account, setAccount] = useState<AldeemCustomerAccount | null>(null), [opening, setOpening] = useState<string | null>(null);
  async function openAccount(id: string) {
    if (opening) return;
    setOpening(id); setError("");
    try { const result = await readAldeemCustomerAccount(id); if (result.ok) setAccount(result.data); else setError(result.message); }
    catch { setError("تعذر قراءة حساب العميل أعد المحاولة"); }
    finally { setOpening(null); }
  }
  const [query, setQuery] = useState("");
  // The page opens with the latest customers at once
  const [request, setRequest] = useState({ query: "", revision: 1 });
  const [rows, setRows] = useState<FinanceParty[]>([]), [loaded, setLoaded] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [editing, setEditing] = useState<FinanceParty | "new" | null>(null), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState("");
  const saveIdentity = useRef({ signature: "", id: "" });
  useEffect(() => {
    if (request.revision === 0) return;
    let current = true;
    queueMicrotask(() => {
      if (!current) return;
      setLoading(true); setError("");
      void searchAldeemInvoiceCustomers(request.query).then(result => {
        if (!current) return;
        if (result.ok) { setRows(result.data); setLoaded(true); } else setError(result.message);
      }).catch(() => { if (current) setError("تعذر عرض العملاء أعد المحاولة"); }).finally(() => { if (current) setLoading(false); });
    });
    return () => { current = false; };
  }, [request]);
  const search = (value = query) => setRequest(previous => ({ query: value.trim(), revision: previous.revision + 1 }));
  const credit = (party: FinanceParty) => party.details?.creditEnabled === "true";
  return <div className={styles.page}>
    <header className={styles.toolbar}>
      <div><p>بيانات التواصل والعناوين وسياسة البيع الآجل لكل عميل</p></div>
      {customersPage.can("create") && <div className={styles.toolbarActions}><button type="button" className={styles.primary} onClick={() => { setSaveError(""); setEditing("new"); }}><Plus size={17} aria-hidden="true" />إضافة عميل</button></div>}
    </header>
    <div className={styles.body}>
      <section className={styles.filters} aria-label="البحث عن العملاء">
        <form className={styles.filterRow} role="search" onSubmit={event => { event.preventDefault(); search(); }}>
          <label className={styles.search}><Search size={17} aria-hidden="true" /><input type="search" aria-label="البحث عن العميل" placeholder="اسم العميل أو رقمه أو الباركود" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} />{query && <button type="button" className={styles.clearSearch} aria-label="مسح البحث" onClick={() => { setQuery(""); search(""); }}><X size={15} aria-hidden="true" /></button>}</label>
          <button type="submit" className={styles.ghost} disabled={loading}><Search size={16} aria-hidden="true" />{loading ? "جار البحث" : query.trim() ? "بحث" : "عرض أحدث العملاء"}</button>
          <AldeemReportExport end disabled={!rows.length} build={async () => {
            // Every customer the search matches, 500 at a time through the paged reader; until it exists in the database the shown rows stay
            let paged = true;
            const all = await collectPages(async from => {
              const result = await searchAldeemCustomersPage(request.query, from);
              if (!result.ok) { if (from) throw new Error(result.message); paged = false; return { rows, more: false }; }
              return { rows: result.data, more: result.data.length >= 500 };
            });
            return { title: "العملاء", filters: [request.query ? `البحث: ${request.query}` : "كل العملاء"],
            columns: ["العميل", "الجوال", "البريد الإلكتروني", "البيع الآجل", { label: "الحد الائتماني", kind: "money" }, { label: "مدة السداد بالأيام", kind: "number" }],
            rows: all.rows.map(party => [party.name, party.phone || null, party.email || null, credit(party) ? "مفعّل" : "غير مفعّل", credit(party) ? Number(party.details?.creditLimit ?? 0) : null, credit(party) ? Number(party.details?.creditDays ?? 0) : null]),
            notes: [!paged ? `يعرض الملف أول ${rows.length} عميل كما في الشاشة` : all.capped ? `يعرض الملف أول ${all.rows.length} عميل ضيّق البحث لاستخراج البقية` : null] }; }} />
        </form>
      </section>
      {error && <div role="alert" className={styles.error}><CircleAlert size={18} aria-hidden="true" /><span>{error}</span><button type="button" className={styles.ghost} disabled={loading} onClick={() => search()}>إعادة المحاولة</button></div>}
      <section hidden={!loaded && !!error} className={styles.register} aria-label="عملاء الديم" aria-busy={loading}>
        {!loaded && !error ? <div className={styles.skeletonTable} role="status" aria-label="جار تحميل العملاء">{[0, 1, 2, 3, 4].map(index => <span key={index} />)}</div>
          : rows.length > 0 && <div className={styles.tableScroll} role="region" tabIndex={0} aria-label="جدول العملاء"><table>
            <thead><tr><th scope="col">العميل</th><th scope="col">البريد الإلكتروني</th><th scope="col">البيع الآجل</th><th scope="col" className={styles.end}>الحد الائتماني</th><th scope="col">مدة السداد</th><th scope="col"><span className={styles.srOnly}>إجراءات</span></th></tr></thead>
            <tbody>{rows.map(party => <tr key={party.id}>
              <td><span className={styles.customer}><i aria-hidden="true">{party.name.slice(0, 1)}</i><span><strong>{party.name}</strong>{party.phone && <small dir="ltr">{party.phone}</small>}</span></span></td>
              <td>{party.email ? <span dir="ltr">{party.email}</span> : "—"}</td>
              <td><span className={styles.grade} data-grade={credit(party) ? "paid" : "refunded"}>{credit(party) ? "مفعّل" : "غير مفعّل"}</span></td>
              <td className={`${styles.money} ${styles.end}`}>{credit(party) ? `${money(Number(party.details?.creditLimit ?? 0))} ر س` : "—"}</td>
              <td>{credit(party) ? `${count(Number(party.details?.creditDays ?? 0))} يوم` : "—"}</td>
              <td><div className={styles.rowActions}>
                <button type="button" className={styles.rowButton} disabled={!!opening} aria-busy={opening === party.id} onClick={() => void openAccount(party.id)}><Eye size={15} aria-hidden="true" />{opening === party.id ? "جار الفتح" : "حساب العميل"}</button>
                {customersPage.can("update") && <button type="button" className={styles.rowButton} onClick={() => { setSaveError(""); setEditing(party); }}><Pencil size={15} aria-hidden="true" />تعديل</button>}
              </div></td>
            </tr>)}</tbody>
          </table></div>}
        {loaded && !loading && !rows.length && <div className={styles.empty}>
          <span className={styles.emptyIcon}><UsersRound size={30} strokeWidth={1.5} aria-hidden="true" /></span>
          <h3>{request.query ? "لا يوجد عميل مطابق" : "لا يوجد عملاء بعد"}</h3>
          <p role="status">{request.query ? "جرّب اسمًا آخر أو رقم الجوال أو كود العميل" : "أضف أول عميل لتسجيل بياناته وسياسة البيع الآجل له"}</p>
          {request.query ? <button type="button" className={styles.ghost} onClick={() => { setQuery(""); search(""); }}>مسح البحث</button>
            : customersPage.can("create") && <button type="button" className={styles.primary} onClick={() => { setSaveError(""); setEditing("new"); }}><Plus size={17} aria-hidden="true" />إضافة عميل</button>}
        </div>}
        {loaded && rows.length > 0 && <footer className={styles.footer}><span>{count(rows.length)} عميل معروض · يعرض البحث حتى 20 عميلًا فحدّد الاسم أو الرقم للوصول إلى العميل المطلوب</span></footer>}
      </section>
    </div>
    <Modal open={editing !== null} title={editing === "new" ? "إضافة عميل" : "تعديل العميل"} onClose={() => { if (!saving) setEditing(null); }} panelClassName={customerDesign.dialog}>
      {editing && <AldeemCustomerForm values={editing === "new" ? {} : editing} pending={saving} error={saveError} onCancel={() => { if (!saving) setEditing(null); }} onSaved={id => { setEditing(null); void searchAldeemInvoiceCustomers("", [id]).then(result => { if (result.ok) { setRows(previous => [...result.data, ...previous.filter(party => party.id !== id)].slice(0, 20)); setLoaded(true); } }); }} onSubmit={async (operation, payload) => {
        setSaving(true); setSaveError("");
        const signature = JSON.stringify(payload);
        if (saveIdentity.current.signature !== signature) saveIdentity.current = { signature, id: crypto.randomUUID() };
        try { const result = operation === "party" ? await saveAldeemCustomerAction(payload, saveIdentity.current.id) : await executeBrandFinanceAction({ operation, payload, requestId: saveIdentity.current.id }, "khayal-aldeem"); if (!result.ok) { setSaveError(result.message); return false; } saveIdentity.current = { signature: "", id: "" }; return true; }
        catch { setSaveError("تعذر تأكيد حفظ العميل أعد المحاولة"); return false; }
        finally { setSaving(false); }
      }} />}
    </Modal>
    {account && <Modal open title="حساب العميل" onClose={() => setAccount(null)} panelClassName={customerDesign.dialog}><AldeemCustomerAccountView account={account} exportable /></Modal>}
  </div>;
}
