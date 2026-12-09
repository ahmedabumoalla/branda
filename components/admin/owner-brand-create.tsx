"use client";

import { useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Plus } from "lucide-react";
import { createAdminOwnerBrandAction } from "@/app/actions/admin-brand-onboarding";
import type { PlatformCafe, PlatformPlan } from "@/lib/platform/admin-data";
import { AVAILABLE_BUSINESS_CATEGORY_IDS, BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import type { AdminOwnerBrandInput } from "@/lib/platform/brand-onboarding";
import s from "./brand-onboarding.module.css";
import details from "./brand-details.module.css";

type Props = {
  cafe: PlatformCafe;
  plans: PlatformPlan[];
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onCreated: (cafe: PlatformCafe) => void;
  close: () => void;
};

export function OwnerBrandCreate({ cafe, plans, disabled, onBusyChange, onCreated, close }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const expectedOwnerId = useRef(cafe.ownerUserId);
  const ownerChanged = !expectedOwnerId.current || expectedOwnerId.current !== cafe.ownerUserId;
  const inFlight = useRef(false);
  const requestId = useRef<string | null>(null);
  const activePlans = plans.filter(plan => plan.active);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || inFlight.current || ownerChanged || !expectedOwnerId.current) return;
    const form = new FormData(event.currentTarget);
    const planIds = form.getAll("planIds").map(String);
    if (!planIds.length) { setError("اختر باقة واحدة على الأقل للعلامة الجديدة"); return; }
    requestId.current ??= crypto.randomUUID();
    inFlight.current = true;
    setPending(true);
    setError("");
    onBusyChange(true);
    try {
      const result = await createAdminOwnerBrandAction({
        requestId: requestId.current, sourceCafeId: cafe.id, expectedOwnerId: expectedOwnerId.current,
        brandName: String(form.get("brandName") ?? "").trim(),
        brandNameEn: String(form.get("brandNameEn") ?? "").trim(),
        slug: String(form.get("slug") ?? "").trim().toLowerCase(),
        category: String(form.get("category")) as AdminOwnerBrandInput["category"],
        planIds,
      });
      if (result.ok) onCreated(result.data.cafe);
      else setError(result.message);
    } catch {
      setError("تعذر تأكيد الإنشاء أعد المحاولة بنفس البيانات للتحقق من الطلب");
    } finally {
      inFlight.current = false;
      setPending(false);
      onBusyChange(false);
    }
  }

  return <form className={s.ownerEditor} onSubmit={submit} aria-busy={pending}>
    <fieldset className={s.fields} disabled={disabled || pending || ownerChanged}>
      <legend>علامة مستقلة لنفس المالك</legend>
      <p className={s.sectionHint}>يدخل مالك <bdi>{cafe.name}</bdi> إلى العلامة الجديدة بنفس بيانات دخوله، وتكون لها باقاتها وبياناتها الخاصة</p>
      <label><span className={s.fieldTitle}>اسم العلامة الجديدة</span><input name="brandName" required autoFocus minLength={2} maxLength={120} autoComplete="off" /></label>
      <label><span className={s.fieldTitle}>الاسم بالإنجليزية <small>اختياري</small></span><input name="brandNameEn" dir="ltr" maxLength={120} /></label>
      <label><span className={s.fieldTitle}>نوع النشاط</span><select name="category" defaultValue="" required>
        <option value="" disabled>اختر نشاط العلامة الجديدة</option>
        {AVAILABLE_BUSINESS_CATEGORY_IDS.map(id => <option key={id} value={id}>{BUSINESS_CATEGORIES.find(category => category.id === id)!.label}</option>)}
      </select></label>
      <label><span className={s.fieldTitle}>الرابط المختصر <small>اختياري</small></span><input name="slug" dir="ltr" minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" aria-describedby="additional-brand-slug-hint" /><small className={s.fieldHint} id="additional-brand-slug-hint">اتركه فارغًا لإنشاء رابط تلقائي أو اكتب مثل <bdi>my-brand</bdi></small></label>
    </fieldset>
    <fieldset className={s.plans} disabled={disabled || pending || ownerChanged}>
      <legend>باقات العلامة الجديدة</legend>
      {activePlans.length === 0 && <p className={s.sectionHint}>أضف باقة فعّالة من صفحة الباقات حتى تتمكن من إنشاء العلامة</p>}
      {activePlans.map(plan => <label className={details.planChoice} key={plan.id}>
        <input type="checkbox" name="planIds" value={plan.id} />
        <span><strong>{plan.name}</strong></span>
      </label>)}
    </fieldset>
    {ownerChanged && <p className={s.error} role="alert">تغيّر المالك أثناء تعبئة الطلب ألغِ النموذج ثم افتحه من ملف المالك الصحيح</p>}
    {error && <p className={s.error} role="alert">{error}</p>}
    <div className={s.actions}>
      <button type="submit" className={s.primary} disabled={disabled || pending || ownerChanged || activePlans.length === 0}>
        {pending ? <LoaderCircle className={s.spinner} size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
        {pending ? "جارٍ إنشاء العلامة" : "إنشاء العلامة وربطها بالمالك"}
      </button>
      <button type="button" className={s.secondary} disabled={pending} onClick={close}>إلغاء</button>
    </div>
  </form>;
}
