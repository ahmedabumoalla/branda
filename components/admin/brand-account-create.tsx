"use client";
import { useRef, useState } from "react";
import { Eye, EyeOff, LoaderCircle, UserPlus } from "lucide-react";
import { AccountCountryPicker } from "./account-country-picker";
import { BrandDialog } from "./brand-details-dialog";
import { createAdminBrandAccountAction } from "@/app/actions/admin-brand-onboarding";
import type { PlatformCafe, PlatformPlan } from "@/lib/platform/admin-data";
import { AVAILABLE_BUSINESS_CATEGORY_IDS, BUSINESS_CATEGORIES } from "@/lib/platform/business-categories";
import type { AdminBrandAccountInput } from "@/lib/platform/brand-onboarding";
import { getBrandCountry, inferEnteredPhoneCountry, type BrandPhoneCountry } from "@/lib/auth/brand-phone";
import s from "./brand-onboarding.module.css";
import d from "./brand-details.module.css";

export function BrandAccountCreate({ plans = [], close, onCreated }: { plans?: PlatformPlan[]; close: () => void; onCreated: (cafe: PlatformCafe, plansApplied: boolean) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [slug, setSlug] = useState("");
  const [phoneCountry, setPhoneCountry] = useState<BrandPhoneCountry>("SA");
  const countryChosen = useRef(false);
  const [planIds, setPlanIds] = useState<string[]>([]);
  const activePlans = plans.filter(plan => plan.active);
  const slugEdited = useRef(false);
  const requestId = useRef<string | null>(null);
  const inFlight = useRef(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!planIds.length) { setError("اختر باقة واحدة على الأقل للحساب الجديد"); return; }
    const data = new FormData(event.currentTarget);
    requestId.current ??= crypto.randomUUID();
    inFlight.current = true; setPending(true); setError("");
    try {
      const result = await createAdminBrandAccountAction({ requestId: requestId.current,
        brandName: String(data.get("brandName") ?? ""), brandNameEn: String(data.get("brandNameEn") ?? ""),
        slug, category: String(data.get("category")) as AdminBrandAccountInput["category"], phoneCountry,
        ownerName: String(data.get("ownerName") ?? ""), phone: String(data.get("phone") ?? ""),
        email: String(data.get("email") ?? ""), password: String(data.get("password") ?? ""), planIds,
      });
      if (result.ok) onCreated(result.data.cafe, result.data.plansApplied); else setError(result.message);
    } catch { setError("انقطع الاتصال حدّث قائمة العلامات للتحقق قبل إعادة المحاولة"); }
    finally { inFlight.current = false; setPending(false); }
  }
  return <BrandDialog title="إنشاء حساب علامة تجارية" close={close} busy={pending} detail>
    <form onSubmit={submit} className={s.form} aria-busy={pending}>
      <header className={s.intro}><UserPlus aria-hidden="true" /><div><h2>حساب جديد للعلامة</h2><p>تُرسل بيانات الدخول تلقائيًا إلى واتساب المالك بعد تجهيز الحساب</p></div></header>
      <div className={s.note}>صلاحيات الباقات المختارة متاحة فور الإنشاء وتبدأ مدة التجربة بعد إرسال تفاصيل الدخول عبر واتساب</div>
      <fieldset disabled={pending} className={s.fields}>
        <legend>بيانات العلامة</legend>
        <AccountCountryPicker value={phoneCountry} onChange={code => { countryChosen.current = true; setPhoneCountry(code); }} />
        <label><span className={s.fieldTitle}>اسم العلامة</span><input name="brandName" required minLength={2} maxLength={120} autoFocus autoComplete="organization" /></label>
        <label><span className={s.fieldTitle}>الاسم بالإنجليزية <small>اختياري</small></span><input name="brandNameEn" dir="ltr" maxLength={120} onChange={event => { if (!slugEdited.current) setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)); }} /></label>
        <label><span className={s.fieldTitle}>الرابط المختصر <small>اختياري</small></span><input name="slug" dir="ltr" minLength={3} maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} onChange={event => { slugEdited.current = true; setSlug(event.target.value.toLowerCase()); }} aria-describedby="new-brand-slug-hint" /><small id="new-brand-slug-hint" className={s.fieldHint}>نجهّز رابطًا تلقائيًا إذا تركته فارغًا أو اكتب مثل <bdi>my-brand</bdi></small></label>
        <label><span className={s.fieldTitle}>نوع النشاط</span><select name="category" defaultValue="cafes_coffee">{AVAILABLE_BUSINESS_CATEGORY_IDS.map(id => <option key={id} value={id}>{BUSINESS_CATEGORIES.find(category => category.id === id)!.label}</option>)}</select></label>
      </fieldset>
      <fieldset disabled={pending} className={s.plans}>
        <legend>الباقات</legend>
        <p className={s.sectionHint}>اختر الباقات التي يُنشأ عليها الحساب شهر مجاني لباقات المنيو والولاء والمنيو مع الولاء والتجريبية و٧ أيام للباقات الأخرى من وقت إرسال بيانات الدخول</p>
        {activePlans.length ? activePlans.map(plan => <label className={d.planChoice} key={plan.id}><input type="checkbox" name="planIds" value={plan.id} checked={planIds.includes(plan.id)} onChange={event => { const checked = event.target.checked; setPlanIds(current => checked ? [...current, plan.id] : current.filter(id => id !== plan.id)); setError(""); }} /><span><strong>{plan.name}</strong></span></label>) : <p className={s.sectionHint}>لا توجد باقات فعّالة أضف باقة من صفحة الباقات أولًا</p>}
        <p className={s.planCount} role="status">{planIds.length ? `${planIds.length} باقة محددة` : "لم تحدد باقة بعد"}</p>
      </fieldset>
      <fieldset disabled={pending} className={s.fields}>
        <legend>بيانات المالك والدخول</legend>
        <p className={s.sectionHint}>يمكنك استكمال اسم المالك وجواله لاحقًا ويبدأ الإرسال تلقائيًا عند اكتمالهما</p>
        <label><span className={s.fieldTitle}>اسم المالك <small>لاحقًا</small></span><input name="ownerName" minLength={2} maxLength={120} autoComplete="name" /></label>
        <label><span className={s.fieldTitle}>جوال الدخول والواتساب <small>لاحقًا</small></span><input name="phone" type="tel" dir="ltr" inputMode="tel" maxLength={24} placeholder={getBrandCountry(phoneCountry).placeholder} onChange={event => { const detected = inferEnteredPhoneCountry(event.target.value, phoneCountry); if (!countryChosen.current && detected) setPhoneCountry(detected); }} autoComplete="tel" aria-describedby="existing-owner-brand-help" /><small id="existing-owner-brand-help" className={s.fieldHint}>إذا كان الرقم مسجلًا للمالك، افتح ملف علامته من دليل العلامات ثم اختر «بيانات العلامة» و«إضافة علامة لنفس المالك»</small></label>
        <label><span className={s.fieldTitle}>البريد الإلكتروني <small>اختياري</small></span><input name="email" type="email" dir="ltr" maxLength={254} autoComplete="email" /></label>
        <div className={s.field}><label htmlFor="new-brand-password" className={s.fieldTitle}>كلمة المرور <small>اختياري</small></label><div className={s.password}><input id="new-brand-password" name="password" type={showPassword ? "text" : "password"} dir="ltr" minLength={8} maxLength={72} pattern="\S+" autoComplete="new-password" aria-describedby="new-brand-password-hint" /><button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}>{showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}</button></div><small id="new-brand-password-hint" className={s.fieldHint}>اتركها فارغة لتوليد كلمة مرور أو اكتب ٨ أحرف على الأقل بدون مسافات</small></div>
      </fieldset>
      {error && <p role="alert" className={s.error}>{error}</p>}
      <footer className={s.actions}><button type="submit" className={s.primary} disabled={pending}>{pending && <LoaderCircle className={s.spinner} size={18} aria-hidden="true" />}{pending ? "جارٍ إنشاء الحساب" : "إنشاء الحساب وتجهيز العلامة"}</button><button type="button" className={s.secondary} disabled={pending} onClick={close}>إلغاء</button></footer>
    </form>
  </BrandDialog>;
}
