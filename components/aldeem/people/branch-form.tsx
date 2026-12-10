"use client";

import { useState, type FormEvent } from "react";
import { Building2, Clock3, FileText, LocateFixed, MapPinned, Phone, Save, Store } from "lucide-react";
import { AldeemDialog } from "./dialog";
import type { BranchInput } from "@/lib/erp/branches";
import s from "./people.module.css";
import f from "./form.module.css";

const toDigits = (value: string) => value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)));
type Errors = Partial<Record<keyof BranchInput, string>>;

function validate(value: BranchInput): Errors {
  const errors: Errors = {};
  if (!value.name.trim()) errors.name = "اكتب اسم الفرع";
  const phone = toDigits(value.phone).replace(/[\s()-]/g, "");
  if (phone && !/^\+?\d{7,15}$/.test(phone)) errors.phone = "رقم الهاتف أرقام فقط من ٧ إلى ١٥ رقمًا";
  if (value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) errors.email = "البريد الإلكتروني غير صحيح";
  if ((value.lat === null) !== (value.lng === null)) errors.lat = "أكمل خط العرض والطول معًا أو اتركهما فارغين";
  if (value.lat !== null && (value.lat < -90 || value.lat > 90)) errors.lat = "خط العرض بين ٩٠- و ٩٠";
  if (value.lng !== null && (value.lng < -180 || value.lng > 180)) errors.lng = "خط الطول بين ١٨٠- و ١٨٠";
  if (value.taxNumber && !/^\d{15}$/.test(toDigits(value.taxNumber))) errors.taxNumber = "الرقم الضريبي ١٥ رقمًا";
  return errors;
}

function Label({ text, required = false }: { text: string; required?: boolean }) {
  return <span className={f.label}>{text}<em data-required={required}>{required ? "مطلوب" : "اختياري"}</em></span>;
}

/** Adding or editing a branch: four clear groups, checked before it is sent */
export function AldeemBranchForm({ initial, editing, busy, error, onSave, onClose, staff, manager = null }: {
  initial: BranchInput; editing: boolean; busy: boolean; error: string;
  onSave: (value: BranchInput, managerId: string | null) => void; onClose: () => void;
  /** Active employees offered as the branch manager; the field shows only when given */
  staff?: { id: string; name: string; code: string; branchId: string | null }[]; manager?: string | null;
}) {
  const [value, setValue] = useState<BranchInput>(initial);
  const [managerId, setManagerId] = useState<string>(manager ?? "");
  // The branch team first, then everyone else
  const choices = staff ? [...staff.filter(person => person.branchId === initial.id), ...staff.filter(person => person.branchId !== initial.id)] : [];
  const [errors, setErrors] = useState<Errors>({});
  const [locating, setLocating] = useState("");
  const [latText, setLatText] = useState(initial.lat === null ? "" : String(initial.lat));
  const [lngText, setLngText] = useState(initial.lng === null ? "" : String(initial.lng));
  const set = <K extends keyof BranchInput>(key: K, next: BranchInput[K]) => { setValue(current => ({ ...current, [key]: next })); setErrors(current => ({ ...current, [key]: undefined })); };
  const coordinate = (text: string) => { const parsed = Number.parseFloat(toDigits(text)); return text.trim() === "" || !Number.isFinite(parsed) ? null : parsed; };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clean = { ...value, lat: coordinate(latText), lng: coordinate(lngText), name: value.name.trim(), phone: toDigits(value.phone).trim(), taxNumber: toDigits(value.taxNumber).trim(), email: value.email.trim() };
    const found = validate(clean);
    setErrors(found);
    if (Object.values(found).some(Boolean)) {
      const first = event.currentTarget.querySelector<HTMLElement>("[aria-invalid=\"true\"]");
      first?.focus();
      return;
    }
    onSave(clean, managerId || null);
  }
  function locate() {
    if (!navigator.geolocation) { setLocating("المتصفح لا يدعم تحديد الموقع"); return; }
    setLocating("جار تحديد موقعك الحالي");
    navigator.geolocation.getCurrentPosition(position => {
      setLatText(position.coords.latitude.toFixed(6)); setLngText(position.coords.longitude.toFixed(6));
      setErrors(current => ({ ...current, lat: undefined, lng: undefined }));
      setLocating("تم تحديد الموقع من جهازك تأكد أنك داخل الفرع");
    }, () => setLocating("تعذر تحديد الموقع اسمح للمتصفح بالوصول للموقع أو أدخله يدويًا"), { enableHighAccuracy: true, timeout: 12000 });
  }
  const field = (key: keyof BranchInput) => ({ "aria-invalid": errors[key] ? true : undefined, "aria-describedby": errors[key] ? `branch-${key}-error` : undefined });
  const message = (key: keyof BranchInput) => errors[key] ? <small id={`branch-${key}-error`} className={f.invalid}>{errors[key]}</small> : null;
  const mapLat = coordinate(latText), mapLng = coordinate(lngText);
  const mapUrl = mapLat !== null && mapLng !== null ? `https://www.google.com/maps?q=${mapLat},${mapLng}` : null;

  return <AldeemDialog open size="lg" title={editing ? "تعديل بيانات الفرع" : "إضافة فرع جديد"} subtitle="كل الحقول اختيارية عدا اسم الفرع ويمكنك إكمالها لاحقًا"
    icon={<Store size={22} />} onClose={() => { if (!busy) onClose(); }}
    footer={<>
      <button type="submit" form="aldeem-branch-form" className={s.primary} disabled={busy}><Save size={17} aria-hidden="true" />{busy ? "جار الحفظ" : editing ? "حفظ التعديلات" : "إضافة الفرع"}</button>
      <button type="button" className={s.secondary} disabled={busy} onClick={onClose}>إلغاء</button>
      <label className={f.switch} data-on={value.active}><input type="checkbox" checked={value.active} onChange={event => set("active", event.target.checked)} /><span aria-hidden="true" />{value.active ? "فرع نشط" : "فرع معطل"}</label>
    </>}>
    <form id="aldeem-branch-form" className={f.form} onSubmit={submit} noValidate>
      {error && <p className={s.error} role="alert">{error}</p>}

      <section className={f.group} aria-labelledby="branch-identity">
        <h3 id="branch-identity"><Building2 size={17} aria-hidden="true" />هوية الفرع</h3>
        <div className={f.grid}>
          <label className={`${f.field} ${f.wide}`}><Label text="اسم الفرع" required />
            <input value={value.name} maxLength={160} onChange={event => set("name", event.target.value)} placeholder="مثال: فرع خميس مشيط" autoFocus {...field("name")} />{message("name")}</label>
          <label className={f.field}><Label text="كود الفرع" /><input value={value.code} maxLength={60} dir="ltr" onChange={event => set("code", event.target.value)} placeholder="KM-01" /></label>
          <label className={f.field}><Label text="المدينة" /><input value={value.city} maxLength={100} onChange={event => set("city", event.target.value)} placeholder="خميس مشيط" /></label>
          {staff && staff.length > 0 && <label className={`${f.field} ${f.wide}`}><Label text="مدير الفرع" />
            <select value={managerId} onChange={event => setManagerId(event.target.value)}>
              <option value="">بدون مدير</option>
              {choices.map(person => <option key={person.id} value={person.id}>{person.name}{person.code ? ` · ${person.code}` : ""}{person.branchId === initial.id ? " · من موظفي الفرع" : ""}</option>)}
            </select></label>}
        </div>
      </section>

      <section className={f.group} aria-labelledby="branch-contact">
        <h3 id="branch-contact"><Phone size={17} aria-hidden="true" />العنوان والتواصل</h3>
        <div className={f.grid}>
          <label className={`${f.field} ${f.wide}`}><Label text="العنوان" /><textarea value={value.address} maxLength={1000} rows={2} onChange={event => set("address", event.target.value)} placeholder="الحي، الشارع، رقم المبنى" /></label>
          <label className={f.field}><Label text="رقم الهاتف" /><input type="tel" inputMode="tel" dir="ltr" value={value.phone} maxLength={40} onChange={event => set("phone", event.target.value)} placeholder="05xxxxxxxx" {...field("phone")} />{message("phone")}</label>
          <label className={f.field}><Label text="البريد الإلكتروني" /><input type="email" dir="ltr" value={value.email} maxLength={254} onChange={event => set("email", event.target.value)} placeholder="branch@example.com" {...field("email")} />{message("email")}</label>
        </div>
      </section>

      <section className={f.group} aria-labelledby="branch-operation">
        <h3 id="branch-operation"><Clock3 size={17} aria-hidden="true" />التشغيل والموقع</h3>
        <div className={f.grid}>
          <label className={`${f.field} ${f.wide}`}><Label text="ساعات العمل" /><input value={value.hours} maxLength={1000} onChange={event => set("hours", event.target.value)} placeholder="يوميًا من ٩ صباحًا إلى ١٢ منتصف الليل" /></label>
          <label className={f.field}><Label text="خط العرض" /><input inputMode="decimal" dir="ltr" value={latText} onChange={event => { setLatText(event.target.value); setErrors(current => ({ ...current, lat: undefined })); }} placeholder="18.3000" {...field("lat")} />{message("lat")}</label>
          <label className={f.field}><Label text="خط الطول" /><input inputMode="decimal" dir="ltr" value={lngText} onChange={event => { setLngText(event.target.value); setErrors(current => ({ ...current, lng: undefined })); }} placeholder="42.7333" {...field("lng")} />{message("lng")}</label>
          <div className={`${f.wide} ${f.inline}`}>
            <button type="button" className={s.action} onClick={locate}><LocateFixed size={15} aria-hidden="true" />استخدم موقعي الحالي</button>
            {mapUrl && <a className={s.action} href={mapUrl} target="_blank" rel="noopener noreferrer"><MapPinned size={15} aria-hidden="true" />معاينة على الخريطة</a>}
            {locating && <small className={f.hint} role="status">{locating}</small>}
          </div>
        </div>
      </section>

      <section className={f.group} aria-labelledby="branch-legal">
        <h3 id="branch-legal"><FileText size={17} aria-hidden="true" />البيانات النظامية</h3>
        <div className={f.grid}>
          <label className={f.field}><Label text="الرقم الضريبي" /><input inputMode="numeric" dir="ltr" value={value.taxNumber} maxLength={40} onChange={event => set("taxNumber", event.target.value)} placeholder="15 رقمًا" {...field("taxNumber")} />{message("taxNumber")}</label>
          <label className={f.field}><Label text="السجل التجاري" /><input dir="ltr" value={value.registration} maxLength={80} onChange={event => set("registration", event.target.value)} /></label>
          <label className={`${f.field} ${f.wide}`}><Label text="ملاحظات" /><textarea value={value.note} maxLength={5000} rows={3} onChange={event => set("note", event.target.value)} placeholder="أي معلومة تهم فريق الفرع" /></label>
        </div>
      </section>
    </form>
  </AldeemDialog>;
}
