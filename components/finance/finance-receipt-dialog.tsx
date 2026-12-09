"use client";
import { useFinancePosLocale } from "./finance-pos-locale";

import { Printer } from "lucide-react";
import { findCompanyInvoiceAction, sendCompanyInvoiceWhatsAppAction } from "@/app/actions/finance-company-invoices";
import { useCallback, useEffect, useRef, useState } from "react";
import { FinancePosModal as Modal } from "./finance-pos-locale";
import type { FinanceDocument, FinanceSnapshot } from "@/lib/finance/brand-finance";
import { FinanceReceipt } from "./finance-pos-receipt";
import { claimAutomaticReceiptPrint, printThermalReceipt, type ReceiptBrand, type ReceiptCopy, type ReceiptPaper, type ReceiptPrintHandler } from "./finance-receipt-print";
import styles from "./finance-receipt.module.css";
import { InvoiceFileDownloads } from "./company-invoice-files";
import type { InvoiceFile } from "@/lib/finance/company-invoice-options";
import { withMaintenance } from "@/lib/platform/maintenance-workspace";

/** Both the dashboard and the standalone financial cashier use this exact dialog. */
export function FinanceReceiptDialog({ document, snapshot, onClose, preview = false, autoPrint = false, backgroundAutoPrint = false, autoPrintKey, receiptBrand, onPrint }: { document: FinanceDocument; snapshot: FinanceSnapshot; onClose: () => void; preview?: boolean; autoPrint?: boolean; backgroundAutoPrint?: boolean; autoPrintKey?: string; receiptBrand?: ReceiptBrand | null; onPrint?: ReceiptPrintHandler }) {
  const { t } = useFinancePosLocale();
  const [paper, setPaper] = useState<ReceiptPaper>("auto");
  const [copy, setCopy] = useState<ReceiptCopy>("customer");
  const [brand, setBrand] = useState<ReceiptBrand | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [printing, setPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState("");
  const [brandWarning, setBrandWarning] = useState("");
  const [automaticFailed, setAutomaticFailed] = useState(false);
  const [companyInvoice, setCompanyInvoice] = useState<{ id: string; number: number; attachments: InvoiceFile[] } | null>(null);
  const [companyBusy, setCompanyBusy] = useState(false);
  const companyLock = useRef(false);
  useEffect(() => {
    if (!snapshot.canManage || document.kind !== "sale" || preview) return;
    let disposed = false;
    void findCompanyInvoiceAction(document.id, snapshot.cafe.slug).then(result => { if (!disposed && result.ok) setCompanyInvoice(result.data); });
    return () => { disposed = true; };
  }, [document.id, document.kind, snapshot.cafe.slug, snapshot.canManage, preview]);
  const busy = useRef(false);
  const receipt = useRef<HTMLDivElement>(null);
  const pairedReceipt = useRef<HTMLDivElement>(null);
  const resolvedBrand = receiptBrand === undefined ? brand : receiptBrand ?? { name: snapshot.cafe.name, logoUrl: null, color: "#3a2117" };
  const ready = receiptBrand !== undefined || !loading;
  const customerOnly = snapshot.cafe.slug === "mind-hospital" || snapshot.cafe.businessCategory === "butcher_shops";
  const selectedCopy = document.kind === "sale" && !customerOnly ? copy : "customer";
  useEffect(() => {
    if (receiptBrand !== undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    let disposed = false;
    fetch(withMaintenance(`/api/finance/${encodeURIComponent(snapshot.cafe.slug)}/receipt-brand`), { signal: controller.signal, cache: "no-store" })
      .then(async response => { if (!response.ok) throw new Error(t("تعذر تحميل هوية العلامة تحقق من الاتصال وصلاحية الدخول ثم أعد المحاولة")); return response.json() as Promise<ReceiptBrand>; })
      .then(value => { if (!controller.signal.aborted) { setBrand(value); setLoading(false); } })
      .catch(() => { if (!disposed) { setBrand({ name: snapshot.cafe.name, logoUrl: null, color: "#3a2117" }); setBrandWarning(t("هوية العلامة غير متاحة حاليًا ستُطبع الفاتورة باسم العلامة دون شعار")); setLoading(false); } })
      .finally(() => clearTimeout(timer));
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [snapshot.cafe.slug, snapshot.cafe.name, retry, receiptBrand, t]);
  const print = useCallback(async (both = false, automatic = false) => {
    if (busy.current || !ready) return;
    busy.current = true; setPrinting(true); setError(""); setPrintStatus("");
    try {
      const printBoth = both && !customerOnly;
      const result = await (onPrint ?? printThermalReceipt)(backgroundAutoPrint || printBoth ? pairedReceipt.current : receipt.current, paper, { allCopies: printBoth, newCopy: !automatic });
      if (automatic && backgroundAutoPrint) { onClose(); return; }
      setPrintStatus((result.submittedToDevice ? t("أُرسلت مهمة الطباعة إلى خدمة الطابعة") : printBoth ? t("فُتحت طباعة إيصال العميل ونسخة المطبخ معًا") : t("فُتحت نافذة الطباعة")) + t(" تأكد من خروج النسخ من الطابعة") + (result.usedAssetFallback ? t(" استُخدم خط بديل أو أُخفي شعار غير متاح") : ""));
    }
    catch (reason) { setAutomaticFailed(true); setError(reason instanceof Error ? reason.message : t("تعذر فتح الطباعة حاول مجددًا")); }
    finally { busy.current = false; setPrinting(false); }
  }, [ready, paper, onPrint, backgroundAutoPrint, onClose, t, customerOnly]);
  useEffect(() => {
    if (!autoPrint || preview || document.kind !== "sale" || !ready) return;
    const frame = requestAnimationFrame(() => {
      if (claimAutomaticReceiptPrint(snapshot.cafe.slug, autoPrintKey ?? document.id)) void print(true, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [autoPrint, preview, document.kind, document.id, ready, snapshot.cafe.slug, autoPrintKey, print]);
  if (companyInvoice) {
    const url = withMaintenance(`/api/finance/${encodeURIComponent(snapshot.cafe.slug)}/company-invoices/${companyInvoice.id}/pdf`);
    return <Modal open title={t("فاتورة ضريبية رقم ") + (companyInvoice.number)} onClose={onClose} panelClassName="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-auto rounded-3xl bg-white p-5 shadow-2xl">
      <div className={styles.controls}><a href={url} target="_blank" rel="noreferrer">{t("فتح الفاتورة للطباعة أو التنزيل")}</a><button type="button" disabled={companyBusy} onClick={async () => {
        if (companyLock.current) return; companyLock.current = true; setCompanyBusy(true); setError("");
        try { const result = await sendCompanyInvoiceWhatsAppAction(companyInvoice.id, snapshot.cafe.slug); if (!result.ok) setError(result.message); else setPrintStatus(result.data.status === "queued" ? t("قبل مزود الواتساب طلب إرسال الفاتورة") : t("الفاتورة محفوظة وحالة الإرسال تحتاج مراجعة لن نكررها تلقائيًا")); }
        catch { setError(t("تعذر تأكيد حالة الإرسال")); } finally { companyLock.current = false; setCompanyBusy(false); }
      }}>{companyBusy ? t("جار الإرسال") : t("إرسال بالواتساب")}</button>{printStatus && <p role="status">{t(printStatus)}</p>}{error && <p role="alert">{t(error)}</p>}</div>
      <InvoiceFileDownloads files={companyInvoice.attachments} slug={snapshot.cafe.slug} />
      <iframe src={url} title={t("فاتورة ضريبية رقم ") + (companyInvoice.number)} style={{ width: "100%", height: "65dvh", border: 0 }} />
    </Modal>;
  }
  if (backgroundAutoPrint && autoPrint && !preview && document.kind === "sale" && !automaticFailed) {
    return <div hidden aria-hidden="true" ref={pairedReceipt}><FinanceReceipt document={document} snapshot={snapshot} brand={resolvedBrand ?? undefined} copy="customer" />{!customerOnly && <FinanceReceipt document={document} snapshot={snapshot} brand={resolvedBrand ?? undefined} copy="preparation" />}</div>;
  }
  return <Modal open title={preview ? t("معاينة الإيصال") : document.kind === "refund" ? t("فاتورة مرتجع #") + (document.number) : t("طباعة الفاتورة ") + (document.number ? "#" + (document.number) : document.local_reference ?? "")} onClose={onClose}
    panelClassName="flex max-h-[94dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
    footer={<div className={styles.tabs}>{document.kind === "sale" && !customerOnly && !preview && <button type="button" className={styles.print} disabled={printing || !ready} onClick={() => void print(true)}><Printer size={18} aria-hidden="true" />{printing ? t("جارٍ تجهيز الطباعة") : t("طباعة الإيصال والمطبخ")}</button>}<button type="button" className={styles.print} disabled={printing || !ready} onClick={() => void print()}><Printer size={18} aria-hidden="true" />{printing ? t("جارٍ تجهيز الطباعة") : preview ? t("طباعة المعاينة") : selectedCopy === "preparation" ? t("طباعة نسخة التحضير") : t("طباعة إيصال العميل")}</button></div>}>
    <div className={styles.controls}>
      {preview && <p role="status">{t("معاينة قبل تأكيد البيع لا تُسجل فاتورة ولا تُرسل إشعارات")}</p>}
      {document.kind === "sale" && !customerOnly && <div className={styles.tabs} aria-label={t("نسخة الطباعة")}><button type="button" aria-pressed={selectedCopy === "customer"} onClick={() => setCopy("customer")}>{t("فاتورة العميل")}</button><button type="button" aria-pressed={selectedCopy === "preparation"} onClick={() => setCopy("preparation")}>{t("المطبخ أو البار")}</button></div>}
      <label>{t("عرض ورق الطباعة")}<select value={paper} onChange={event => setPaper(event.target.value as ReceiptPaper)}><option value="auto">{t("حسب إعداد الطابعة")}</option><option value="80">{t("حراري ٨٠ مم")}</option><option value="58">{t("حراري ٥٨ مم")}</option></select></label>
      <p>{t("تتكيف الفاتورة مع عرض الورق المختار في نافذة الطباعة مع حد أقصى ٨٠ مم")}<br />{t("إذا لم يظهر المقاس الصحيح اختر ٥٨ أو ٨٠ مم هنا وفي إعدادات الطابعة وأوقف رؤوس الصفحة وتذييلاتها")}</p>
      {!ready && <p role="status">{t("جارٍ تحميل هوية العلامة للطباعة")}</p>}
      {ready && !resolvedBrand?.logoUrl && <p>{t(brandWarning) || t("ستظهر الفاتورة باسم العلامة دون شعار")}</p>}
      {!preview && <p>{onPrint ? t("تُرسل النسخ بحسب إعداد الطابعة على هذا الجهاز وتبقى إعادة الطباعة متاحة هنا") : t("يفتح المتصفح نافذة الطباعة ولا يؤكد خروج الورق إذا ألغيتها يمكنك إعادة الطباعة من هنا")}</p>}
      {printStatus && <p role="status">{printStatus}</p>}
      {error && <div className={styles.error} role="alert"><p>{error}</p></div>}
      {brandWarning && receiptBrand === undefined && <button type="button" className={styles.retry} onClick={() => { setError(""); setBrandWarning(""); setBrand(null); setLoading(true); setRetry(value => value + 1); }}>{t("إعادة تحميل الشعار")}</button>}
    </div>
    <div className={styles.preview}><div ref={receipt} className={styles.paper} data-paper={paper}><FinanceReceipt document={document} snapshot={snapshot} brand={resolvedBrand ?? undefined} copy={selectedCopy} preview={preview} /></div></div>
    {document.kind === "sale" && !preview && <div hidden aria-hidden="true" ref={pairedReceipt}><FinanceReceipt document={document} snapshot={snapshot} brand={resolvedBrand ?? undefined} copy="customer" />{!customerOnly && <FinanceReceipt document={document} snapshot={snapshot} brand={resolvedBrand ?? undefined} copy="preparation" />}</div>}
  </Modal>;
}
