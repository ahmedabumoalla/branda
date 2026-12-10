import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { AldeemDateFieldFix } from "@/components/aldeem/date-field-fix";

// The same type as the Aldeem team pages, so this page and its sign-in read as the same house
const font = IBM_Plex_Sans_Arabic({ subsets: ["arabic", "latin"], weight: ["400", "500", "600", "700"], display: "swap" });

export default function AldeemCustomerLayout({ children }: { children: React.ReactNode }) {
  return <div className={font.className} dir="rtl"><AldeemDateFieldFix always />{children}</div>;
}
