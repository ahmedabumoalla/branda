import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { LegalPage } from "@/components/marketing/legal-page";
import { InterfaceLanguageStart } from "@/components/i18n/interface-language";
import { getInterfaceLanguageChoice } from "@/lib/i18n/server-language";
import { privacyDocument, refundDocument, termsDocument } from "@/lib/marketing/legal-content";

const font = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-branda-home", display: "swap" });

export const metadata: Metadata = {
  title: "سياسة الاسترجاع والإلغاء | برندة",
  description: "متى يُسترجع مبلغ الاشتراك في منصة برندة وكيف تطلب استرجاعه وكيف توقف تجديد اشتراكك",
  alternates: { canonical: "/refund" },
};

export default async function RefundPage() {
  return <div className={font.variable}><InterfaceLanguageStart initialChoice={await getInterfaceLanguageChoice()}>
    <LegalPage document={refundDocument} others={[{ href: "/terms", title: termsDocument.title }, { href: "/privacy", title: privacyDocument.title }]} />
  </InterfaceLanguageStart></div>;
}
