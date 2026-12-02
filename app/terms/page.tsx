import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { LegalPage } from "@/components/marketing/legal-page";
import { InterfaceLanguageStart } from "@/components/i18n/interface-language";
import { getInterfaceLanguageChoice } from "@/lib/i18n/server-language";
import { privacyDocument, refundDocument, termsDocument } from "@/lib/marketing/legal-content";

const font = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-branda-home", display: "swap" });

export const metadata: Metadata = {
  title: "الشروط والأحكام | برندة",
  description: "شروط استخدام منصة برندة: الخدمة والحساب والباقات والتجربة المجانية والاستخدام المقبول",
  alternates: { canonical: "/terms" },
};

export default async function TermsPage() {
  return <div className={font.variable}><InterfaceLanguageStart initialChoice={await getInterfaceLanguageChoice()}>
    <LegalPage document={termsDocument} others={[{ href: "/privacy", title: privacyDocument.title }, { href: "/refund", title: refundDocument.title }]} />
  </InterfaceLanguageStart></div>;
}
