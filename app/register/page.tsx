import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { BarndaksaLogo } from "@/components/ui/barndaksa-logo";
import { InterfaceLanguageArea, InterfaceLanguageToggle } from "@/components/i18n/interface-language";
import { brandaRegistrationPhone, brandaRegistrationWhatsApp } from "@/lib/auth/owner-onboarding";
import styles from "./register.module.css";

export default function RegisterPage() {
  return (
    <InterfaceLanguageArea>
      <main dir="rtl" className={styles.page}>
        <div className={styles.wrap}>
          <header className={styles.header}>
            <Link href="/" aria-label="برندة الرئيسية">
              <BarndaksaLogo variant="brown" width={128} height={52} />
            </Link>
            <InterfaceLanguageToggle responsive />
          </header>
          <section className={styles.panel} aria-labelledby="registration-title">
            <h1 id="registration-title">طلب تفعيل حساب علامتك</h1>
            <p>أرسل اسم العلامة وشعارها وموقعها على الخريطة إلى فريق برندة عبر واتساب ليتولى الفريق إنشاء حسابك وتفعيله يدويًا</p>
            <div className={styles.contact}>
              <span>رقم برندة الأساسي</span>
              <bdi dir="ltr">{brandaRegistrationPhone}</bdi>
            </div>
            <a href={brandaRegistrationWhatsApp} className={styles.whatsapp}>
              <MessageCircle size={20} aria-hidden="true" /> إرسال التفاصيل عبر واتساب
            </a>
          </section>
          <p className={styles.login}>لديك حساب؟ <Link href="/login">تسجيل الدخول</Link></p>
        </div>
      </main>
    </InterfaceLanguageArea>
  );
}
