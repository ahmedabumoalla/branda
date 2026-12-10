"use client";

import dynamic from "next/dynamic";
import { AldeemSkeleton } from "@/components/aldeem/skeleton";

// The section chooser downloads only for a cashier who also holds workshop or showroom pages,
// so the point of sale page stays light for every other brand and for a cashier with the point of sale only
export const AldeemSectionEntryLazy = dynamic(() => import("./section-entry").then(module => module.AldeemSectionEntry), {
  loading: () => <AldeemSkeleton label="جار فتح الأقسام" height={320} />,
});

// The Aldeem cashier's point of sale downloads only when an Aldeem cashier opens it, never for another brand's point of sale
export const AldeemCashierEntryLazy = dynamic(() => import("@/components/aldeem/cashier-entry").then(module => module.AldeemCashierEntry), {
  loading: () => <AldeemSkeleton label="جار فتح نقطة البيع" height={320} />,
});
