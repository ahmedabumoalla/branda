"use client";
import { useRef, useState } from "react";
import { PencilLine, Plus } from "lucide-react";
import { OwnerBrandCreate } from "./owner-brand-create";
import type { PlatformCafe, PlatformPlan } from "@/lib/platform/admin-data";
import { BrandOwnerEditor } from "./brand-owner-editor";
import { BrandProfileEditor } from "./brand-profile-editor";
import s from "./brand-onboarding.module.css";

type Props = {
  cafe: PlatformCafe;
  plans: PlatformPlan[];
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onUpdated: (cafe: PlatformCafe) => void;
  onBrandAdded: (cafe: PlatformCafe) => void;
};

export function BrandAccountEditors({ cafe, plans, disabled, onBusyChange, onUpdated, onBrandAdded }: Props) {
  const canAddBrand = Boolean(cafe.ownerUserId && cafe.status === "نشط" && !cafe.signupPending);
  const [open, setOpen] = useState<"brand" | "owner" | "additional" | null>(null);
  const [message, setMessage] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  function closeAdditional() {
    setOpen(null);
    requestAnimationFrame(() => addButton.current?.focus());
  }
  return <div className={s.editors}>
    {open === null && <div className={s.actions}>
      <button type="button" className={s.secondary} disabled={disabled} onClick={() => { setOpen("brand"); setMessage(""); }}><PencilLine size={17} aria-hidden="true" />تعديل بيانات العلامة</button>
      <button type="button" className={s.secondary} disabled={disabled} onClick={() => { setOpen("owner"); setMessage(""); }}><PencilLine size={17} aria-hidden="true" />تعديل بيانات المالك والدخول</button>
      <button ref={addButton} type="button" className={s.secondary} disabled={disabled || !canAddBrand} aria-describedby={canAddBrand ? undefined : "owner-brand-eligibility"} onClick={() => { setOpen("additional"); setMessage(""); }}><Plus size={17} aria-hidden="true" />إضافة علامة لنفس المالك</button>
    </div>}
    {!canAddBrand && <p id="owner-brand-eligibility" className={s.sectionHint}>يمكنك إضافة علامة بعد تفعيل حساب العلامة الحالية وربطه بمالك</p>}
    {open === "brand" && <BrandProfileEditor cafe={cafe} disabled={disabled} onBusyChange={onBusyChange} close={() => setOpen(null)}
      onSaved={next => { onUpdated(next); setMessage("تم حفظ بيانات العلامة"); }} />}
    {open === "owner" && <BrandOwnerEditor cafe={cafe} disabled={disabled} onBusyChange={onBusyChange} close={() => setOpen(null)}
      onSaved={(next, contactOnly) => { onUpdated(next); setMessage(contactOnly ? "تم الحفظ هذا الحساب يدخل ببريده الإلكتروني فالجوال والبريد هنا للتواصل فقط وكلمة المرور الجديدة تسري على دخوله" : "تم حفظ بيانات المالك والدخول"); }} />}
    {open === "additional" && <OwnerBrandCreate cafe={cafe} plans={plans} disabled={disabled || !canAddBrand} onBusyChange={onBusyChange} close={closeAdditional}
      onCreated={next => {
        onBrandAdded(next);
        closeAdditional();
        setMessage(`أُنشئت علامة «${next.name}» وأصبحت متاحة للمالك ضمن علاماته`);
      }} />}
    <p className={s.saved} role="status">{message}</p>
  </div>;
}
