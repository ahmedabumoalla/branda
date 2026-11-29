"use client";

import Link from "next/link";
import { Eye, EyeOff, ArrowLeft, Check, ShieldCheck, Store, UserRound, Sparkles, LoaderCircle, TicketPercent } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { registerCafeOwnerAction, requestOwnerRegistrationOtpAction, verifyOwnerRegistrationOtpAction } from "@/app/actions/auth";
import { BarndaksaLogo } from "@/components/ui/barndaksa-logo";
import styles from "./register.module.css";
import { InterfaceLanguageArea, InterfaceLanguageToggle } from "@/components/i18n/interface-language";
import { normalizeInputDigits } from "@/lib/auth/input-digits";
import { BUSINESS_CATEGORIES, SELF_SIGNUP_CATEGORIES } from "@/lib/platform/business-categories";

import { normalizeBrandPhone, BRAND_COUNTRIES, getBrandCountry, inferEnteredPhoneCountry, isBrandPhoneCountry, type BrandPhoneCountry } from "@/lib/auth/brand-phone";

const steps = ["بيانات العلامة", "تحقق واتساب", "كلمة المرور"];
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className={styles.field}><span>{label}</span>{children}</label>;
}

export default function RegisterPage() {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState({ brandNameAr: "", brandNameEn: "", ownerName: "", email: "", phone: "", couponCode: "" });
  const [accountCountry, setAccountCountry] = useState<BrandPhoneCountry>("SA");
  const [category, setCategory] = useState("");
  const [customCategoryName, setCustomCategoryName] = useState("");
  const countryChosen = useRef(false);
  const normalizedPhone = normalizeBrandPhone(draft.phone, accountCountry);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const update = (field: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [field]: value }));
  async function sendCode() {
    if (!normalizedPhone) { setMessage("تحقق من رقم الجوال واختر دولة الحساب المطابقة له"); return; }
    const selectedCategory = SELF_SIGNUP_CATEGORIES.find(id => id === category);
    if (!selectedCategory) { setMessage("اختر تصنيف النشاط"); return; }
    const result = await requestOwnerRegistrationOtpAction({ ...draft, phone: `+${normalizedPhone}`, accountCountry, planChoice: "loyalty",
      category: selectedCategory, customCategoryName: selectedCategory === "other" ? customCategoryName.trim() : undefined });
    setMessage(result.message);
    if (result.retryAfterSeconds) setResendAt(Date.now() + result.retryAfterSeconds * 1000);
    if (result.ok) { setCode(""); setStep(1); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true); setMessage("");
    try {
      if (step === 0) await sendCode();
      else if (step === 1) {
        const result = await verifyOwnerRegistrationOtpAction(code);
        setMessage(result.message);
        if (result.ok) setStep(2);
      } else {
        const result = await registerCafeOwnerAction({ password, confirmPassword });
        setMessage(result.message);
        if (result.ok) { setPassword(""); setConfirmPassword(""); setCode(""); setCompleted(true); }
      }
    } catch { setMessage("تعذر الاتصال حاول مجددًا دون إغلاق الصفحة"); }
    finally { setPending(false); }
  }
  async function resend() {
    if (pending) return;
    if (Date.now() < resendAt) { setMessage(`يمكنك إعادة الإرسال بعد ${Math.ceil((resendAt - Date.now()) / 1000)} ثانية`); return; }
    setPending(true);
    try { await sendCode(); } catch { setMessage("تعذر إرسال الرمز حاول مجددًا"); }
    finally { setPending(false); }
  }
  return (
    <InterfaceLanguageArea>
    <main dir="rtl" className={styles.page}>
      <aside className={styles.story}>
        <BarndaksaLogo variant="dark" width={168} height={72} />
        <div className={styles.storyBody}>
          <span className={styles.kicker}>لأن التفاصيل تصنع علامتك</span>
          <h1>ولاء يحمل اسمك<br /><em>وتجربة تشبهك</em></h1>
          <p>قرّب عملاءك من علامتك ببطاقات الولاء واختر إضافة المنيو لعرض منتجاتك وأسعارها</p>
          <div className={styles.menuPreview} aria-label="معاينة توضيحية لمنيو علامتك">
            <div className={styles.previewTop}><Store size={22} aria-hidden="true" /><span>مساحة علامتك</span><span className={styles.previewTag}>منيو مستقل</span></div>
            <div className={styles.previewTitle}>كل التفاصيل بطابعك</div>
            <div className={styles.previewLines} aria-hidden="true"><i /><i /><i /></div>
            <div className={styles.previewBottom}><span>اسمك ومنتجاتك وهويتك</span><ArrowLeft size={18} aria-hidden="true" /></div>
          </div>
          <ul className={styles.benefits}><li><Check size={17} aria-hidden="true" /> أضف منتجاتك وصورها وأسعارها</li><li><Check size={17} aria-hidden="true" /> شارك رابط المنيو المستقل</li><li><Check size={17} aria-hidden="true" /> حدّث التفاصيل من لوحة واحدة</li></ul>
        </div>
        <div className={styles.storyFoot}><span className={styles.signature}>من أول منتج إلى تجربة كاملة</span><span>صُنعت لعلامتك</span></div>
      </aside>
      <section className={styles.content}><div className={styles.formWrap}>
        <div className={styles.topline}><Link href="/" aria-label="برندة الرئيسية"><BarndaksaLogo variant="brown" width={100} height={42} /></Link><span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}><InterfaceLanguageToggle responsive /><span>لديك حساب؟ <Link href="/login">تسجيل الدخول <ArrowLeft size={15} aria-hidden="true" /></Link></span></span></div>
        <div className={styles.formCard}>
        {completed ? <header className={styles.heading} role="status">
          <Check size={28} aria-hidden="true" /><h2>تم استلام طلبكم</h2><p>{message}</p>
        </header> : <>
        <ol className={styles.steps} aria-label="خطوات التسجيل">{steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined} className={step >= index ? styles.current : ""}><span>{step > index ? <Check size={16} aria-hidden="true" /> : index + 1}</span><b>{label}</b></li>)}</ol>
        <header className={styles.heading}><span className={styles.kicker}>خطوتك الأولى مع برندة</span><h2>{step === 0 ? "أهلًا بعلامتك" : step === 1 ? "رسالة واحدة ونكمل" : "باقي خطوة وتبدأ"}</h2><p>{step === 0 ? "عرّفنا بعلامتك لتبدأ مع باقة الولاء" : step === 1 ? `أرسلنا رمز التحقق إلى واتساب +${normalizedPhone} أدخله لإكمال التسجيل` : "اختر كلمة مرور لحسابك لتستخدمها بعد التفعيل"}</p></header>
        <div className={styles.trial}><span className={styles.trialIcon}><Sparkles size={21} aria-hidden="true" /></span><div><b>باقة ولاء برندة</b><span>شهر مجاني يبدأ بعد إنشاء الحساب بدون بطاقة دفع</span></div><span className={styles.free}>٣٠ يومًا</span></div>
        {message ? <p className={styles.message} role="status" aria-live="polite">{message}</p> : null}
        <form onSubmit={submit} aria-busy={pending}><fieldset disabled={pending} className={styles.fields}>
          {step === 0 ? <>
            <div className={styles.fieldGroup}><h3><Store size={18} aria-hidden="true" /> هوية العلامة</h3>
            <div className={styles.columns}>
              <Field label="اسم العلامة بالعربية"><input placeholder="كما سيظهر لعملائك" value={draft.brandNameAr} onChange={event => update("brandNameAr", event.target.value)} required minLength={2} maxLength={120} autoComplete="organization" /></Field>
              <Field label="اسم العلامة بالإنجليزية"><input placeholder="Your brand name" value={draft.brandNameEn} onChange={event => update("brandNameEn", event.target.value)} required minLength={2} maxLength={120} dir="ltr" /></Field>
            </div>
            <Field label="تصنيف النشاط"><select value={category} required onChange={event => setCategory(event.target.value)}>
              <option value="" disabled>اختر تصنيف النشاط</option>
              {SELF_SIGNUP_CATEGORIES.map(id => <option key={id} value={id}>{id === "other" ? "غير ذلك" : BUSINESS_CATEGORIES.find(item => item.id === id)?.label}</option>)}
            </select></Field>
            {category === "other" && <Field label="اسم التصنيف"><input value={customCategoryName} onChange={event => setCustomCategoryName(event.target.value)} required maxLength={80} /></Field>}
            <Field label="دولة الحساب"><select value={accountCountry} onChange={event => { if (isBrandPhoneCountry(event.target.value)) { countryChosen.current = true; setAccountCountry(event.target.value); } }}>{BRAND_COUNTRIES.map(country => <option key={country.code} value={country.code}>{country.name} (+{country.callingCode})</option>)}</select></Field>
            <p className={styles.note}>تُستخدم دولة الحساب لتحديد مفتاح جوال الموظفين والعملاء</p>
            </div>
            <div className={styles.fieldGroup}><h3><UserRound size={18} aria-hidden="true" /> بيانات المسؤول</h3>
            <Field label="اسم المسؤول"><input placeholder="الاسم الكامل" value={draft.ownerName} onChange={event => update("ownerName", event.target.value)} required minLength={2} maxLength={120} autoComplete="name" /></Field>
            <div className={styles.columns}>
              <Field label="البريد الإلكتروني (اختياري)"><input type="email" placeholder="name@example.com" value={draft.email} onChange={event => update("email", event.target.value)} maxLength={254} autoComplete="email" dir="ltr" /></Field>
              <Field label="رقم الجوال المرتبط بواتساب"><input type="tel" placeholder={getBrandCountry(accountCountry).placeholder} value={draft.phone} onChange={event => { update("phone", event.target.value); const detected = inferEnteredPhoneCountry(event.target.value, accountCountry); if (!countryChosen.current && detected) setAccountCountry(detected); }} required maxLength={64} autoComplete="tel" dir="ltr" /></Field>
            </div>
            <p className={styles.hint}><ShieldCheck size={15} aria-hidden="true" /> سنرسل رمز التحقق إلى رقم واتساب هذا</p></div>
            <details className={styles.coupon}><summary><TicketPercent size={18} aria-hidden="true" /> لديك كوبون خصم؟ <span>اختياري</span></summary><Field label="كوبون الخصم"><input placeholder="أدخل رمز الكوبون" value={draft.couponCode} onChange={event => update("couponCode", event.target.value)} maxLength={30} dir="ltr" autoCapitalize="characters" /></Field></details>
          </> : step === 1 ? <>
            <Field label="رمز التحقق"><input className={styles.otp} value={code} onChange={event => setCode(normalizeInputDigits(event.target.value).replace(/[^0-9]/g, "").slice(0, 6))} required pattern="[0-9]{6}" maxLength={32} inputMode="numeric" autoComplete="one-time-code" dir="ltr" /></Field>
            <p className={styles.note}>الرمز صالح لخمس دقائق لا تشاركه مع أي شخص</p>
          </> : <>
            <div className={styles.verified}><ShieldCheck size={20} aria-hidden="true" /> تم التحقق من رقم واتساب</div>
            <PasswordField label="كلمة المرور" value={password} setValue={setPassword} visible={visible} toggle={() => setVisible(value => !value)} />
            <PasswordField label="تأكيد كلمة المرور" value={confirmPassword} setValue={setConfirmPassword} visible={confirmVisible} toggle={() => setConfirmVisible(value => !value)} />
            <p className={styles.note}>٨ أحرف على الأقل يمكنك لصق كلمة المرور أو استخدام مدير كلمات المرور</p>
          </>}
          <button className={styles.submit} type="submit">{pending ? "جارٍ إكمال الطلب…" : step === 0 ? "متابعة والتحقق عبر واتساب" : step === 1 ? "تأكيد الرمز والمتابعة" : "إنشاء الحساب"}{pending ? <LoaderCircle className={styles.spinner} size={20} aria-hidden="true" /> : <ArrowLeft size={20} aria-hidden="true" />}</button>
          {step === 1 ? <div className={styles.secondary}><button type="button" onClick={resend}>إعادة إرسال الرمز</button><button type="button" onClick={() => { setStep(0); setMessage(""); }}>تعديل البيانات</button></div> : null}
          {step === 2 ? <div className={styles.secondary}><button type="button" onClick={() => { setStep(0); setCode(""); setPassword(""); setConfirmPassword(""); setMessage(""); }}>بدء تحقق جديد أو تعديل البيانات</button></div> : null}
        </fieldset></form>
        <p className={styles.footer}>تتفعّل باقة الولاء تلقائيًا بعد إنشاء الحساب<br />بطاقات الولاء والأختام والمكافآت لعملائك</p>
        </>}
        </div>
        <p className={styles.bottomNote}>علامتك تستحق تجربة تليق بها</p>
      </div></section>
    </main>
    </InterfaceLanguageArea>
  );
}
function PasswordField({ label, value, setValue, visible, toggle }: { label: string; value: string; setValue: (value: string) => void; visible: boolean; toggle: () => void }) {
  return <Field label={label}><span className={styles.password}><input type={visible ? "text" : "password"} value={value} onChange={event => setValue(event.target.value)} minLength={8} maxLength={72} required autoComplete="new-password" dir="ltr" /><button type="button" onClick={toggle} aria-label={visible ? `إخفاء ${label}` : `إظهار ${label}`} aria-pressed={visible}>{visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}</button></span></Field>;
}
