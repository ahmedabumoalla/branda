export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { maintenancePaysSubscription } from "@/lib/platform/maintenance-payers";
import { SubscriptionPageClient } from "@/components/dashboard/pages/subscription-page";
import Link from "next/link";
import type { ComponentProps } from "react";
import { isSupabaseConfigured } from "@/lib/barndaksa/env";
import { getCafeServiceAccess } from "@/lib/data/feature-entitlements";
import { getOwnerCafeContext } from "@/lib/data/cafes";
import {
  getAvailablePlans,
  getOwnerPendingSubscription,
  getOwnerSubscriptionHistory,
  getCurrentOwnerSubscriptions,
  getBankTransferDetails,
  getOwnerSubscriptionRequests,
  getSubscriptionReferenceTime,
} from "@/lib/data/subscription";
import { getOwnerSubscriptionCard } from "@/lib/data/subscription-card";
import { getOwnerSubscriptionPaymentLog } from "@/lib/data/subscription-receipt";
import { getOwnerCancellationState } from "@/lib/data/subscription-cancellation";
import { getEffectiveBrandFeatureAccess } from "@/lib/platform/feature-access";

function ServiceUnavailable() {
  return (
    <div dir="rtl" className="mx-auto max-w-2xl rounded-3xl border border-[#E7D7C6] bg-[#FCF8F3] p-8 text-center">
      <p role="alert" className="font-bold text-[#311912]">تعذر تحميل بيانات العلامة حاول مجددًا لاحقًا</p>
      <Link href="/dashboard/menu" className="mt-6 inline-flex min-h-11 items-center rounded-2xl bg-[#4A281D] px-6 py-3 font-black text-white">العودة إلى المنيو</Link>
    </div>
  );
}

type Query = { card?: string | string[]; reason?: string | string[]; request?: string | string[]; records?: string | string[] };
const one = (value: string | string[] | undefined) => typeof value === "string" ? value : undefined;

export default async function SubscriptionPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!isSupabaseConfigured()) return <ServiceUnavailable />;

  const cafe = await getOwnerCafeContext().catch(() => null);
  if (!cafe) return <ServiceUnavailable />;

  let pageProps: ComponentProps<typeof SubscriptionPageClient>;
  try {
    const [plans, serviceAccess, history, pending, currentSubscriptions, bankDetails, requests, cardPayment, paymentLog, cancellation, query] = await Promise.all([
      getAvailablePlans(),
      getCafeServiceAccess(cafe.id),
      getOwnerSubscriptionHistory(),
      getOwnerPendingSubscription(),
      getCurrentOwnerSubscriptions(),
      getBankTransferDetails(),
      getOwnerSubscriptionRequests(),
      // Null unless card payment is switched on for this account: the page is then exactly the bank transfer page
      getOwnerSubscriptionCard().catch(() => null),
      getOwnerSubscriptionPaymentLog().catch(() => []),
      getOwnerCancellationState().catch(() => null),
      searchParams,
    ]);
    const initialFeatureAccess = getEffectiveBrandFeatureAccess(serviceAccess.features, []);

    pageProps = {
      initialPlans: plans,
      initialActivePlanId: serviceAccess.planId,
      initialHistory: history,
      initialPending: pending,
      initialFeatureAccess,
      currentSubscription: currentSubscriptions.find(item => item.planId === serviceAccess.planId) ?? currentSubscriptions[0] ?? null,
      currentSubscriptions,
      bankDetails,
      initialRequests: requests,
      customerName: cafe.name,
      referenceTime: getSubscriptionReferenceTime(),
      cardPayment,
      // An administrator allowed to pay for this brand in maintenance sees the page as its owner does
      maintenance: cafe.role === "platform_admin" && !maintenancePaysSubscription(cafe.id, cafe.role),
      cardReturn: one(query.card),
      cardReason: one(query.reason)?.replace(/[^a-z]/g, "").slice(0, 20),
      cardRequest: /^[0-9a-f-]{36}$/i.test(one(query.request) ?? "") ? one(query.request) : undefined,
      recordsTab: one(query.records) === "documents" ? "documents" : one(query.records) === "requests" ? "requests" : undefined,
      paymentLog,
      cancellation,
    };
  } catch (error) {
    console.error("[SubscriptionPage]", error);
    pageProps = {
      initialPlans: [],
      initialActivePlanId: "",
      initialHistory: [],
      initialPending: null,
      initialFeatureAccess: [],
      currentSubscription: null,
      bankDetails: null,
      initialRequests: [],
      customerName: cafe.name,
      referenceTime: getSubscriptionReferenceTime(),
      configError: "تعذر تحميل الاشتراك والباقات",
    };
  }

  return <SubscriptionPageClient {...pageProps} />;
}
