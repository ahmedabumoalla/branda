import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { GuidesPage } from "@/components/marketing/guides-page";
import { InterfaceLanguageStart } from "@/components/i18n/interface-language";
import { getInterfaceLanguageChoice } from "@/lib/i18n/server-language";

const font = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], variable: "--font-branda-home", display: "swap" });

export const metadata: Metadata = {
  title: "شروحات برندة | ابدأ حسابك في ثلاثة مقاطع",
  description: "ثلاثة مقاطع قصيرة: تجهيز حسابك وبطاقة الولاء، عمل الكاشير، وكيف يحمل العميل بطاقته",
  alternates: { canonical: "/guides" },
};

export default async function Guides() {
  return <div className={font.variable}><InterfaceLanguageStart initialChoice={await getInterfaceLanguageChoice()}>
    <GuidesPage />
  </InterfaceLanguageStart></div>;
}
