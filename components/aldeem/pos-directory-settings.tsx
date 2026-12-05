"use client";

import { useAldeemAutoLoad } from "./use-auto-load";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { readAldeemPosDirectories, saveAldeemPosDirectory } from "@/app/actions/aldeem-pos-directories";
import type { PosDirectoryChange, PosDirectoryCustomer, PosDirectoryGroup, PosDirectorySnapshot } from "@/lib/aldeem/pos-directories";
import { normalizeLoyaltyDigits } from "@/lib/loyalty/read-identifier";
import { SettingHelp } from "./counter-help";
import s from "./counter-definitions.module.css";
import { usePageCan } from "@/components/aldeem/people/page-capability";

const sections = {
  "pos-setting-tax-customers": ["tax", "عملاء ضريبيون نقاط البيع"],
  "pos-setting-customer-group": ["group", "مجموعة عملاء نقاط البيع"],
  "pos-setting-delivery-companies": ["company", "تعريف شركات التوصيل"],
} as const;
type Kind = typeof sections[keyof typeof sections][0];
type Save = (change: PosDirectoryChange) => Promise<boolean>;

function Field({ label, help, children }: { label: string; help: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className={s.field}>
    <SettingHelp label={label} explanation={help}><label htmlFor={id}>{label}</label></SettingHelp>
    {children(id)}
  </div>;
}

export function AccountPosDirectorySettings({ section }: { section: string }) {
  const entry = sections[section as keyof typeof sections];
  return entry ? <Directory key={section} kind={entry[0]} title={entry[1]} /> : null;
}

function Directory({ kind, title }: { kind: Kind; title: string }) {
  const [data, setData] = useState<PosDirectorySnapshot | null>(null);
  const [query, setQuery] = useState(""), [filter, setFilter] = useState("");
  const [rowId, setRowId] = useState(""), [partyId, setPartyId] = useState("");
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const sequence = useRef(0), locked = useRef(false);
  const request = useRef<{ key: string; id: string } | null>(null);

  const read = useCallback(async (search: string) => {
    const token = ++sequence.current;
    setLoading(true); setError("");
    try {
      const result = await readAldeemPosDirectories(search);
      if (token !== sequence.current) return;
      if (result.ok) setData(result.data); else setError(result.message);
    } catch { if (token === sequence.current) setError("تعذر الاتصال لتحميل البيانات"); }
    finally { if (token === sequence.current) setLoading(false); }
  }, []);
  // The directory opens with the page; leaving it cancels a read still on its way
  useAldeemAutoLoad(() => read(""));
  useEffect(() => {
    return () => { sequence.current++; };
  }, []);
  const openChoices = () => { if (!data && !loading) void read(filter); };

  const save: Save = async change => {
    if (locked.current) return false;
    locked.current = true; setSaving(true); setNotice(""); setError("");
    const key = JSON.stringify(change);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const result = await saveAldeemPosDirectory(change, request.current.id);
      if (!result.ok) { setError(result.message); return false; }
      request.current = null;
      if (change.action !== "customer") setRowId(result.data.id);
      setNotice("حُفظت التغييرات");
      await read(filter);
      return true;
    } catch { setError("تعذر تأكيد الحفظ أعد المحاولة بنفس البيانات"); return false; }
    finally { locked.current = false; setSaving(false); }
  };

  const busy = saving || loading;
  const rows = kind === "company" ? data?.companies : data?.groups;
  const selected = rows?.find(row => row.id === rowId);
  const customer = data?.customers.find(row => row.id === partyId);
  const isCompany = kind === "company";
  return <section className={s.page} style={{ padding: 0, maxWidth: "none" }} dir="rtl" aria-label={title}>
    {error && <p className={s.alert} role="alert">{error}</p>}
    {notice && <p className={s.notice} role="status">{notice}</p>}
    
    <div className={s.toolbar}>
          {kind !== "tax" && <Field label={isCompany ? "شركات التوصيل المحفوظة" : "المجموعات المحفوظة"} help="اختر سجلًا لتعديل بياناته أو افتح تعريفًا جديدًا">{id => <select id={id} onFocus={openChoices} disabled={saving} value={rowId} onChange={e => { setRowId(e.target.value); setNotice(""); }}>
            <option value="">{isCompany ? "شركة جديدة" : "مجموعة جديدة"}</option>
            {rows?.map(row => <option key={row.id} value={row.id}>{row.name} · {data?.branches.find(b => b.id === row.branchId)?.name ?? "جميع الفروع"}{row.active ? "" : " · غير مفعّل"}</option>)}
          </select>}</Field>}
      <button type="button" disabled={busy} onClick={() => { setNotice(""); void read(filter); }}>{loading ? "جار تحميل القائمة" : data ? "تحديث القائمة" : "عرض السجلات المحفوظة"}</button>
    </div>
    <div className={s.form}>
      {kind !== "tax" && <DefinitionEditor key={`${selected?.id ?? "new"}:${selected?.revision ?? 0}`} kind={kind} row={selected} branches={data?.branches ?? []} points={data?.points ?? []} openChoices={openChoices} busy={saving} save={save} />}
      {kind !== "company" && <fieldset disabled={saving || (!!data && loading)}><legend>{kind === "tax" ? "اختيار المشتري" : "ربط عميل بالمجموعة"}</legend>
        <form className={s.toolbar} onSubmit={event => { event.preventDefault(); setPartyId(""); setNotice(""); setFilter(query.trim()); void read(query.trim()); }}>
          <Field label="البحث عن عميل" help="ابحث باسم العميل أو رمزه أو رقم جواله أو رقمه الضريبي">{id => <input id={id} type="search" maxLength={100} value={query} onChange={e => setQuery(e.target.value)} />}</Field>
          <button type="submit" disabled={loading}>{loading ? "جار البحث" : "بحث"}</button>
        </form>
        <Field label="العميل" help="حدد العميل من السجل نفسه الذي يستخدمه الكاشير عند البيع">{id => <select id={id} onFocus={openChoices} value={partyId} onChange={e => { setPartyId(e.target.value); setNotice(""); }}>
          <option value="">اختر العميل</option>{data?.customers.map(row => <option key={row.id} value={row.id}>{[row.name, row.code, row.phone].filter(Boolean).join(" · ")}</option>)}
        </select>}</Field>
        {data?.customers.length === 0 && <p role="status" className={s.hint}>لم يُعثر على عملاء مطابقين</p>}
        {customer && <CustomerEditor key={`${customer.id}:${customer.revision}`} kind={kind} customer={customer} groups={data?.groups ?? []} save={save} />}
      </fieldset>}
    </div>
  </section>;
}

function DefinitionEditor({ kind, row, branches, points, openChoices, busy, save }: {
  kind: "group" | "company"; row?: PosDirectoryGroup & { phone?: string; pointIds?: string[] }; branches: PosDirectorySnapshot["branches"]; points: PosDirectorySnapshot["points"]; openChoices: () => void; busy: boolean; save: Save;
}) {
  const canEdit = usePageCan("pos-main-settings").can("update");
  const [draft, setDraft] = useState(() => ({
    id: row?.id ?? crypto.randomUUID(), name: row?.name ?? "", branchId: row?.branchId ?? null,
    active: row?.active ?? true, revision: row?.revision ?? 0, phone: row?.phone ?? "", pointIds: row?.pointIds ?? [],
  }));
  const company = kind === "company";
  const [specificPoints, setSpecificPoints] = useState(!!row?.pointIds?.length);
  const available = points.filter(point => !draft.branchId || point.branchId === draft.branchId);
  const needsPoint = company && specificPoints && !draft.pointIds.length;
  return <form className={s.form} onSubmit={event => {
    event.preventDefault();
    const input = { id: draft.id, name: draft.name.trim(), branchId: draft.branchId, active: draft.active, revision: draft.revision };
    if (needsPoint) return;
    void save(company ? { action: "company", input: { ...input, phone: normalizeLoyaltyDigits(draft.phone.trim()), pointIds: specificPoints ? draft.pointIds : [] } } : { action: "group", input });
  }}>
    <fieldset disabled={busy}><legend>{company ? "بيانات شركة التوصيل" : "بيانات مجموعة العملاء"}</legend>
      <div className={s.grid}>
        <Field label={company ? "اسم الشركة" : "اسم المجموعة"} help={company ? "الاسم الذي يظهر للكاشير عند اختيار جهة التوصيل" : "اسم التصنيف الذي يرتبط بالعميل ويظهر عند البيع"}>{id => <input id={id} value={draft.name} maxLength={120} required onChange={e => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field label="الفرع" help="حدد فرعًا لإتاحة هذا التعريف في نقاط بيعه أو اختر جميع الفروع">{id => <select id={id} onFocus={openChoices} value={draft.branchId ?? ""} onChange={e => {
          const branchId = e.target.value || null;
          setDraft({ ...draft, branchId, pointIds: draft.pointIds.filter(id => !branchId || points.some(point => point.id === id && point.branchId === branchId)) });
        }}><option value="">جميع الفروع</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>}</Field>
        {company && <Field label="هاتف الشركة" help="رقم التواصل مع شركة التوصيل ويمكن حفظ التعريف بدونه">{id => <input id={id} type="tel" dir="ltr" maxLength={25} value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} />}</Field>}
        <Field label="حالة التعريف" help="التعريف المفعّل متاح للعمليات الجديدة ضمن فروعه وإيقافه يحفظ بيانات الفواتير السابقة">{id => <select id={id} value={draft.active ? "on" : "off"} onChange={e => setDraft({ ...draft, active: e.target.value === "on" })}><option value="on">مفعّل</option><option value="off">غير مفعّل</option></select>}</Field>
      </div>
      {company && <fieldset><legend>الكاونترات المسموحة</legend>
        <Field label="إتاحة الشركة" help="كل الكاونترات يتيح الشركة أيضًا للكاونترات الجديدة داخل نطاق الفرع ويمكنك قصرها على كاونترات تختارها">{id => <select id={id} value={specificPoints ? "selected" : "all"} onChange={e => { setSpecificPoints(e.target.value === "selected"); if (e.target.value === "selected") openChoices(); }}>
          <option value="all">كل الكاونترات ضمن نطاق الفرع</option><option value="selected">كاونترات محددة</option>
        </select>}</Field>
        {specificPoints && <><div className={s.options}>{available.map(point => <label key={point.id} className={s.flag}><input type="checkbox" checked={draft.pointIds.includes(point.id)} onChange={e => setDraft({ ...draft, pointIds: e.target.checked ? [...draft.pointIds, point.id] : draft.pointIds.filter(id => id !== point.id) })} />{point.name}{!draft.branchId && ` · ${branches.find(branch => branch.id === point.branchId)?.name ?? ""}`}</label>)}</div>{needsPoint && <p className={s.hint}>{available.length ? "اختر كاونترًا واحدًا على الأقل" : "لا توجد كاونترات مسجّلة في النطاق المختار"}</p>}</>}
      </fieldset>}
      <div className={s.actions}><button className={s.primary} disabled={!draft.name.trim() || needsPoint || !canEdit} type="submit">{company ? "حفظ شركة التوصيل" : "حفظ المجموعة"}</button></div>
    </fieldset>
  </form>;
}

function CustomerEditor({ kind, customer, groups, save }: { kind: "tax" | "group"; customer: PosDirectoryCustomer; groups: PosDirectoryGroup[]; save: Save }) {
  const canEdit = usePageCan("pos-main-settings").can("update");
  const [draft, setDraft] = useState(() => ({
    id: customer.id, revision: customer.revision, groupId: customer.groupId, taxNumber: customer.taxNumber ?? "",
    legalName: customer.legalName ?? "", street: customer.street ?? "", city: customer.city ?? "",
  }));
  const [error, setError] = useState("");
  function textField(key: "legalName" | "taxNumber" | "street" | "city", label: string, help: string, max: number) {
    return <Field label={label} help={help}>{id => <input id={id} maxLength={max} value={draft[key]} dir={key === "taxNumber" ? "ltr" : "auto"} inputMode={key === "taxNumber" ? "numeric" : "text"} onChange={e => { setError(""); setDraft({ ...draft, [key]: key === "taxNumber" ? normalizeLoyaltyDigits(e.target.value) : e.target.value }); }} />}</Field>;
  }
  return <form className={s.form} onSubmit={event => {
    event.preventDefault(); setError("");
    if (kind === "tax" && draft.taxNumber.trim() && (!/^3[0-9]{13}3$/.test(draft.taxNumber.trim()) || !draft.legalName.trim() || !draft.street.trim() || !draft.city.trim())) {
      setError("أدخل رقمًا ضريبيًا من ١٥ رقمًا يبدأ وينتهي بـ٣ وأكمل الاسم القانوني والشارع والمدينة"); return;
    }
    void save({ action: "customer", input: draft });
  }}>
    {kind === "tax" ? <fieldset><legend>بيانات المشتري على الفاتورة</legend><div className={s.grid}>
      {textField("legalName", "الاسم القانوني", "اسم المشتري المسجل ضريبيًا كما يظهر على فاتورته", 150)}
      {textField("taxNumber", "الرقم الضريبي", "رقم تسجيل المشتري في ضريبة القيمة المضافة المكوّن من ١٥ رقمًا", 15)}
      {textField("street", "الشارع", "اسم الشارع في العنوان الضريبي للمشتري", 200)}
      {textField("city", "المدينة", "المدينة المسجلة في عنوان المشتري الضريبي", 100)}
    </div></fieldset> : <Field label="مجموعة العميل" help="اختر مجموعة العميل أو اختر بدون مجموعة لإزالة ارتباطه الحالي">{id => <select id={id} value={draft.groupId ?? ""} onChange={e => setDraft({ ...draft, groupId: e.target.value || null })}><option value="">بدون مجموعة</option>{groups.filter(group => group.active || group.id === customer.groupId).map(group => <option key={group.id} value={group.id} disabled={!group.active}>{group.name}{group.active ? "" : " · غير مفعّل"}</option>)}</select>}</Field>}
    {error && <p className={s.alert} role="alert">{error}</p>}
    <div className={s.actions}><button className={s.primary} type="submit" disabled={!canEdit}>{kind === "tax" ? "حفظ بيانات المشتري" : "حفظ مجموعة العميل"}</button></div>
  </form>;
}
