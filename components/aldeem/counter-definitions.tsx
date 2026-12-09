"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Plus, Printer, Save, Trash2, Undo2 } from "lucide-react";
import { deletePosCounter, importPosCounters, readPosCounters, savePosCounter } from "@/app/actions/aldeem-pos";
import { changeCounter, counterNumber, counterTypes, emptyCounter, exampleCenter, openCounterBook, operatingOptions, readCounters, transactionOptions, validateCounter, type Counter, type CounterCenter } from "@/lib/aldeem/counter-definition";
import type { AccountCounter, CounterRegister } from "@/lib/aldeem/pos-operations";
import { useAldeemConfirm } from "./use-confirm";
import s from "./counter-definitions.module.css";
import { TaxAdminSettings } from "./tax-counter-workspace";
import { CounterHelp } from "./counter-help";
import { CounterPriceListSelect } from "./counter-price-list-select";
import { AldeemSkeleton } from '@/components/aldeem/skeleton';
import { usePageCan } from "@/components/aldeem/people/page-capability";

type Props = { demoPoints?:{id:string;name:string}[]; demoCenters?: () => CounterCenter[]; onExit: () => void };
type TextKey = Exclude<{ [K in keyof Counter]: Counter[K] extends string ? K : never }[keyof Counter], "id" | "type" | "priceType">;
type Flag = { [K in keyof Counter]: Counter[K] extends boolean ? K : never }[keyof Counter];

// The account keeps the options the point of sale applies: identity, branch, type, delivery companies, the default payment, the device
// name, the receipt messages and the till switches (migration 20261209120000)
const fromAccount = (row: AccountCounter): Counter => ({ ...emptyCounter(), id: row.id, revision: row.revision, number: row.number, name: row.name,
  center: row.center, type: row.type, deliveryCompanies: row.deliveryCompanies, defaultSale: row.defaultSale, device: row.device ?? "",
  salesMessage: row.salesMessage ?? "", returnMessage: row.returnMessage ?? "", receipts: row.receipts !== false, payments: row.payments !== false,
  exchangeVoucher: row.exchangeVoucher !== false, cashReturns: row.cashReturns !== false, printMain: row.printMain !== false,
  lostSales: row.lostSales === true, customerDisplay: row.customerDisplay === true });
// A new counter keeps every money operation of the till allowed until the owner turns one off
const accountBlank = (): Counter => ({ ...emptyCounter(), type: "مبيعات ومرتجعات", receipts: true, payments: true, exchangeVoucher: true, cashReturns: true, printMain: true });
const accountOptions = (row: Counter) => ({ device: row.device.trim(), salesMessage: row.salesMessage.trim(), returnMessage: row.returnMessage.trim(),
  receipts: row.receipts, payments: row.payments, exchangeVoucher: row.exchangeVoucher, cashReturns: row.cashReturns, printMain: row.printMain,
  lostSales: row.lostSales, customerDisplay: row.customerDisplay });
const legacyName = (userId: string) => "aldeem-counter-definitions-v1:account:" + userId;
/** Moves the definitions an earlier version kept in this browser into the account once, then clears the browser copy */
async function importLegacy(register: CounterRegister): Promise<CounterRegister> {
  if (register.counters.length || !register.canEdit || typeof indexedDB === "undefined") return register;
  const known = typeof indexedDB.databases === "function" ? await indexedDB.databases().catch(() => null) : null;
  if (known && !known.some(entry => entry.name === legacyName(register.userId))) return register;
  const connection = await openCounterBook("account:" + register.userId, false);
  let local: Counter[] = [];
  try { local = await readCounters(connection); } finally { connection.close(); }
  let next = register;
  if (local.length) {
    const result = await importPosCounters(local.slice(0, 200).map(row => ({ id: row.id, number: counterNumber(row.number), name: row.name.trim(), center: row.center, type: row.type, deliveryCompanies: row.deliveryCompanies, defaultSale: row.defaultSale, device: row.device, salesMessage: row.salesMessage, returnMessage: row.returnMessage })));
    if (!result.ok) return register;
    next = result.data;
  }
  indexedDB.deleteDatabase(legacyName(register.userId));
  return next;
}

export default function CounterDefinitions({ demoCenters, demoPoints, onExit }: Props) {
  const canEdit = usePageCan("pos-main-settings").can("update");
  const db = useRef<IDBDatabase | null>(null);
  const initial = useRef(emptyCounter());
  const [draft, setDraft] = useState(initial.current);
  const [rows, setRows] = useState<Counter[]>([]);
  const [centers, setCenters] = useState<CounterCenter[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // The saved counters open with the page
  const [attempt, setAttempt] = useState(1);
  const accountRead = useRef<{ attempt: number; result: Promise<CounterRegister> } | null>(null);
  const demo = demoCenters !== undefined;
  const blank = demo ? emptyCounter : accountBlank;
  const saving = useRef(false);
  const draftId = useRef("");
  const startNew = useRef(false);

  useEffect(() => {
    if (!demo && !attempt) return;
    let disposed = false;
    let connection: IDBDatabase | undefined;
    async function load() {
      if (!demo) {
        if (accountRead.current?.attempt !== attempt) accountRead.current = { attempt, result: readPosCounters().then(result => { if (!result.ok) throw new Error(result.message); return importLegacy(result.data); }) };
        const register = await accountRead.current.result;
        if (disposed) return;
        const saved = register.counters.map(fromAccount);
        setRows(saved);
        setCenters(register.branches);
        initial.current = startNew.current ? accountBlank() : saved[0] ?? accountBlank();
        startNew.current = false;
        draftId.current = "";
        setDraft(initial.current);
        setReady(true);
        return;
      }
      const scope = "demo";
      const options = demoCenters ? [exampleCenter, ...demoCenters()] : [];
      if (disposed) return;
      connection = await openCounterBook(scope, demo);
      if (disposed) { connection.close(); return; }
      const saved = await readCounters(connection);
      if (disposed) return;
      db.current = connection;
      setRows(saved);
      setCenters(options);
      initial.current = startNew.current ? emptyCounter() : saved[0] ?? emptyCounter();
      startNew.current = false;
      setDraft(initial.current);
      setReady(true);
    }
    void load().catch(e => { if (!disposed) setError(e instanceof Error ? e.message : "تعذرت قراءة الكاونترات"); });
    return () => { disposed = true; connection?.close(); db.current = null; };
  }, [demo, demoCenters, attempt]);

  const dirty = draft !== initial.current;
  const [ask, confirmWindow] = useAldeemConfirm();
  async function acceptChange() {
    return !dirty || await ask("تجاهل التعديلات غير المحفوظة؟", "تجاهل التعديلات");
  }
  function select(row: Counter) {
    initial.current = row;
    draftId.current = "";
    setDraft(row);
    setError("");
    setNotice("");
  }
  function edit<K extends keyof Counter>(key: K, value: Counter[K]) {
    setDraft(current => ({ ...current, [key]: value }));
    setNotice("");
    setError("");
  }
  async function commit(remove: boolean) {
    if ((demo && !db.current) || (!demo && !ready) || busy || saving.current) return;
    const message = remove ? "" : validateCounter(draft, centers);
    if (message) { setError(message); return; }
    if (remove && !await ask("حذف تعريف الكاونتر «" + initial.current.name + "»؟", "حذف")) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!demo) {
        // A retry of the same new counter keeps its identity, so a lost answer never saves it twice
        const id = draft.id || (draftId.current ||= crypto.randomUUID());
        const result = remove ? await deletePosCounter(initial.current.id, initial.current.revision)
          : await savePosCounter({ id, revision: draft.revision, number: counterNumber(draft.number), name: draft.name.trim(), center: draft.center, type: draft.type, deliveryCompanies: draft.deliveryCompanies, defaultSale: draft.defaultSale, ...accountOptions(draft) });
        if (!result.ok) throw new Error(result.message);
        const saved = result.data.counters.map(fromAccount);
        setRows(saved);
        setCenters(result.data.branches);
        select(remove ? saved[0] ?? accountBlank() : saved.find(row => row.id === id) ?? accountBlank());
        setNotice(remove ? "تم حذف تعريف الكاونتر" : "تم حفظ تعريف الكاونتر وتطبقه نقطة البيع المرتبطة به");
        return;
      }
      const result = await changeCounter(db.current!, remove ? initial.current : draft, remove);
      const saved = await readCounters(db.current!);
      setRows(saved);
      select(remove ? saved[0] ?? emptyCounter() : result);
      setNotice(remove ? "تم حذف تعريف الكاونتر" : "تم حفظ تعريف الكاونتر على هذا الجهاز");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حفظ تعريف الكاونتر");
    } finally { saving.current = false; setBusy(false); }
  }
  async function reload() {
    if (!await acceptChange()) return;
    setReady(false);
    setError("");
    setNotice("");
    setAttempt(n => n + 1);
  }
  function field(key: TextKey, label: string, type = "text", required = false, max = 240) {
    return <div className={s.field}><CounterHelp setting={key} label={label}><label htmlFor={"counter-" + key}>{label}</label></CounterHelp><input id={"counter-" + key} type={type} value={draft[key]} required={required}
      min={type === "number" ? 0 : key === "fiscalEnd" ? draft.fiscalStart || undefined : undefined}
      inputMode={key === "number" ? "numeric" : undefined} maxLength={key === "number" ? 16 : max}
      onChange={e => edit(key, e.target.value)} /></div>;
  }
  function choice(key: TextKey, label: string, suggestions: string[] = []) {
    const options = [...new Set([...suggestions, ...rows.map(row => row[key]).filter(Boolean)])];
    return <div className={s.field}><CounterHelp setting={key} label={label}><label htmlFor={"counter-" + key}>{label}</label></CounterHelp><input id={"counter-" + key} list={"counter-choices-" + key} value={draft[key]} maxLength={240} onChange={e => edit(key, e.target.value)} />
      <datalist id={"counter-choices-" + key}>{options.map(value => <option key={value} value={value} />)}</datalist></div>;
  }
  function flag(key: Flag, label: string) {
    return <div key={key} className={s.flag}><CounterHelp setting={key} label={label}><label><input type="checkbox" checked={draft[key]} onChange={e => edit(key, e.target.checked)} />{label}</label></CounterHelp></div>;
  }
  function flags(options: Partial<Record<Flag, string>>) {
    return Object.entries(options).map(([key, label]) => flag(key as Flag, label));
  }
  function submit(e: FormEvent) { e.preventDefault(); void commit(false); }

  return <section dir="rtl" className={s.page} aria-labelledby="counter-title">
    {confirmWindow}
    <header className={s.header}><div><span>إعدادات نقاط البيع الرئيسية</span><h1 id="counter-title">تعريف الكاونترات</h1></div>
      <button type="button" disabled={busy} onClick={() => { void acceptChange().then(ok => { if (ok) onExit(); }); }}><ChevronRight size={16} />رجوع للإعدادات</button></header>
    
    {error && <div role="alert" className={s.alert}>{error} <button type="button" disabled={busy} onClick={reload}>إعادة تحميل السجل</button></div>}
    {(!error || ready) && <>
      <div className={s.toolbar}>
        <div className={s.field}><CounterHelp setting="saved" label="الكاونترات المحفوظة"><label htmlFor="counter-saved">الكاونترات المحفوظة</label></CounterHelp><select id="counter-saved" onFocus={() => { if (!ready) setAttempt(n => n || 1); }} disabled={busy} value={draft.id} onChange={e => {
          const row = rows.find(item => item.id === e.target.value);
          if (row) void acceptChange().then(ok => { if (ok) select(row); });
        }}><option value="" disabled>{!ready ? "الكاونترات المحفوظة" : rows.length ? "كاونتر جديد" : "لا توجد كاونترات محفوظة"}</option>
          {rows.map(row => <option key={row.id} value={row.id}>{row.number} — {row.name}</option>)}</select></div>
        <CounterHelp setting="create" label="كاونتر جديد"><button type="button" disabled={busy} onClick={() => {
          if (ready) { void acceptChange().then(ok => { if (ok) select(blank()); }); }
          else { startNew.current = true; setAttempt(n => n || 1); }
        }}><Plus size={16} />كاونتر جديد</button></CounterHelp>
      </div>
      {attempt > 0 && !ready && !error && <AldeemSkeleton label="جار تحميل سجل الكاونترات" rows={4} />}
      <form onSubmit={submit} aria-busy={(!ready && attempt > 0) || busy}>
        <fieldset disabled={!ready || busy} className={s.form}>
          <fieldset><legend>بيانات الكاونتر</legend><div className={s.grid}>
            {field("number", "رقم الكاونتر", "text", true)}{field("name", "اسم الكاونتر", "text", true)}
            <div className={s.field}><CounterHelp setting="center" label="مركز البيع"><label htmlFor="counter-center">مركز البيع</label></CounterHelp><select id="counter-center" required value={draft.center} onChange={e => edit("center", e.target.value)}><option value="">اختر مركز البيع</option>{centers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            {demo && (ready ? <CounterPriceListSelect demo={demo} id={draft.priceListId || ""} savedName={draft.priceType} onSelect={(id, name) => {
              setDraft(current => ({ ...current, priceListId: id, priceType: name }));
              setNotice("");
              setError("");
            }} /> : <label className={s.field}>قائمة الأسعار الافتراضية<select disabled /></label>)}
            {demo && <>{field("sequence", "التسلسل", "number")}{field("device", "اسم الجهاز")}
            {field("invoiceCount", "عدد الفواتير", "number")}{field("graceDays", "عدد أيام الزيادة المسموحة", "number")}</>}
            {!demo && <div className={s.field}><CounterHelp setting="defaultSale" label="البيع الافتراضي"><label htmlFor="counter-defaultSale">البيع الافتراضي</label></CounterHelp><select id="counter-defaultSale" value={draft.defaultSale} onChange={e => edit("defaultSale", e.target.value)}><option value="">حسب تعريف البائع</option><option value="نقدي">نقدي</option><option value="شبكة">شبكة</option></select></div>}
            {!demo && field("device", "اسم الجهاز", "text", false, 60)}
          </div>{demo && <div className={s.options}>{flag("preventBackdating", "منع تأخير التاريخ")}</div>}</fieldset>
          <fieldset><legend>نوع الكاونتر</legend><div className={s.options}>{counterTypes.map(type => <div className={s.flag} key={type}><CounterHelp setting={type} label={type}><label><input type="radio" name="counter-type" checked={draft.type === type} onChange={() => edit("type", type)} />{type}</label></CounterHelp></div>)}</div></fieldset>
          {demo ? <>
          <fieldset><legend>السنة المالية</legend><div className={s.grid}>{field("fiscalStart", "من تاريخ", "date")}{field("fiscalEnd", "إلى تاريخ", "date")}</div></fieldset>
          <fieldset><legend>عمليات نقطة البيع</legend><div className={s.options}>{flags(transactionOptions)}</div><div className={s.grid}>{field("port", "منفذ شاشة العميل (COM)")}{choice("defaultSale", "البيع الافتراضي", ["نقدي", "شبكة"])}</div></fieldset>
          <fieldset><legend>رسائل الكاونتر</legend><div className={s.grid}>{field("salesMessage", "رسالة المبيعات")}{field("returnMessage", "رسالة المرتجعات")}</div></fieldset>
          <fieldset><legend>الطابعات</legend><div className={s.grid}>{choice("invoicePrinter", "طابعة الفواتير")}{choice("barcodePrinter", "طابعة الباركود")}{field("settlementCopies", "عدد نسخ طباعة تصفية العهدة", "number")}</div><div className={s.options}>{flag("printMain", "طباعة الفاتورة الرئيسية")}{flag("printSlips", "طباعة القصاصات")}</div></fieldset>
          <fieldset><legend>إعدادات التشغيل</legend><div className={s.options}>{flags(operatingOptions)}</div></fieldset>
          <p className={s.hint}>تُحفظ تعريفات الكاونترات في هذا المتصفح على هذا الجهاز</p>
          </> : <>
          <fieldset><legend>عمليات نقطة البيع</legend><div className={s.options}>{flags({ receipts: transactionOptions.receipts, payments: transactionOptions.payments, exchangeVoucher: transactionOptions.exchangeVoucher, cashReturns: transactionOptions.cashReturns, lostSales: transactionOptions.lostSales, customerDisplay: transactionOptions.customerDisplay })}</div></fieldset>
          <fieldset><legend>رسائل الكاونتر</legend><div className={s.grid}>{field("salesMessage", "رسالة المبيعات", "text", false, 200)}{field("returnMessage", "رسالة المرتجعات", "text", false, 200)}</div></fieldset>
          <fieldset><legend>الطباعة</legend><div className={s.options}>{flag("printMain", "طباعة الفاتورة الرئيسية")}</div></fieldset>
          <fieldset><legend>إعدادات التشغيل</legend><div className={s.options}>{flag("deliveryCompanies", operatingOptions.deliveryCompanies)}</div></fieldset>
          <p className={s.hint}>تُحفظ تعريفات الكاونترات في حساب الديم وتظهر من أي جهاز وتُربط بنقطة البيع من صفحة ربط الكاونترات بالبائعين</p>
          </>}
          <div className={s.actions}>
            <CounterHelp setting="save" label="حفظ التعريف"><button type="submit" className={s.primary} disabled={!canEdit}><Save size={16} />{busy ? "جار التنفيذ" : "حفظ التعريف"}</button></CounterHelp>
            <CounterHelp setting="undo" label="تراجع"><button type="button" disabled={!dirty} onClick={() => select(initial.current)}><Undo2 size={16} />تراجع</button></CounterHelp>
            <CounterHelp setting="print" label="طباعة التعريف"><button type="button" onClick={() => window.print()}><Printer size={16} />طباعة التعريف</button></CounterHelp>
            <CounterHelp setting="remove" label="حذف"><button type="button" className={s.danger} disabled={!draft.id || !canEdit} onClick={() => void commit(true)}><Trash2 size={16} />حذف</button></CounterHelp>
          </div>
        </fieldset>
      </form>
      {ready && <TaxAdminSettings demoPoints={demo?[...(demoPoints??[]),...rows.map(row=>({id:row.id,name:row.name+" · "+row.number}))]:undefined}/>}
      {notice && <p className={s.notice} role="status">{notice}</p>}
    </>}
  </section>;
}
