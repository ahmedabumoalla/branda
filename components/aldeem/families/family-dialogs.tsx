"use client";

import { useEffect, useRef, useState } from "react";
import { HandCoins, PackageMinus, PackagePlus, PencilLine, Plus, ScanBarcode, Trash2, UsersRound } from "lucide-react";
import { AldeemDialog } from "@/components/aldeem/people/dialog";
import { usePageCan } from "@/components/aldeem/people/page-capability";
import { TrailButton } from "@/components/aldeem/trail/record-trail";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { readAldeemFamilyAction, writeAldeemFamilyAction } from "@/app/actions/aldeem-families";
import {
  FAMILY_MODES, SETTLEMENT_STATUS, familyDate, familyMoney, familyQty,
  type FamilyAction, type FamilyDetail, type FamilyMode, type FamilyOptions, type FamilyProfile,
} from "@/lib/aldeem/families";
import s from "./families.module.css";
import { AldeemReportExport } from "@/components/aldeem/report-export";
import { periodLabel, type AldeemReport } from "@/lib/export/aldeem-report";

const parseQty = (value: string) => { const n = Number(value.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(",", ".")); return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN; };

/** Sends one family action with a stable request id per payload, so a retry never doubles a receipt or a payment */
export function useFamilyWrite() {
  const request = useRef<{ key: string; id: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  async function run(action: FamilyAction, payload: unknown, done?: string) {
    if (busy) return null;
    const key = action + JSON.stringify(payload);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true); setMessage(null);
    try {
      const result = await writeAldeemFamilyAction(request.current.id, action, payload);
      if (!result.ok) { setMessage({ text: result.message, error: true }); return null; }
      request.current = null;
      if (done) setMessage({ text: done, error: false });
      return result.data;
    } catch { setMessage({ text: "تعذر الاتصال حاول مجددًا", error: true }); return null; }
    finally { setBusy(false); }
  }
  return { run, busy, message, setMessage };
}

type Line = { item: string; quantity: string; cost: string };
/** A cashier's counter receipt opened for approval: its family, warehouse and quantities come in, the approver adds the costs */
export type ReceivePreset = { family: string; warehouse: string; mode: FamilyMode; note: string; lines: Line[]; number: number };
export type ReceivePayload = { family: string; warehouse: string; mode: FamilyMode; note?: string; lines: { item: string; quantity: number; cost: number }[] };

/** Receiving a family's goods into a warehouse the user holds «وارد» on */
export function ReceiveDialog({ options, presetFamily, preset, submit, onClose, onDone }: {
  options: FamilyOptions; presetFamily?: string; preset?: ReceivePreset;
  /** Replaces the plain receipt, for the approval of a counter receipt */
  submit?: (payload: ReceivePayload) => Promise<{ ok: true } | { ok: false; message: string }>;
  onClose: () => void; onDone: () => void;
}) {
  const warehouses = options.warehouses.filter(w => w.receipt);
  const [family, setFamily] = useState(preset?.family ?? presetFamily ?? (options.families.length === 1 ? options.families[0].id : ""));
  const [warehouse, setWarehouse] = useState(preset?.warehouse ?? (warehouses.length === 1 ? warehouses[0].id : ""));
  const chosen = options.families.find(f => f.id === family);
  const [mode, setMode] = useState<FamilyMode>(preset?.mode ?? chosen?.mode ?? "after_sale");
  const [lines, setLines] = useState<Line[]>(preset?.lines ?? []);
  const [scan, setScan] = useState("");
  const [scanMiss, setScanMiss] = useState("");
  const [note, setNote] = useState(preset?.note ?? "");
  const { run, busy: writing, message: written } = useFamilyWrite();
  const [deciding, setDeciding] = useState(false);
  const [decided, setDecided] = useState<{ text: string; error: boolean } | null>(null);
  const busy = writing || deciding, message = decided ?? written;
  const locked = !!preset;
  const items = chosen?.items ?? [];
  const add = (id: string) => { const item = items.find(i => i.id === id); if (!item || lines.some(l => l.item === id)) return; setLines(current => [...current, { item: id, quantity: "1", cost: String(item.cost ?? 0) }]); };
  const total = lines.reduce((sum, line) => sum + (parseQty(line.quantity) || 0) * (Number(line.cost) || 0), 0);
  const badLine = lines.some(line => !(parseQty(line.quantity) > 0) || !(Number(line.cost) >= 0));
  const ready = family && warehouse && lines.length > 0 && !badLine;
  async function save() {
    const payload: ReceivePayload = { family, warehouse, mode, note: note.trim() || undefined, lines: lines.map(line => ({ item: line.item, quantity: parseQty(line.quantity), cost: Number(line.cost) })) };
    if (submit) {
      setDeciding(true); setDecided(null);
      try { const result = await submit(payload); if (result.ok) onDone(); else setDecided({ text: result.message, error: true }); }
      catch { setDecided({ text: "تعذر الاتصال حاول مجددًا", error: true }); }
      finally { setDeciding(false); }
      return;
    }
    const id = await run("receive", payload);
    if (id) onDone();
  }
  return <AldeemDialog open title={preset ? `اعتماد استلام الكاشير رقم ${preset.number}` : "استلام من أسرة منتجة"} subtitle={preset ? "راجع الكميات وأدخل تكلفة كل منتج وعند الاعتماد تدخل المستودع ويُقيد المبلغ للأسرة" : "تدخل الكميات مستودع الفرع بتكلفتها ويُقيد المبلغ للأسرة في حسابها"} icon={<PackagePlus size={20} />} size="lg"
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={!ready || busy} onClick={() => void save()}>{busy ? "جار الحفظ" : preset ? "اعتماد وتحويل لفاتورة" : "تأكيد الاستلام"}</button></div>}>
    <div className={s.sheet}>
      <div className={s.grid2}>
        <label className={s.field}>الأسرة المنتجة<select value={family} disabled={locked} onChange={event => { setFamily(event.target.value); setLines([]); setMode(options.families.find(f => f.id === event.target.value)?.mode ?? "after_sale"); }}>
          <option value="">اختر الأسرة</option>{options.families.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className={s.field}>مستودع الاستلام<select value={warehouse} disabled={locked} onChange={event => setWarehouse(event.target.value)}>
          <option value="">اختر المستودع</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}{w.branch ? ` · ${w.branch}` : ""}</option>)}</select></label>
        <label className={s.field}>طريقة التسوية<select value={mode} onChange={event => setMode(event.target.value as FamilyMode)}>{Object.entries(FAMILY_MODES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          <small>{mode === "cash" ? "يُنشأ مبلغ الاستلام تسوية معتمدة تنتظر من يملك السداد" : "تُسدد الأسرة لاحقًا من صفحة التسويات"}</small></label>
        <label className={s.field}>إضافة منتج<select value="" disabled={!family} onChange={event => add(event.target.value)}>
          <option value="">{family ? "اختر منتجًا من منتجات الأسرة" : "اختر الأسرة أولًا"}</option>{items.filter(i => !lines.some(l => l.item === i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label className={`${s.field} ${s.wide}`}><span><ScanBarcode size={15} aria-hidden="true" /> أو امسح باركود المنتج</span>
          <input value={scan} disabled={!family} dir="ltr" onChange={event => setScan(event.target.value)} onKeyDown={event => {
            if (event.key !== "Enter") return; event.preventDefault();
            const code = scan.trim(); if (!code) return;
            const hit = items.find(i => i.barcode === code || i.sku === code); if (hit) { add(hit.id); setScanMiss(""); } else setScanMiss(code); setScan("");
          }} />{scanMiss && <small role="status">لا يوجد منتج بالباركود {scanMiss} ضمن منتجات هذه الأسرة</small>}</label>
      </div>
      {lines.length > 0 && <div className={s.linesWrap}><table className={s.lines}>
        <thead><tr><th>المنتج</th><th>الكمية</th><th>تكلفة الوحدة</th><th>الإجمالي</th><th><span className={s.srOnly}>حذف</span></th></tr></thead>
        <tbody>{lines.map((line, index) => {
          const item = items.find(i => i.id === line.item);
          return <tr key={line.item}>
            <td><strong>{item?.name}</strong><div className={s.muted}>{item?.unit}</div></td>
            <td><input inputMode="decimal" value={line.quantity} aria-label={`كمية ${item?.name ?? ""}`} aria-invalid={!(parseQty(line.quantity) > 0)} onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, quantity: event.target.value } : row))} /></td>
            <td><input inputMode="decimal" value={line.cost} aria-label={`تكلفة ${item?.name ?? ""}`} aria-invalid={!(Number(line.cost) >= 0)} onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, cost: event.target.value } : row))} /></td>
            <td className={s.money}>{familyMoney((parseQty(line.quantity) || 0) * (Number(line.cost) || 0))}</td>
            <td><button type="button" className={s.remove} aria-label={`حذف ${item?.name ?? ""}`} onClick={() => setLines(current => current.filter((_, at) => at !== index))}><Trash2 size={15} aria-hidden="true" /></button></td>
          </tr>;
        })}</tbody>
      </table></div>}
      {badLine && <p className={s.error} role="status">أدخل كمية أكبر من صفر وتكلفة بالأرقام لكل منتج</p>}
      {family && !items.length && <p className={s.muted}>لا توجد منتجات مسجلة لهذه الأسرة أضفها من ملف الأسرة أولًا</p>}
      <div className={s.total}><span>إجمالي الاستلام</span><span className={s.money}>{familyMoney(total)} ر.س</span></div>
      <label className={s.field}>ملاحظة<small>اختياري</small><textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}

/** Returning goods to a family from a warehouse the user holds «صادر» on */
export function ReturnDialog({ options, presetFamily, onClose, onDone }: { options: FamilyOptions; presetFamily?: string; onClose: () => void; onDone: () => void }) {
  const warehouses = options.warehouses.filter(w => w.issue);
  const [family, setFamily] = useState(presetFamily ?? "");
  const [warehouse, setWarehouse] = useState(warehouses.length === 1 ? warehouses[0].id : "");
  const [lines, setLines] = useState<{ item: string; quantity: string }[]>([]);
  const [reason, setReason] = useState("");
  const { run, busy, message } = useFamilyWrite();
  const items = options.families.find(f => f.id === family)?.items ?? [];
  const badLine = lines.some(line => !(parseQty(line.quantity) > 0));
  const ready = family && warehouse && lines.length > 0 && !badLine && reason.trim().length >= 2;
  async function save() {
    const id = await run("return", { family, warehouse, reason: reason.trim(), lines: lines.map(line => ({ item: line.item, quantity: parseQty(line.quantity) })) });
    if (id) onDone();
  }
  return <AldeemDialog open title="إرجاع منتجات لأسرة منتجة" subtitle="تخرج الكميات من المستودع بتكلفتها ويُخصم مبلغها من مستحقات الأسرة" icon={<PackageMinus size={20} />} size="lg"
    onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="danger" disabled={!ready || busy} onClick={() => void save()}>{busy ? "جار الحفظ" : "تأكيد الإرجاع"}</button></div>}>
    <div className={s.sheet}>
      <div className={s.grid2}>
        <label className={s.field}>الأسرة المنتجة<select value={family} onChange={event => { setFamily(event.target.value); setLines([]); }}>
          <option value="">اختر الأسرة</option>{options.families.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        <label className={s.field}>المستودع<select value={warehouse} onChange={event => setWarehouse(event.target.value)}>
          <option value="">اختر المستودع</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label className={`${s.field} ${s.wide}`}>إضافة منتج<select value="" disabled={!family} onChange={event => { const id = event.target.value; if (id && !lines.some(l => l.item === id)) setLines(current => [...current, { item: id, quantity: "1" }]); }}>
          <option value="">اختر منتجًا</option>{items.filter(i => !lines.some(l => l.item === i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
      </div>
      {lines.length > 0 && <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>المنتج</th><th>الكمية</th><th><span className={s.srOnly}>حذف</span></th></tr></thead>
        <tbody>{lines.map((line, index) => <tr key={line.item}><td>{items.find(i => i.id === line.item)?.name}</td>
          <td><input inputMode="decimal" value={line.quantity} aria-label={`كمية ${items.find(i => i.id === line.item)?.name ?? ""}`} aria-invalid={!(parseQty(line.quantity) > 0)} onChange={event => setLines(current => current.map((row, at) => at === index ? { ...row, quantity: event.target.value } : row))} /></td>
          <td><button type="button" className={s.remove} aria-label={`حذف ${items.find(i => i.id === line.item)?.name ?? ""}`} onClick={() => setLines(current => current.filter((_, at) => at !== index))}><Trash2 size={15} aria-hidden="true" /></button></td></tr>)}</tbody></table></div>}
      {badLine && <p className={s.error} role="status">أدخل كمية أكبر من صفر لكل منتج</p>}
      <label className={s.field}>سبب الإرجاع<small>مطلوب ويظهر في كشف الأسرة</small><textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} placeholder="مثل منتجات منتهية أو تالفة" /></label>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}

type FamilyDraft = { id?: string; revision?: number; name: string; active: boolean; profile: FamilyProfile };
/** New family or edit of its file */
export function FamilyEditor({ initial, onClose, onDone }: { initial?: FamilyDraft; onClose: () => void; onDone: (id: string) => void }) {
  const [draft, setDraft] = useState<FamilyDraft>(initial ?? { name: "", active: true, profile: { defaultMode: "after_sale" } });
  const { run, busy, message } = useFamilyWrite();
  const set = (key: keyof FamilyProfile, value: string) => setDraft(current => ({ ...current, profile: { ...current.profile, [key]: value } }));
  async function save() {
    const profile = Object.fromEntries(Object.entries(draft.profile).map(([key, value]) => [key, String(value ?? "").trim()]).filter(([, value]) => value !== ""));
    const id = await run("family", { ...draft, name: draft.name.trim(), profile: { defaultMode: "after_sale", ...profile } });
    if (id) onDone(id);
  }
  const text = (key: keyof FamilyProfile, label: string, extra: Record<string, string | number> = {}) =>
    <label className={s.field}>{label}<small>اختياري</small><input value={(draft.profile[key] as string) ?? ""} maxLength={160} {...extra} onChange={event => set(key, event.target.value)} /></label>;
  return <AldeemDialog open title={draft.id ? `تعديل ${draft.name}` : "أسرة منتجة جديدة"} icon={<UsersRound size={20} />} size="lg" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={busy || draft.name.trim().length < 2} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ"}</button></div>}>
    <div className={s.sheet}>
      <div className={s.grid2}>
        <label className={s.field}>اسم الأسرة أو النشاط<small>مطلوب بحرفين على الأقل</small><input value={draft.name} maxLength={160} aria-invalid={draft.name.length > 0 && draft.name.trim().length < 2} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label className={s.field}>جوال الأسرة<small>تدخل به الأسرة صفحتها برمز واتساب</small><input dir="ltr" inputMode="tel" value={draft.profile.phone ?? ""} maxLength={30} onChange={event => set("phone", event.target.value)} placeholder="05xxxxxxxx" /></label>
        {text("ownerName", "اسم صاحبة الأسرة")}
        {text("city", "المدينة")}
        <label className={s.field}>طريقة التسوية المعتادة<select value={draft.profile.defaultMode ?? "after_sale"} onChange={event => set("defaultMode", event.target.value)}>{Object.entries(FAMILY_MODES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {text("licenseNumber", "رقم وثيقة العمل الحر أو الترخيص")}
        {text("licenseExpiry", "انتهاء الوثيقة", { type: "date" })}
        {text("nationalId", "رقم الهوية")}
        {text("bankName", "البنك")}
        {text("iban", "الآيبان", { dir: "ltr" })}
        <label className={`${s.field} ${s.wide}`}>ملاحظات<small>اختياري</small><textarea value={draft.profile.note ?? ""} maxLength={1000} onChange={event => set("note", event.target.value)} /></label>
        {draft.id && <label className={s.field}>الحالة<select value={draft.active ? "1" : "0"} onChange={event => setDraft({ ...draft, active: event.target.value === "1" })}><option value="1">فعالة</option><option value="0">موقوفة</option></select></label>}
      </div>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}

type ProductDraft = { name: string; unit: string; barcode: string; flavor: string; cost: string; price: string };
/** A new product for the family, or the edit of one of its products (its unit only while nothing was received) */
function ProductEditor({ family, initial, onClose, onDone }: { family: string; initial?: ProductDraft & { id: string; received: boolean }; onClose: () => void; onDone: () => void }) {
  const [draft, setDraft] = useState<ProductDraft>(initial ?? { name: "", unit: "حبة", barcode: "", flavor: "", cost: "", price: "" });
  const { run, busy, message } = useFamilyWrite();
  const costInvalid = draft.cost.trim() !== "" && !(Number(draft.cost) >= 0), priceInvalid = draft.price.trim() !== "" && !(Number(draft.price) >= 0);
  async function save() {
    if (costInvalid || priceInvalid) return;
    const id = await run(initial ? "item_update" : "item", { family, ...(initial ? { item: initial.id } : {}), name: draft.name.trim(), unit: draft.unit.trim() || undefined, barcode: draft.barcode.trim() || undefined, flavor: draft.flavor.trim() || undefined,
      cost: draft.cost ? Number(draft.cost) : undefined, price: draft.price ? Number(draft.price) : undefined });
    if (id) onDone();
  }
  return <AldeemDialog open title={initial ? `تعديل ${initial.name}` : "منتج جديد للأسرة"} icon={initial ? <PencilLine size={20} /> : <Plus size={20} />} size="md" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={busy || draft.name.trim().length < 2 || costInvalid || priceInvalid} onClick={() => void save()}>{busy ? "جار الحفظ" : "حفظ المنتج"}</button></div>}>
    <div className={s.sheet}><div className={s.grid2}>
      <label className={`${s.field} ${s.wide}`}>اسم المنتج<input value={draft.name} maxLength={150} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
      <label className={s.field}>الوحدة{initial?.received && <small>لا تتغير بعد استلام المنتج</small>}<input value={draft.unit} maxLength={30} disabled={initial?.received} onChange={event => setDraft({ ...draft, unit: event.target.value })} /></label>
      <label className={s.field}>النكهة<small>اختياري</small><input value={draft.flavor} maxLength={100} onChange={event => setDraft({ ...draft, flavor: event.target.value })} /></label>
      <label className={s.field}>الباركود<small>اختياري</small><input dir="ltr" value={draft.barcode} maxLength={64} onChange={event => setDraft({ ...draft, barcode: event.target.value })} /></label>
      <label className={s.field}>تكلفة الشراء من الأسرة<input inputMode="decimal" dir="ltr" aria-invalid={costInvalid} value={draft.cost} onChange={event => setDraft({ ...draft, cost: event.target.value })} />{costInvalid && <small className={s.invalid}>اكتب التكلفة بالأرقام</small>}</label>
      <label className={s.field}>سعر البيع<small>اختياري</small><input inputMode="decimal" dir="ltr" aria-invalid={priceInvalid} value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value })} />{priceInvalid && <small className={s.invalid}>اكتب السعر بالأرقام</small>}</label>
    </div>
    {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}</div>
  </AldeemDialog>;
}

/** Settlement approval: an amount within what the family is owed after approved settlements */
export function SettleDialog({ family, owed, onClose, onDone }: { family: { id: string; name: string }; owed: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(owed > 0 ? String(Math.round(owed * 100) / 100) : "");
  const [note, setNote] = useState("");
  const { run, busy, message } = useFamilyWrite();
  const value = Number(amount);
  const amountError = amount.trim() === "" ? "" : !(value > 0) ? "اكتب مبلغًا أكبر من صفر" : value > Math.round(owed * 100) / 100 ? `المبلغ أكبر من المتاح للتسوية ${familyMoney(owed)} ر.س` : "";
  async function save() { if (amountError) return; if (await run("settle", { family: family.id, amount: value, note: note.trim() || undefined })) onDone(); }
  return <AldeemDialog open title={`اعتماد تسوية ${family.name}`} subtitle={`المتاح للتسوية ${familyMoney(owed)} ر.س`} icon={<HandCoins size={20} />} size="md" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={busy || !(value > 0) || !!amountError} onClick={() => void save()}>{busy ? "جار الحفظ" : "اعتماد التسوية"}</button></div>}>
    <div className={s.sheet}>
      <label className={s.field}>المبلغ<input inputMode="decimal" dir="ltr" aria-invalid={!!amountError} value={amount} onChange={event => setAmount(event.target.value)} />{amountError && <small className={s.invalid}>{amountError}</small>}</label>
      <label className={s.field}>ملاحظة<small>اختياري</small><textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>
      <p className={s.muted}>السداد من صلاحية موظف آخر غير الذي يعتمد التسوية</p>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}

/** Paying an approved settlement from a treasury */
export function PayDialog({ settlement, accounts, onClose, onDone }: { settlement: { id: string; number: number; amount: number; revision: number; family: string }; accounts: FamilyOptions["accounts"]; onClose: () => void; onDone: () => void }) {
  const [account, setAccount] = useState(accounts.length === 1 ? accounts[0].id : "");
  const { run, busy, message } = useFamilyWrite();
  const chosen = accounts.find(a => a.id === account);
  // A cash treasury pays only what it holds; the database refuses the rest with the same message
  const short = chosen?.kind === "cash" && typeof chosen.balance === "number" && chosen.balance + 0.005 < settlement.amount;
  async function save() { if (short) return; if (await run("pay", { id: settlement.id, revision: settlement.revision, account })) onDone(); }
  return <AldeemDialog open title={`سداد تسوية رقم ${settlement.number}`} subtitle={`${settlement.family} · ${familyMoney(settlement.amount)} ر.س`} icon={<HandCoins size={20} />} size="md" onClose={() => { if (!busy) onClose(); }}
    footer={<div className={s.footer}><button type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      <button type="button" data-tone="primary" disabled={busy || !account || short} onClick={() => void save()}>{busy ? "جار السداد" : "تأكيد السداد"}</button></div>}>
    <div className={s.sheet}>
      <label className={s.field}>السداد من<select value={account} onChange={event => setAccount(event.target.value)}><option value="">اختر الصندوق أو البنك</option>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}{a.kind === "cash" && typeof a.balance === "number" ? ` · المتاح ${familyMoney(Math.max(a.balance, 0))} ر.س` : ""}</option>)}</select>
        {short && <small className={s.invalid} role="alert">رصيد الخزينة لا يكفي لسداد التسوية · المتاح {familyMoney(Math.max(chosen?.balance ?? 0, 0))} ر.س</small>}</label>
      {!accounts.length && <p className={s.error} role="status">لا يوجد صندوق أو بنك متاح لك للسداد</p>}
      <p className={s.muted}>يُقيد المبلغ مدينًا على ذمم الأسرة ودائنًا على الحساب المختار</p>
      {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </div>
  </AldeemDialog>;
}

type Tab = "summary" | "products" | "receipts" | "returns" | "settlements" | "statement" | "sales";
/** One family: summary, products, receipts, returns, settlements, statement and sales, loaded when it opens */
export function FamilyWindow({ id, options, initialTab = "summary", onClose, onChanged }: { id: string; options: FamilyOptions | null; initialTab?: Tab; onClose: () => void; onChanged: () => void }) {
  const accounts = usePageCan("producer-accounts"), receiving = usePageCan("producer-receiving"), returns = usePageCan("producer-returns"), settlements = usePageCan("producer-settlements"), sales = usePageCan("producer-sales");
  // Each tab only for the pages the viewer holds; the family read returns the same parts
  const shows: Record<Tab, boolean> = {
    summary: true, products: accounts.can("view") || receiving.can("view") || returns.can("view"), receipts: accounts.can("view") || receiving.can("view"),
    returns: accounts.can("view") || returns.can("view"), settlements: accounts.can("view") || settlements.can("view"),
    statement: accounts.can("view") || settlements.can("view"), sales: accounts.can("view") || sales.can("view"),
  };
  const money = shows.statement;
  const [data, setData] = useState<FamilyDetail | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>(shows[initialTab] ? initialTab : "summary");
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "product" | "receive" | "return" | "settle" | { pay: FamilyDetail["settlements"][number] } | { product: FamilyDetail["items"][number] } | null>(null);
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null);
  const { run, busy, message } = useFamilyWrite();
  const [ask, confirmation] = useAldeemConfirm();
  async function remove() {
    if (!data || !await ask(`حذف الأسرة ${data.name}؟ تُحذف الأسرة لعدم وجود مستندات لها ولا يمكن التراجع`, "حذف الأسرة")) return;
    if (await run("delete_family", { id: data.id, revision: data.revision })) { onChanged(); onClose(); }
  }
  async function confirmRun(text: string, label: string, action: "unlink" | "cancel_settlement", payload: unknown, done: string) {
    if (!await ask(text, label)) return;
    if (await run(action, payload, done)) changed();
  }
  useEffect(() => {
    let live = true;
    readAldeemFamilyAction(id, period?.from, period?.to).then(result => { if (!live) return; if (result.ok) { setData(result.data); setError(""); } else setError(result.message); }, () => { if (live) setError("تعذر الاتصال"); });
    return () => { live = false; };
  }, [id, reload, period]);
  const changed = () => { setDialog(null); setReload(value => value + 1); onChanged(); };
  const available = data ? Math.max(0, (data.owed ?? 0) - (data.approvedUnpaid ?? 0)) : 0;
  const tabs: [Tab, string][] = ([["summary", "الملخص"], ["products", "المنتجات"], ["receipts", "الاستلامات"], ["returns", "المرتجعات"], ["settlements", "التسويات"], ["statement", "كشف الحساب"], ["sales", "المبيعات"]] as [Tab, string][]).filter(([value]) => shows[value]);
  // The tab on screen as a report of this family, from the file already read for this viewer
  function report(): AldeemReport | null {
    if (!data) return null;
    const who = data.name, label = tabs.find(([value]) => value === tab)?.[1] ?? "";
    const base = { title: `${label} الأسرة ${who}`, fileName: `${label}-${who}` };
    if (tab === "products") return { ...base, columns: ["المنتج", "التفاصيل", { label: "التكلفة", kind: "money" }, { label: "المستلم", kind: "quantity", total: true }, { label: "المرتجع", kind: "quantity", total: true }, { label: "المباع", kind: "quantity", total: true }, "المخزون"],
      rows: data.items.map(item => [item.name, [item.flavor, item.unit, item.barcode].filter(Boolean).join(" · ") || null, Number(item.cost), Number(item.received), Number(item.returned), Number(item.sold), item.stock.map(row => `${row.warehouse} ${familyQty(row.quantity)}`).join(" · ") || null]) };
    if (tab === "receipts") return { ...base, columns: ["الاستلام", { label: "التاريخ", kind: "datetime" }, "المستودع", "الفرع", "التسوية", "المنتج", { label: "الكمية", kind: "quantity" }, "الوحدة", { label: "التكلفة", kind: "money" }, { label: "القيمة", kind: "money", total: true }, "بواسطة"],
      rows: data.receipts.flatMap(receipt => (receipt.lines ?? []).map(line => [`#${receipt.number}`, receipt.at, receipt.warehouse, receipt.branch || null, FAMILY_MODES[receipt.mode], line.name, Number(line.quantity), line.unit, Number(line.cost), Number(line.value), receipt.by])) };
    if (tab === "returns") return { ...base, columns: ["المرتجع", { label: "التاريخ", kind: "datetime" }, "المستودع", "السبب", "المنتج", { label: "الكمية", kind: "quantity" }, "الوحدة", { label: "القيمة", kind: "money", total: true }, "بواسطة"],
      rows: data.returns.flatMap(row => (row.lines ?? []).map(line => [`#${row.number}`, row.at, row.warehouse, row.reason, line.name, Number(line.quantity), line.unit, Number(line.value), row.by])) };
    if (tab === "settlements") return { ...base, columns: ["الرقم", "الاستلام", { label: "المبلغ", kind: "money", total: true }, "الحالة", "اعتمدها", { label: "تاريخ الاعتماد", kind: "datetime" }, "سددها", { label: "تاريخ السداد", kind: "datetime" }, "الحساب"],
      rows: data.settlements.map(row => [`#${row.number}`, row.receipt ?? null, Number(row.amount), SETTLEMENT_STATUS[row.status].label, row.approvedBy, row.approvedAt, row.paidBy ?? null, row.paidAt ?? null, row.account ?? null]) };
    if (tab === "statement") return { ...base, title: `كشف حساب الأسرة ${who}`, columns: [{ label: "التاريخ", kind: "datetime" }, "البيان", { label: "مدين", kind: "money", total: true }, { label: "دائن", kind: "money", total: true }, { label: "الرصيد للأسرة", kind: "money" }],
      rows: data.statement.map(row => [row.at, row.note || `مستند ${row.number}`, Number(row.debit) || 0, Number(row.credit) || 0, Number(row.balance)]), notes: [`المستحق للأسرة ${familyMoney(data.owed ?? 0)} ر.س`] };
    if (tab === "sales") return { ...base, period: periodLabel(period?.from ?? data.from, period?.to ?? data.to), columns: ["الفرع", "المنتج", { label: "الكمية المباعة", kind: "quantity", total: true }, { label: "قيمة البيع قبل الضريبة", kind: "money", total: true }],
      rows: data.sales.map(row => [row.branch, row.item, Number(row.quantity), Number(row.value)]) };
    return null;
  }
  const reportRows = !data ? 0 : tab === "products" ? data.items.length : tab === "receipts" ? data.receipts.length : tab === "returns" ? data.returns.length : tab === "settlements" ? data.settlements.length : tab === "statement" ? data.statement.length : tab === "sales" ? data.sales.length : 0;

  return <AldeemDialog open title={data?.name ?? "ملف الأسرة"} subtitle={data ? `أسرة رقم ${data.number}${data.active ? "" : " · موقوفة"}` : undefined} icon={<UsersRound size={20} />} size="xl" onClose={onClose}
    footer={data && <div className={s.footer}>
      {accounts.can("delete") && options?.can.delete && !data.receipts.length && !data.returns.length && !data.settlements.length && !data.statement.length && <button type="button" data-tone="danger" disabled={busy} onClick={() => void remove()}><Trash2 size={16} aria-hidden="true" />حذف الأسرة</button>}
      {accounts.can("update") && options?.can.update && <button type="button" onClick={() => setDialog("edit")}><PencilLine size={16} aria-hidden="true" />تعديل البيانات</button>}
      {accounts.can("update") && options?.can.update && <button type="button" onClick={() => setDialog("product")}><Plus size={16} aria-hidden="true" />منتج جديد</button>}
      {returns.can("return") && options?.can.return && options.warehouses.some(w => w.issue) && <button type="button" data-tone="danger" onClick={() => setDialog("return")}><PackageMinus size={16} aria-hidden="true" />إرجاع</button>}
      {settlements.can("approve") && options?.can.approve && available > 0 && <button type="button" onClick={() => setDialog("settle")}><HandCoins size={16} aria-hidden="true" />اعتماد تسوية</button>}
      {receiving.can("create") && options?.can.receive && options.warehouses.some(w => w.receipt) && <button type="button" data-tone="primary" onClick={() => setDialog("receive")}><PackagePlus size={16} aria-hidden="true" />استلام</button>}
    </div>}>
    {!data ? error ? <div className={s.errorRow} role="alert"><span>{error}</span><button type="button" className={s.ghost} onClick={() => { setError(""); setReload(value => value + 1); }}>إعادة المحاولة</button></div> : <div className={s.loading} role="status" aria-label="جار فتح ملف الأسرة" aria-busy="true" />
      : <div className={s.sheet}>
        <div className={s.cards}>
          {money && <div className={s.figure}><small>المستحق للأسرة</small><strong className={s.owed}>{familyMoney(data.owed ?? 0)}</strong></div>}
          {money && <div className={s.figure}><small>تسويات معتمدة لم تُسدد</small><strong>{familyMoney(data.approvedUnpaid ?? 0)}</strong></div>}
          {shows.receipts && <div className={s.figure}><small>الاستلامات</small><strong>{data.receipts.length.toLocaleString("ar-SA")}</strong></div>}
          {shows.products && <div className={s.figure}><small>المنتجات</small><strong>{data.items.length.toLocaleString("ar-SA")}</strong></div>}
        </div>
        <div className={s.tabs} role="tablist" aria-label="أقسام ملف الأسرة">{tabs.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>)}</div>
        {tab !== "summary" && reportRows > 0 && <AldeemReportExport end build={report} />}
        {message && <p className={message.error ? s.error : s.notice} role={message.error ? "alert" : "status"}>{message.text}</p>}
        {error && <p className={s.error} role="alert">{error}</p>}

        {tab === "summary" && <div className={s.grid2}>
          {[["صاحبة الأسرة", data.profile.ownerName], ["الجوال", data.phone], ["المدينة", data.profile.city], ["طريقة التسوية", FAMILY_MODES[data.profile.defaultMode ?? "after_sale"]],
            ["وثيقة العمل الحر", data.profile.licenseNumber], ["انتهاء الوثيقة", data.profile.licenseExpiry], ["البنك", data.profile.bankName], ["الآيبان", data.profile.iban], ["ملاحظات", data.profile.note]]
            .filter(([, value]) => value).map(([label, value]) => <div key={label} className={s.figure}><small>{label}</small><strong className={s.factValue} dir={label === "الآيبان" || label === "الجوال" ? "ltr" : undefined}>{value}</strong></div>)}
        </div>}

        {tab === "products" && (data.items.length ? <div className={s.linesWrap}><table className={s.lines}>
          <thead><tr><th>المنتج</th><th>التكلفة</th><th>المستلم</th><th>المرتجع</th><th>المباع</th><th>المخزون</th>{accounts.can("update") && options?.can.update && <th><span className={s.srOnly}>تعديل وفصل</span></th>}</tr></thead>
          <tbody>{data.items.map(item => <tr key={item.id}>
            <td><strong>{item.name}</strong><div className={s.muted}>{[item.flavor, item.unit, item.barcode].filter(Boolean).join(" · ")}</div></td>
            <td className={s.money}>{familyMoney(item.cost)}</td><td>{familyQty(item.received)}</td><td>{familyQty(item.returned)}</td><td>{familyQty(item.sold)}</td>
            <td className={s.muted}>{item.stock.length ? item.stock.map(row => `${row.warehouse} ${familyQty(row.quantity)}`).join(" · ") : "—"}</td>
            {accounts.can("update") && options?.can.update && <td><span className={s.rowActions}><button type="button" className={s.ghost} disabled={busy} onClick={() => setDialog({ product: item })}>تعديل</button>
              {item.received === 0 && <button type="button" className={s.ghost} data-tone="danger" disabled={busy} onClick={() => void confirmRun(`فصل ${item.name} عن الأسرة؟ يبقى الصنف في المخزون ولا يظهر ضمن منتجاتها`, "فصل المنتج", "unlink", { family: data.id, item: item.id }, "تم فصل المنتج عن الأسرة")}>فصل</button>}</span></td>}
          </tr>)}</tbody></table></div> : <p className={s.muted}>لا توجد منتجات مسجلة لهذه الأسرة بعد</p>)}

        {tab === "receipts" && (data.receipts.length ? data.receipts.map(receipt => <div key={receipt.id} className={s.doc}>
          <div className={s.docHead}><strong>استلام رقم {receipt.number} · {familyDate(receipt.at)}</strong><span className={s.money}>{familyMoney(receipt.total)} ر.س</span></div>
          <span className={s.muted}>{receipt.warehouse}{receipt.branch ? ` · ${receipt.branch}` : ""} · {FAMILY_MODES[receipt.mode]} · بواسطة {receipt.by}</span>
          <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>المنتج</th><th>الكمية</th><th>التكلفة</th><th>القيمة</th><th>القيود</th></tr></thead>
            <tbody>{(receipt.lines ?? []).map(line => <tr key={line.item}><td>{line.name}</td><td>{familyQty(line.quantity)} {line.unit}</td><td className={s.money}>{familyMoney(line.cost)}</td><td className={s.money}>{familyMoney(line.value)}</td>
              <td>{line.doc && <TrailButton kind="inventory_document" id={line.doc} label="القيود" />}</td></tr>)}</tbody></table></div>
        </div>) : <p className={s.muted}>لا توجد استلامات</p>)}

        {tab === "returns" && (data.returns.length ? data.returns.map(row => <div key={row.id} className={s.doc}>
          <div className={s.docHead}><strong>مرتجع رقم {row.number} · {familyDate(row.at)}</strong><span className={s.money}>{familyMoney(row.total)} ر.س</span></div>
          <span className={s.muted}>{row.warehouse} · السبب {row.reason} · بواسطة {row.by}</span>
          <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>المنتج</th><th>الكمية</th><th>القيمة</th><th>القيود</th></tr></thead>
            <tbody>{(row.lines ?? []).map(line => <tr key={line.item}><td>{line.name}</td><td>{familyQty(line.quantity)} {line.unit}</td><td className={s.money}>{familyMoney(line.value)}</td>
              <td>{line.doc && <TrailButton kind="inventory_document" id={line.doc} label="القيود" />}</td></tr>)}</tbody></table></div>
        </div>) : <p className={s.muted}>لا توجد مرتجعات</p>)}

        {tab === "settlements" && (data.settlements.length ? <div className={s.linesWrap}><table className={s.lines}>
          <thead><tr><th>الرقم</th><th>المبلغ</th><th>الحالة</th><th>الاعتماد</th><th>السداد</th><th><span className={s.srOnly}>إجراء</span></th></tr></thead>
          <tbody>{data.settlements.map(row => <tr key={row.id}>
            <td>#{row.number}{row.receipt ? <div className={s.muted}>استلام {row.receipt}</div> : null}</td><td className={s.money}>{familyMoney(row.amount)}</td>
            <td><span className={s.state} data-tone={SETTLEMENT_STATUS[row.status].tone}>{SETTLEMENT_STATUS[row.status].label}</span></td>
            <td className={s.muted}>{row.approvedBy} · {familyDate(row.approvedAt)}</td>
            <td className={s.muted}>{row.paidAt ? `${row.paidBy} · ${familyDate(row.paidAt)}${row.account ? ` · ${row.account}` : ""}` : "—"}</td>
            <td>{row.status === "paid" && row.financeId ? <TrailButton kind="finance_document" id={row.financeId} label="القيود" />
              : row.status === "approved" && <span className={s.rowActions}>
                {settlements.can("pay") && options?.can.pay && <button type="button" className={s.ghost} onClick={() => setDialog({ pay: row })}>سداد</button>}
                {settlements.can("approve") && options?.can.approve && <button type="button" className={s.ghost} data-tone="danger" disabled={busy} onClick={() => void confirmRun(`إلغاء التسوية رقم ${row.number} بمبلغ ${familyMoney(row.amount)} ر.س؟ يعود المبلغ مستحقًا للأسرة`, "إلغاء التسوية", "cancel_settlement", { id: row.id, revision: row.revision }, "تم إلغاء التسوية")}>إلغاء</button>}
              </span>}</td>
          </tr>)}</tbody></table></div> : <p className={s.muted}>لا توجد تسويات</p>)}

        {tab === "statement" && (data.statement.length ? <div className={s.linesWrap}><table className={s.lines}>
          <thead><tr><th>التاريخ</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد للأسرة</th><th>القيود</th></tr></thead>
          <tbody>{data.statement.map((row, index) => <tr key={index}><td className={s.muted}>{familyDate(row.at)}</td><td>{row.note || `مستند ${row.number}`}</td>
            <td className={s.money}>{row.debit ? familyMoney(row.debit) : "—"}</td><td className={s.money}>{row.credit ? familyMoney(row.credit) : "—"}</td>
            <td className={`${s.money} ${s.owed}`}>{familyMoney(row.balance)}</td>
            <td><span className={s.rowActions}>{(row.documents?.length ? row.documents : [row.document]).map((document, at, all) => <TrailButton key={document} kind="finance_document" id={document} label={all.length > 1 ? `القيود ${(at + 1).toLocaleString("ar-SA")}` : "القيود"} />)}</span></td></tr>)}</tbody></table></div>
          : <p className={s.muted}>لا توجد حركات مالية بعد</p>)}

        {tab === "sales" && <>
          <div className={s.toolbar}>
            <label className={s.field}>من<input type="date" defaultValue={data.from} max={period?.to ?? data.to} onChange={event => { if (event.target.value) setPeriod({ from: event.target.value, to: period?.to ?? data.to }); }} /></label>
            <label className={s.field}>إلى<input type="date" defaultValue={data.to} min={period?.from ?? data.from} onChange={event => { if (event.target.value) setPeriod({ from: period?.from ?? data.from, to: event.target.value }); }} /></label>
          </div>
          {data.sales.length ? <div className={s.linesWrap}><table className={s.lines}><thead><tr><th>الفرع</th><th>المنتج</th><th>الكمية المباعة</th><th>قيمة البيع قبل الضريبة</th></tr></thead>
            <tbody>{data.sales.map((row, index) => <tr key={index}><td>{row.branch}</td><td>{row.item}</td><td>{familyQty(row.quantity)}</td><td className={s.money}>{familyMoney(row.value)}</td></tr>)}</tbody></table></div>
            : <p className={s.muted}>لا توجد مبيعات لمنتجات الأسرة في هذه الفترة</p>}
        </>}
      </div>}

    {dialog === "edit" && data && <FamilyEditor initial={{ id: data.id, revision: data.revision, name: data.name, active: data.active, profile: data.profile }} onClose={() => setDialog(null)} onDone={changed} />}
    {dialog === "product" && data && <ProductEditor family={data.id} onClose={() => setDialog(null)} onDone={changed} />}
    {dialog === "receive" && data && options && <ReceiveDialog options={options} presetFamily={data.id} onClose={() => setDialog(null)} onDone={changed} />}
    {dialog === "return" && data && options && <ReturnDialog options={options} presetFamily={data.id} onClose={() => setDialog(null)} onDone={changed} />}
    {dialog === "settle" && data && <SettleDialog family={{ id: data.id, name: data.name }} owed={available} onClose={() => setDialog(null)} onDone={changed} />}
    {dialog && typeof dialog === "object" && "product" in dialog && data && <ProductEditor family={data.id} initial={{ id: dialog.product.id, received: dialog.product.received > 0, name: dialog.product.name, unit: dialog.product.unit,
      barcode: dialog.product.barcode ?? "", flavor: dialog.product.flavor ?? "", cost: dialog.product.cost === null ? "" : String(dialog.product.cost), price: dialog.product.price === null ? "" : String(dialog.product.price) }}
      onClose={() => setDialog(null)} onDone={changed} />}
    {dialog && typeof dialog === "object" && "pay" in dialog && data && options && <PayDialog settlement={{ ...dialog.pay, family: data.name }} accounts={options.accounts} onClose={() => setDialog(null)} onDone={changed} />}
    {confirmation}
  </AldeemDialog>;
}
