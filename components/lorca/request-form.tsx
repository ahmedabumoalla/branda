"use client";

import { useRef, useState, type FormEvent } from "react";
import { submitLorcaRequest } from "@/app/actions/lorca-requests";
import s from "./request-form.module.css";

type Kind = "booking" | "consultation";

type RequestFormProps = { initialKind?: Kind; service?: { id: string; name: string }; branchSlug?: string };

export function LorcaRequestForm({ initialKind = "booking", service, branchSlug }: RequestFormProps) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const busy = useRef(false);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const fields = new FormData(event.currentTarget);
    const values = {
      kind, name: String(fields.get("name") || "").trim(), phone: String(fields.get("phone") || "").trim(),
      notes: String(fields.get("notes") || "").trim(), date: kind === "booking" && fields.get("date") ? String(fields.get("date")) : null,
      ...(service ? { serviceId: service.id, branchSlug } : {}),
      website: String(fields.get("website") || "") as "",
    };
    busy.current = true;
    setPending(true);
    setResult(null);
    try {
      const key = JSON.stringify(values);
      if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
      setResult(await submitLorcaRequest({ ...values, id: retry.current.id }));
    } catch {
      setResult({ ok: false, message: "تعذر الاتصال تحقق من الشبكة ثم أعد الإرسال" });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (result?.ok) return <div className={s.success} role="status">{result.message}</div>;
  return <form className={s.form} onSubmit={send} dir="rtl">
    <fieldset className={s.fieldset} disabled={pending}>
      <legend>نوع الطلب</legend>
      {service && <p className={s.selectedService}>الخدمة المطلوبة <strong>{service.name}</strong></p>}
      <div className={s.choices}>{(["booking", "consultation"] as const).map(option =>
        <label key={option}><input type="radio" name="kind" checked={kind === option} onChange={() => setKind(option)} />
          {option === "booking" ? "طلب حجز" : "طلب استشارة"}</label>)}</div>
      <div className={s.grid}>
        <label>الاسم<input name="name" required minLength={2} maxLength={90} autoComplete="name" /></label>
        <label>رقم التواصل<input name="phone" type="tel" required maxLength={32} dir="ltr" autoComplete="tel" placeholder="+971" /></label>
        {kind === "booking" && <label>التاريخ المفضل <small>اختياري</small><input name="date" type="date" dir="ltr" /></label>}
        <label className={s.wide}>تفاصيل الطلب <small>اختياري</small><textarea name="notes" maxLength={service ? 800 : 1000} rows={3} /></label>
      </div>
      <div className={s.trap} aria-hidden="true"><label>الموقع<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
      <button className={s.send} type="submit">{pending ? "جارٍ الإرسال" : kind === "booking" ? "إرسال طلب الحجز" : "إرسال طلب الاستشارة"}</button>
    </fieldset>
    {result && <p role="alert" className={s.error}>{result.message}</p>}
  </form>;
}
