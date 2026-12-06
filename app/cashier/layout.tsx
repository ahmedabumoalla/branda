import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { CashierLanguageProvider } from "@/components/cashier/cashier-language";
import { getCashierLocaleChoice } from "@/lib/cashier/server-language";

// Installable web app for the cashier: home screen icon and lock-screen notices of coupon orders (user's word of 2026-12-06)
export const metadata: Metadata = { manifest: "/apps/cashier.webmanifest", appleWebApp: { capable: true, title: "الكاشير", statusBarStyle: "default" } };
const cashierFont = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], display: "swap" });
export default async function CashierLayout({ children }: { children: React.ReactNode }) {
  return <div data-pager-font className={cashierFont.className}><CashierLanguageProvider initialLocale={await getCashierLocaleChoice()}>{children}</CashierLanguageProvider></div>;
}
