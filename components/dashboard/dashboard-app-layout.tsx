"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { exitMaintenanceModeAction } from "@/app/actions/maintenance";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { DashboardFeatureBlockedState } from "@/components/dashboard/feature-blocked-state";
import { SubscriptionExpiredState } from "@/components/dashboard/subscription-expired-state";
import { ResponsiveAppShell } from "@/components/ui/responsive-app-shell";
import {
  clearDashboardShellSnapshot,
  getCachedDashboardShellSnapshot,
  primeDashboardShellSnapshot,
  type DashboardShellSnapshot,
} from "@/lib/performance/dashboard-shell-client";
import { dashboardPlatformFeatures, type PlatformPlan } from "@/lib/platform/admin-data";
import type { BrandFeatureOverride } from "@/lib/platform/feature-access";
import { cafeHasFeature } from "@/lib/platform/permissions";
import { getServiceSubscriptionAccess } from "@/lib/platform/service-subscriptions";
import { snapshotServerClock } from "@/lib/platform/server-clock";
import { isAldeemCafe } from "@/lib/platform/aldeem";
import { NavigationPending } from "@/components/dashboard/navigation-pending";
import { AldeemEnhancer } from "@/components/aldeem/aldeem-enhancer";
import { InterfaceLanguageToggle, useInterfaceLanguage } from "@/components/i18n/interface-language";
import { InstallAppButton } from "@/components/coupons/install-app-button";
import { couponsEnabledForSlug } from "@/lib/coupons/config";

type GuardState = {
  serverNow?: () => number;
  snapshot?: DashboardShellSnapshot;
  loading: boolean;
  error?: boolean;
  expiresAt?: string | null;
  cafeSlug: string;
  activePlanId: string;
  plans: PlatformPlan[];
  featureOverrides: BrandFeatureOverride[];
};

type MaintenanceBannerSession = {
  cafeName: string;
  maintenanceAccountNumber: string;
  expiresAt: number;
};

const DASHBOARD_SIDEBAR_COLLAPSED_KEY = "barndaksa-dashboard-sidebar-collapsed";

function subscribeSidebarPreference(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}
function readSidebarPreference() {
  try { return localStorage.getItem(DASHBOARD_SIDEBAR_COLLAPSED_KEY) === "true"; }
  catch { return false; }
}

function guardForSnapshot(snapshot: DashboardShellSnapshot, serverNow = snapshotServerClock(snapshot)): GuardState {
  if (snapshot.unauthenticated) return { loading: false, cafeSlug: "", activePlanId: "", plans: [], featureOverrides: [] };
  const access = getServiceSubscriptionAccess(snapshot.serviceSubscriptions, serverNow());
  const plans = snapshot.plans.map(plan => plan.id === access.planId
    ? { ...plan, features: access.features as PlatformPlan["features"] } : plan);
  return {
    serverNow,
    snapshot: { ...snapshot, planId: access.planId, plans, subscription: access.subscription ?? snapshot.subscription },
    loading: false,
    expiresAt: access.nextChangeAt,
    cafeSlug: snapshot.settings.cafeSlug,
    activePlanId: access.planId,
    plans,
    featureOverrides: snapshot.featureOverrides ?? [],
  };
}

export function DashboardAppLayout({
  children,
  maintenanceSession,
  initialSnapshot = null,
}: {
  children: ReactNode;
  maintenanceSession?: MaintenanceBannerSession | null;
  initialSnapshot?: DashboardShellSnapshot | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [guard, setGuard] = useState<GuardState>(() => initialSnapshot ? guardForSnapshot(initialSnapshot) : { loading: true, cafeSlug: "", activePlanId: "", plans: [], featureOverrides: [] });
  const interfaceLanguage = useInterfaceLanguage();
  const [sidebarOverride, setSidebarCollapsed] = useState<boolean | null>(null);
  const storedSidebarCollapsed = useSyncExternalStore(subscribeSidebarPreference, readSidebarPreference, () => false);
  const sidebarCollapsed = sidebarOverride ?? storedSidebarCollapsed;
  const [isEndingMaintenance, startEndingMaintenance] = useTransition();
  const [maintenanceError, setMaintenanceError] = useState("");
  const [retry, setRetry] = useState(0);
  const [snapshotSource, setSnapshotSource] = useState(initialSnapshot);

  if (snapshotSource !== initialSnapshot) {
    setSnapshotSource(initialSnapshot);
    setGuard(initialSnapshot ? guardForSnapshot(initialSnapshot) : { loading: true, cafeSlug: "", activePlanId: "", plans: [], featureOverrides: [] });
  }

  useEffect(() => {
    primeDashboardShellSnapshot(initialSnapshot);
  }, [initialSnapshot]);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    function load() {
    const current = ++generation;
    void getCachedDashboardShellSnapshot()
      .then((snapshot) => {
        if (cancelled || current !== generation) return;
        if ((snapshot as { unauthenticated?: boolean }).unauthenticated) {
          setGuard({ loading: false, cafeSlug: "", activePlanId: "", plans: [], featureOverrides: [] });
          return;
        }
        setGuard(guardForSnapshot(snapshot));
      })
      .catch((error) => {
        if (!(error instanceof Error && error.message.toLowerCase().includes("unauthorized"))) {
          console.error("[DashboardAppLayout:feature-guard]", error);
        }
        if (!cancelled && current === generation) setGuard((state) => ({ ...state, loading: false, error: true }));
      });
    }
    load();
    const refresh = () => { clearDashboardShellSnapshot(); load(); };
    window.addEventListener("focus", refresh);
    window.addEventListener("barndaksa:subscription-updated", refresh);
    window.addEventListener("barndaksa:settings-updated", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("barndaksa:subscription-updated", refresh);
      window.removeEventListener("barndaksa:settings-updated", refresh);
    };
  }, [pathname, retry, initialSnapshot]);

  const { expiresAt, serverNow } = guard;
  useEffect(() => {
    if (!expiresAt || !serverNow) return;
    const remaining = Date.parse(expiresAt) - serverNow();
    if (!Number.isFinite(remaining)) return;
    const timer = window.setTimeout(() => {
      if (remaining > 2147483647) { setRetry(value => value + 1); return; }
      clearDashboardShellSnapshot();
      // Expire only the affected package immediately, then refresh server permissions.
      setGuard(state => state.snapshot ? guardForSnapshot(state.snapshot, state.serverNow) : state);
      setRetry(value => value + 1);
      router.refresh();
    }, Math.max(0, Math.min(remaining, 2147483647)));
    return () => window.clearTimeout(timer);
  }, [expiresAt, serverNow, retry, router]);

  // Prepaid packages and coupons ride on the offers page but belong to the loyalty plan (user's word of 2026-12-08)
  const view = useSearchParams()?.get("view");
  const couponView = pathname === "/dashboard/offers" && (view === "coupons" || view === "coupon-packages");
  const currentFeature = useMemo(() => {
    if (couponView) return dashboardPlatformFeatures.find(feature => feature.id === "loyalty");
    if (pathname === "/dashboard/branches") return dashboardPlatformFeatures.find(feature => feature.id === "branches");
    if (pathname === "/dashboard/read-operations") return dashboardPlatformFeatures.find(feature => feature.id === "loyalty");
    if (["gifts_flowers", "clothing_stores", "retail_stores", "pharmacies"].includes(guard.snapshot?.settings.businessCategory ?? "") && (pathname === "/dashboard/orders" || pathname.startsWith("/dashboard/orders/"))) return dashboardPlatformFeatures.find(feature => feature.id === "menu");
    const sorted = [...dashboardPlatformFeatures].sort((a, b) => b.href.length - a.href.length);
    return sorted.find((feature) => {
      if (feature.href === "/dashboard") return pathname === "/dashboard";
      return pathname === feature.href || pathname.startsWith(`${feature.href}/`);
    });
  }, [pathname, couponView, guard.snapshot?.settings.businessCategory]);

  const allowed =
    pathname === "/dashboard" ||
    !currentFeature ||
    guard.loading ||
    cafeHasFeature(currentFeature.id, {
      planId: guard.activePlanId,
      plans: guard.plans,
      overrides: guard.featureOverrides,
    });

  const accountSettings = pathname === "/dashboard/settings" && !guard.snapshot?.staff &&
    !cafeHasFeature("finance", { planId: guard.activePlanId, plans: guard.plans, overrides: guard.featureOverrides });

  // User requests 2026-11-15: the MIND and Aldeem accounts show the loading skeleton the moment a section is clicked
  // Aldeem mandate 2026-11-15: every control explains itself and loading text placeholders become a quiet progress line
  const aldeem = isAldeemCafe({ slug: guard.cafeSlug });
  const content = aldeem || guard.cafeSlug === "mind-hospital" ? <NavigationPending>{aldeem && <AldeemEnhancer />}{children}</NavigationPending> : children;

  function endMaintenanceMode() {
    if (isEndingMaintenance) return;
    setMaintenanceError("");
    startEndingMaintenance(async () => {
      try {
        await exitMaintenanceModeAction();
        clearDashboardShellSnapshot();
        window.location.assign("/admin/cafes");
      } catch {
        setMaintenanceError("تعذر إنهاء وضع الصيانة حاول مرة أخرى");
      }
    });
  }

  function handleSidebarCollapsedChange(nextCollapsed: boolean) {
    setSidebarCollapsed(nextCollapsed);
    try {
      localStorage.setItem(DASHBOARD_SIDEBAR_COLLAPSED_KEY, String(nextCollapsed));
    } catch {
      // Ignore storage failures; the in-memory state still keeps the UI usable.
    }
  }

  return (
    <ResponsiveAppShell
      variant="dashboard"
      mobileTitle={maintenanceSession ? "لوحة التحكم — وضع الصيانة" : "لوحة التحكم"}
      desktopSidebarWidth={sidebarCollapsed ? "64px" : "210px"}
      sidebar={(close) => (
        <DashboardSidebar
          snapshot={guard.snapshot}
          serverNow={guard.serverNow}
          servicesAvailable={!guard.loading && !guard.error && Boolean(guard.activePlanId)}
          collapsed={sidebarCollapsed}
          onCollapsedChange={handleSidebarCollapsedChange}
          onNavigate={close}
          onEndMaintenance={maintenanceSession ? endMaintenanceMode : undefined}
          isEndingMaintenance={isEndingMaintenance}
        />
      )}
    >
      {/* The language switch sits at the top of every dashboard page where it is easy to find (user's word of 2026-12-06) */}
      {/* A brand with coupon orders installs the dashboard as an app beside it, for lock-screen notices (2026-12-06) */}
      <div className="flex flex-wrap justify-end gap-2 px-3 pt-3 sm:px-5">{couponsEnabledForSlug(guard.cafeSlug) && <InstallAppButton app="owner" en={interfaceLanguage !== "ar"} />}<InterfaceLanguageToggle /></div>
      {maintenanceSession ? (
        <section aria-label="وضع الصيانة" className="m-3 rounded-2xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-[#3A2117] shadow-sm sm:m-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-black text-amber-800">أنت في وضع الصيانة</p>
              <h2 className="mt-1 text-xl font-black">
                أنت تدير لوحة {maintenanceSession.cafeName} كمدير منصة
              </h2>
              <p className="mt-1 text-xs font-bold text-[#806A5E]">
                رقم الصيانة: {maintenanceSession.maintenanceAccountNumber} — يستمر الدخول حتى تنهي وضع الصيانة أو تسجل الخروج
              </p>
            </div>
            <button
              type="button"
              onClick={endMaintenanceMode}
              disabled={isEndingMaintenance}
              className="rounded-2xl bg-[#3A2117] px-5 py-3 text-sm font-black text-white disabled:opacity-60"
            >
              {isEndingMaintenance ? "جاري إنهاء الصيانة" : "إنهاء الصيانة والعودة للعلامات التجارية"}
            </button>
          </div>
          {maintenanceError && <p role="alert" className="mt-3 text-sm font-bold text-red-800">{maintenanceError}</p>}
        </section>
      ) : null}
      {pathname === "/dashboard/subscription" || pathname.startsWith("/dashboard/subscription/") ? content
        : guard.loading ? <p role="status" className="p-10 text-center">جارٍ التحقق من الاشتراك</p>
        : guard.error ? <div role="alert" className="p-10 text-center"><p>تعذر التحقق من الاشتراك حاول مجددًا</p><button type="button" className="mt-4 rounded-xl bg-[#38251b] px-5 py-3 text-white" onClick={() => { clearDashboardShellSnapshot(); setGuard(state => ({ ...state, loading: true, error: false })); setRetry(value => value + 1); }}>إعادة المحاولة</button></div>
        : !guard.activePlanId && !accountSettings ? <SubscriptionExpiredState />
        : allowed ? content : <DashboardFeatureBlockedState title={currentFeature?.title ?? ""} />}
    </ResponsiveAppShell>
  );
}
