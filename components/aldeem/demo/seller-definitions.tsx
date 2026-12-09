"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ChevronRight, Save, Undo2 } from "lucide-react";
import { SettingHelp } from "../counter-help";
import s from "../counter-definitions.module.css";
import { readAldeemSellerPermissions, saveAldeemSellerPermissions } from "@/app/actions/aldeem-seller-permissions";
import { usePageCan } from "../people/page-capability";

export type DemoSellerEmployee = { id: string; code: string; name: string; phone: string; branch: string };

const groups = [
  ["عمليات الفاتورة", ["إصدار التصحيح الضريبي مباشرة", "حذف الأصناف", "فتح الدرج", "إلغاء فاتورة", "إدخال مرتجعات", "إدخال الشبكات", "رقم المصادقة إجباري", "عرض فاتورة البيع في المرتجع", "إدخال بالباركود فقط"]],
  ["عمل البائع", ["السماح بخروج البائع", "منع تكرار الصنف", "استبدال من كاونتر آخر", "إيقاف الأصناف التي تجاوزت الحد", "سند صرف لاستبدال", "تحديد الإرجاع بعدد أيام", "مرتجع من سنوات سابقة", "قبول المرتجع لفاتورة بيع فقط", "استخدام الكروت الخاصة", "تنبيه في الجرد", "مبيعات آجلة", "إضافة عملاء نقديين"]],
  ["الخصم والعروض", ["منع الجمع بين الخصم والبونص", "استخدام العروض", "إنزال الأصناف في المرتجع", "إرجاع الفاتورة بكاملها", "استخدام كروت الحسم"]],
  ["الدفع والمرتجعات", ["مبيعات نقدية", "مرتجعات نقدية", "مرتجعات استبدال", "مقبوضات", "مصروفات", "مرتجعات شبكة", "المدفوع نقدًا", "المدفوع شبكة"]],
] as const;
const choices = [
  ["الكمية", ["تفعيل فقط", "تعطيل", "تفعيل مؤشر"]],
  ["سعر البيع", ["تفعيل فقط", "تعطيل", "تفعيل مؤشر", "محظور"]],
  ["القيمة", ["تفعيل فقط", "تعطيل", "تفعيل مؤشر"]],
  ["السعر شامل الضريبة", ["تفعيل فقط", "تعطيل", "تفعيل مؤشر"]],
  ["استخدام الخصم", ["غير مستخدم", "على إجمالي الفاتورة", "على مستوى الصنف", "الحسم"]],
  ["حد الحسم", ["غير مستخدم", "على إجمالي الفاتورة"]],
  ["حذف أجزاء العملة", ["تشغيل فقط", "تشغيل وتعديل", "تعديل فقط"]],
  ["طباعة الفاتورة", ["آخر فاتورة", "تعطيل", "كل الفواتير"]],
  ["إدخال بيانات العميل", ["دون طلب", "تنبيه", "إجباري"]],
] as const;
const limits = [
  ["الحد الأقصى للخصم (%)", "percent"], ["عدد أيام الإرجاع", "days"], ["عدد خانات الكمية", "digits"],
] as const;
const extras = ["تشغيل الفواتير المعلقة", "حذف الفواتير المعلقة", "طباعة الفواتير المعلقة", "إدخال عميل نقدي", "عدم تكرار إصدار العهدة", "بائع الصالة إجباري"] as const;
type Flag = (typeof groups)[number][1][number] | (typeof extras)[number];
const flagHelp: Record<Flag, string> = {
  "حذف الأصناف": "يسمح للبائع بإزالة صنف من سلة البيع قبل إتمام الفاتورة",
  "إصدار التصحيح الضريبي مباشرة": "يصدر البائع الإشعار الدائن والفاتورة البديلة خلال مهلة الكاونتر وعند إيقاف الصلاحية يرسل طلبًا لاعتماد الأدمن",
  "فتح الدرج": "يسمح للبائع بفتح درج النقدية من الكاونتر",
  "إلغاء فاتورة": "يمنح البائع صلاحية إلغاء الفاتورة كاملة",
  "إدخال مرتجعات": "يسمح للبائع بتسجيل الأصناف التي يعيدها العميل وكمياتها",
  "إدخال الشبكات": "يسمح للبائع بتسجيل مبلغ دفعه العميل بالبطاقة على جهاز الشبكة",
  "رقم المصادقة إجباري": "يطلب من البائع إدخال رقم الموافقة الظاهر على إيصال جهاز الشبكة عند تسجيل الدفع",
  "عرض فاتورة البيع في المرتجع": "يعرض الفاتورة الأصلية ليراجع البائع أصنافها وأسعارها أثناء تسجيل المرتجع",
  "إدخال بالباركود فقط": "يقصر إضافة الأصناف إلى الفاتورة على إدخال الباركود أو مسحه بالقارئ",
  "السماح بخروج البائع": "يسمح للبائع بإنهاء جلسة دخوله على الكاونتر",
  "منع تكرار الصنف": "عند التفعيل تزيد كمية السطر الموجود إذا أُضيف الصنف مرة أخرى، وعند الإيقاف يُضاف الصنف في سطر مستقل كل مرة مثل علبتين بوزنين مختلفين",
  "استبدال من كاونتر آخر": "يسمح بإجراء الاستبدال هنا حتى لو صدرت فاتورة البيع من كاونتر آخر",
  "إيقاف الأصناف التي تجاوزت الحد": "يوقف إضافة الصنف عند تجاوز الحد المحدد له في إعداداته",
  "سند صرف لاستبدال": "يتيح توثيق المبلغ المصروف للعميل عند الاستبدال، مثل فرق السعر إذا اختار صنفًا أرخص",
  "تحديد الإرجاع بعدد أيام": "يربط قبول المرتجع بالمهلة التي تدخلها في خانة «عدد أيام الإرجاع» ابتداءً من تاريخ البيع",
  "مرتجع من سنوات سابقة": "يسمح بإرجاع صنف صدرت فاتورته في سنة مالية سابقة",
  "قبول المرتجع لفاتورة بيع فقط": "يشترط ربط المرتجع بفاتورة البيع الأصلية",
  "استخدام الكروت الخاصة": "يسمح للبائع باستخدام البطاقات الخاصة التي تعتمدها المنشأة أثناء البيع",
  "تنبيه في الجرد": "يحدد ما إذا كان البائع يتلقى تنبيهًا عند التعامل مع صنف قيد الجرد",
  "مبيعات آجلة": "يسمح بإصدار فاتورة على حساب العميل يستحق سدادها لاحقًا",
  "إضافة عملاء نقديين": "يسمح للبائع بإضافة عميل إلى سجل العملاء النقديين لاختياره في المبيعات اللاحقة",
  "منع الجمع بين الخصم والبونص": "يمنع تطبيق الخصم ومنح البونص معًا في عملية البيع نفسها",
  "استخدام العروض": "يسمح للبائع بتطبيق عرض ترويجي على الأصناف المشمولة به",
  "إنزال الأصناف في المرتجع": "يسمح بإدراج أصناف فاتورة البيع في مستند الإرجاع",
  "إرجاع الفاتورة بكاملها": "يسمح بإرجاع جميع أصناف الفاتورة دفعة واحدة",
  "استخدام كروت الحسم": "يسمح بتطبيق الخصم المرتبط ببطاقة الحسم التي يقدمها العميل",
  "مبيعات نقدية": "يسمح للبائع بتسجيل عملية بيع يسددها العميل نقدًا",
  "مرتجعات نقدية": "يسمح برد قيمة الأصناف المرتجعة للعميل من نقدية الصندوق",
  "مرتجعات استبدال": "يسمح باستبدال الصنف المرتجع بصنف آخر",
  "مقبوضات": "يسمح بتسجيل مبلغ يستلمه الصندوق بسند قبض، مثل سداد مديونية عميل",
  "مصروفات": "يسمح بتسجيل مبلغ خرج من الصندوق وبيان سبب صرفه",
  "مرتجعات شبكة": "يسمح بتسجيل رد قيمة المرتجع إلى بطاقة العميل عبر الشبكة",
  "المدفوع نقدًا": "يتيح إدخال الجزء الذي دفعه العميل نقدًا عند تحصيل الفاتورة",
  "المدفوع شبكة": "يتيح إدخال الجزء الذي دفعه العميل بالبطاقة عند تحصيل الفاتورة",
  "تشغيل الفواتير المعلقة": "يسمح للبائع بفتح فاتورة محفوظة مؤقتًا ومتابعة البيع عليها",
  "حذف الفواتير المعلقة": "يسمح بإزالة فاتورة معلّقة من قائمة الفواتير المحفوظة مؤقتًا",
  "طباعة الفواتير المعلقة": "يسمح بطباعة تفاصيل الفاتورة وهي ما زالت معلّقة",
  "إدخال عميل نقدي": "يتيح تحديد بيانات العميل النقدي في عملية البيع الحالية",
  "عدم تكرار إصدار العهدة": "يمنع إصدار العهدة نفسها للبائع مرة ثانية",
  "بائع الصالة إجباري": "يشترط تحديد الموظف الذي خدم العميل في صالة البيع قبل إتمام الفاتورة",
};

const entryModes = "«تفعيل فقط» يتيح استخدام الحقل، و«تعطيل» يوقف استخدامه، و«تفعيل مؤشر» ينقل مؤشر الإدخال إليه";
const choiceHelp: Record<(typeof choices)[number][0], string> = {
  "الكمية": "عدد الوحدات من الصنف في سطر الفاتورة. " + entryModes,
  "سعر البيع": "سعر الوحدة الواحدة من الصنف. " + entryModes + "، و«محظور» يمنع البائع من تغيير السعر",
  "القيمة": "إجمالي سطر الصنف، مثل 30 ريالًا لثلاث قطع سعر الواحدة 10 ريالات. " + entryModes,
  "السعر شامل الضريبة": "سعر الوحدة بعد احتساب الضريبة. " + entryModes,
  "استخدام الخصم": "اختر «غير مستخدم» لإيقاف الخصم، أو «على إجمالي الفاتورة» لتخفيض المجموع، أو «على مستوى الصنف» لتخفيض سطر واحد، أو «الحسم» لاختيار وضع الحسم",
  "حد الحسم": "اختر «على إجمالي الفاتورة» لتطبيق سقف الخصم على المجموع، أو «غير مستخدم» لترك هذا القيد معطّلًا",
  "حذف أجزاء العملة": "يتعلق بإسقاط الهللات عند التسوية. «تشغيل فقط» يتيح الإسقاط، و«تشغيل وتعديل» يتيح الإسقاط وتغيير القيمة، و«تعديل فقط» يخصصها للتعديل اليدوي",
  "طباعة الفاتورة": "«آخر فاتورة» يسمح بطباعة أحدث فاتورة، و«كل الفواتير» يتيح اختيار فاتورة سابقة، و«تعطيل» يوقف صلاحية الطباعة للبائع",
  "إدخال بيانات العميل": "«دون طلب» يتيح متابعة البيع مباشرة، و«تنبيه» يذكّر البائع بإدخال البيانات، و«إجباري» يشترط إدخالها لإكمال الفاتورة",
};
const limitHelp: Record<(typeof limits)[number][1], string> = {
  percent: "أعلى نسبة خصم مسموحة للبائع، مثل 10 لمنحه خصمًا يصل إلى 10٪",
  days: "المهلة من تاريخ البيع لقبول المرتجع عند تفعيل تحديد الإرجاع، مثل 7 أيام",
  digits: "عدد المنازل العشرية المسموحة في الكمية، مثل 3 منازل لكتابة وزن 0.125 كجم",
};

type Definition = { flags: string[]; modes: Record<string, string>; numbers: Record<string, string> };
// The options the live account enforces (POS sale and refund checks in the database, basket, drawer and held invoices at the cashier)
const enforcedFlags = new Set<string>(["منع تكرار الصنف", "حذف الأصناف", "فتح الدرج", "إلغاء فاتورة", "إدخال مرتجعات", "إدخال الشبكات", "رقم المصادقة إجباري", "إدخال بالباركود فقط", "السماح بخروج البائع", "تحديد الإرجاع بعدد أيام", "مرتجع من سنوات سابقة", "قبول المرتجع لفاتورة بيع فقط", "استخدام العروض", "استخدام كروت الحسم", "مبيعات نقدية", "مرتجعات نقدية", "مرتجعات شبكة", "مبيعات آجلة", "تشغيل الفواتير المعلقة", "حذف الفواتير المعلقة", "بائع الصالة إجباري", "مقبوضات", "مصروفات", "مرتجعات استبدال", "سند صرف لاستبدال", "استبدال من كاونتر آخر", "عرض فاتورة البيع في المرتجع", "إنزال الأصناف في المرتجع", "إرجاع الفاتورة بكاملها", "منع الجمع بين الخصم والبونص", "المدفوع نقدًا", "المدفوع شبكة", "إيقاف الأصناف التي تجاوزت الحد", "عدم تكرار إصدار العهدة", "طباعة الفواتير المعلقة", "إضافة عملاء نقديين", "إدخال عميل نقدي", "استخدام الكروت الخاصة", "إصدار التصحيح الضريبي مباشرة", "تنبيه في الجرد"]);
const enforcedChoices = new Set<string>(["طباعة الفاتورة", "إدخال بيانات العميل", "الكمية", "سعر البيع", "القيمة", "السعر شامل الضريبة", "حذف أجزاء العملة", "استخدام الخصم", "حد الحسم"]);
const enforcedLimits = new Set<string>(["percent", "days", "digits"]);
// What a switch actually does in the live account, where its demo name says more
const liveLabels: Partial<Record<Flag, { label: string; help: string }>> = { "إلغاء فاتورة": { label: "تفريغ سلة البيع", help: "يسمح للبائع بإفراغ سلة البيع الحالية وبدء فاتورة جديدة" } };
const defaults = (): Definition => ({
  flags: ["حذف الأصناف", "فتح الدرج", "إدخال مرتجعات", "مبيعات نقدية", "مرتجعات نقدية", "المدفوع نقدًا", "إدخال الشبكات", "المدفوع شبكة", "مرتجعات شبكة", "منع تكرار الصنف"],
  modes: Object.fromEntries(choices.map(([label, options]) => [label, options[0]])),
  numbers: { percent: "", days: "", digits: "" },
});
const storageKey = (id: string) => "aldeem:demo:seller-definition:v1:" + id;

export function demoSellerMayOpenDrawer(id:string) {
  if (!id) return false;
  try { const raw=localStorage.getItem(storageKey(id)); return (raw ? JSON.parse(raw).flags : defaults().flags)?.includes("فتح الدرج") === true; }
  catch { return false; }
}

export function SellerPermissions({ employee, onDirty, account = false }: { employee?: DemoSellerEmployee; onDirty?: (dirty: boolean) => void; account?: boolean }) {
  const demo = Boolean(onDirty) && !account;
  // Saving a seller needs «اعتماد» on «إدارة نقاط البيع» or «تعديل» on «إعدادات نقاط البيع الرئيسية», as the database checks
  const branchPos = usePageCan("branch-pos-management"), mainSettings = usePageCan("pos-main-settings");
  const canEdit = !account || branchPos.can("approve") || mainSettings.can("update");
  const [revision, setRevision] = useState(0);
  const [stored, setStored] = useState(false);
  const [saving, setSaving] = useState(false);
  const [values, setValues] = useState<Definition>(() => demo ? defaults() : { flags: [], modes: {}, numbers: {} });
  const [saved, setSaved] = useState(values);
  const [ready, setReady] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!demo || !employee) return;
    try {
      const raw = localStorage.getItem(storageKey(employee.id));
      if (raw) {
        const data = JSON.parse(raw) as Definition;
        if (!Array.isArray(data.flags) || !data.modes || !data.numbers) throw new Error();
        setValues(data);
        setSaved(data);
      }
    } catch { setFeedback("تعذرت قراءة التعريف المحفوظ على هذا الجهاز"); }
    setReady(true);
  }, [employee?.id, demo]);
  // The live account reads the chosen seller's saved options; a seller with none shows the defaults the cashier applies
  useEffect(() => {
    if (!account || !employee) return;
    let active = true;
    void readAldeemSellerPermissions(employee.id).then(result => {
      if (!active) return;
      if (!result.ok) { setFeedback(result.message); setFailed(true); setReady(false); return; }
      const loaded: Definition = { flags: result.data.flags, modes: result.data.choices, numbers: result.data.limits };
      setValues(loaded); setSaved(loaded); setRevision(result.data.revision); setStored(result.data.saved); setReady(true); setFeedback(""); setFailed(false);
    }, () => { if (active) { setFeedback("تعذر قراءة تعريف البائع أعد المحاولة"); setFailed(true); } });
    return () => { active = false; };
  }, [employee, account, attempt]);
  function edit(next: Definition) { setValues(next); onDirty?.(true); setFeedback(""); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (account) {
      if (!employee || !ready || saving) return;
      setSaving(true); setFeedback("");
      try {
        const result = await saveAldeemSellerPermissions(employee.id, values.flags, values.modes, values.numbers, revision);
        if (!result.ok) { setFeedback(result.message); setFailed(true); return; }
        setFailed(false);
        const next: Definition = { flags: result.data.flags, modes: result.data.choices, numbers: result.data.limits };
        setValues(next); setSaved(next); setRevision(result.data.revision); setStored(true);
        setFeedback("حُفظ تعريف البائع وتطبقه نقطة البيع من أول عملية بعد الحفظ");
      } catch { setFeedback("تعذر تأكيد الحفظ تحقق من الاتصال ثم أعد المحاولة"); setFailed(true); }
      finally { setSaving(false); }
      return;
    }
    if (!demo || !employee || !ready) return;
    try {
      localStorage.setItem(storageKey(employee.id), JSON.stringify(values));
      setSaved(values); onDirty?.(false); setFailed(false); setFeedback("حُفظ تعريف البائع في العرض التجريبي");
    } catch { setFailed(true); setFeedback("تعذر الحفظ في هذا المتصفح"); }
  }
  function checkbox(label: Flag) {
    const live = account ? liveLabels[label] : undefined;
    return <div className={s.flag} key={label}><SettingHelp label={live?.label ?? label} explanation={live?.help ?? flagHelp[label]}><label><input type="checkbox" checked={values.flags.includes(label)} onChange={e =>
      edit({ ...values, flags: e.target.checked ? [...values.flags, label] : values.flags.filter(item => item !== label) })} />{live?.label ?? label}</label></SettingHelp></div>;
  }
  return <form onSubmit={event => void save(event)}><fieldset className={s.form} disabled={!ready || saving || !canEdit}>
    {account && employee && ready && <p className={s.hint} role="status">{stored ? "تعريف محفوظ لهذا البائع وتطبقه نقطة البيع" : "لا يوجد تعريف محفوظ لهذا البائع وتطبق نقطة البيع الخيارات الافتراضية الظاهرة حتى تحفظها"}</p>}
    {account && !employee && <p className={s.hint}>اختر البائع من الموظفين لعرض خياراته وحفظها</p>}
    {account && employee && ready && !canEdit && <p className={s.hint}>تعديل تعريف البائعين ليس ضمن صلاحياتك ويظهر لك للاطلاع</p>}
    {account && employee && !ready && !failed && <p className={s.hint} role="status">جار تحميل تعريف البائع</p>}
    <fieldset><legend>بيانات الموظف</legend><dl className={s.grid}>
      {Object.entries({ "رقم الموظف": employee?.code, "اسم البائع": employee?.name, "الفرع": employee?.branch, "الهاتف": employee?.phone }).map(([label, value]) =>
        <div key={label}><dt className={s.hint}>{label}</dt><dd style={{ margin: 0 }}><bdi>{value || "—"}</bdi></dd></div>)}
    </dl></fieldset>
    {groups.map(([title, labels]) => { const shown = account ? labels.filter(label => enforcedFlags.has(label)) : labels; return shown.length ? <fieldset key={title}><legend>{title}</legend><div className={s.options}>{shown.map(checkbox)}</div></fieldset> : null; })}
    <fieldset><legend>صلاحيات التعديل</legend><div className={s.grid}>
      {choices.filter(([label]) => !account || enforcedChoices.has(label)).map(([label, options], index) => <div className={s.field} key={label}><SettingHelp label={label} explanation={choiceHelp[label]}><label htmlFor={`seller-mode-${index}`}>{label}</label></SettingHelp><select id={`seller-mode-${index}`} value={values.modes[label] ?? ""} onChange={e => edit({ ...values, modes: { ...values.modes, [label]: e.target.value } })}>
        {!demo && <option value="">—</option>}{options.map(option => <option key={option}>{option}</option>)}</select></div>)}
      {limits.filter(([, key]) => !account || enforcedLimits.has(key)).map(([label, key]) => <div className={s.field} key={key}><SettingHelp label={label} explanation={limitHelp[key]}><label htmlFor={`seller-limit-${key}`}>{label}</label></SettingHelp><input id={`seller-limit-${key}`} type="number" min="0" step={key === "percent" ? "0.01" : "1"} max={key === "percent" ? 100 : undefined} value={values.numbers[key] ?? ""} onChange={e => edit({ ...values, numbers: { ...values.numbers, [key]: e.target.value } })} /></div>)}
    </div></fieldset>
    {(() => { const shown = account ? extras.filter(label => enforcedFlags.has(label)) : extras; return shown.length ? <fieldset><legend>الفواتير والعملاء</legend><div className={s.options}>{shown.map(checkbox)}</div></fieldset> : null; })()}
    {account && employee && canEdit && <div className={s.actions}>
      <button className={s.primary} type="submit" disabled={!ready || saving || JSON.stringify(values) === JSON.stringify(saved) && stored}><Save size={16} />{saving ? "جار الحفظ" : "حفظ تعريف البائع"}</button>
      <button type="button" disabled={saving || JSON.stringify(values) === JSON.stringify(saved)} onClick={() => { setValues(saved); setFeedback(""); }}><Undo2 size={16} />تراجع</button>
    </div>}
    {demo && <div className={s.actions}>
      <SettingHelp label="حفظ تعريف البائع" explanation="يحفظ خيارات الموظف المحدد في العرض التجريبي على هذا الجهاز"><button className={s.primary} type="submit"><Save size={16} />حفظ تعريف البائع</button></SettingHelp>
      <SettingHelp label="تراجع" explanation="يعيد إعدادات البائع إلى آخر نسخة محفوظة ويلغي التعديلات الحالية"><button type="button" disabled={values === saved} onClick={() => { setValues(saved); onDirty?.(false); setFeedback(""); }}><Undo2 size={16} />تراجع</button></SettingHelp>
    </div>}
    {feedback && <p role={failed ? "alert" : "status"} className={failed ? s.alert : s.notice}>{feedback}</p>}
  </fieldset>
  {account && employee && failed && !ready && <div className={s.actions}><button type="button" onClick={() => { setFeedback(""); setFailed(false); setAttempt(value => value + 1); }}>إعادة المحاولة</button></div>}
  </form>;
}

export default function DemoSellerDefinitions({ employees, onExit }: { employees: DemoSellerEmployee[]; onExit: () => void }) {
  const [employeeId, setEmployeeId] = useState(employees[0]?.id ?? "");
  const [dirty, setDirty] = useState(false);
  const employee = employees.find(row => row.id === employeeId);
  const canLeave = () => !dirty || window.confirm("تجاهل التعديلات غير المحفوظة؟");
  return <section dir="rtl" className={s.page} aria-labelledby="seller-title">
    <header className={s.header}><div><span>إعدادات نقاط البيع الرئيسية</span><h1 id="seller-title">تعريف البائعين</h1></div>
      <button type="button" onClick={() => { if (canLeave()) onExit(); }}><ChevronRight size={16} />رجوع للإعدادات</button></header>
    <div className={s.toolbar}><div className={s.field}><SettingHelp label="اختيار البائع من الموظفين" explanation="اختر الموظف الذي تريد ضبط خيارات البيع له. لكل موظف تعريف مستقل، والأسماء هنا من سجل الموظفين التجريبي"><label htmlFor="seller-employee">اختيار البائع من الموظفين</label></SettingHelp><select id="seller-employee" value={employeeId} onChange={e => { if (canLeave()) { setDirty(false); setEmployeeId(e.target.value); } }}>
      {!employees.length && <option value="">لا يوجد موظفون في العرض التجريبي</option>}
      {employees.map(row => <option key={row.id} value={row.id}>{row.name} — {row.code}</option>)}
    </select></div><p className={s.hint}>هذه بيانات موظفين تجريبية للتعرّف على إعدادات البائع</p></div>
    {employee && <SellerPermissions key={employee.id} employee={employee} onDirty={setDirty} />}
  </section>;
}
