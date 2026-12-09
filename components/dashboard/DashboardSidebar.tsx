"use client";

import { DashboardNavigationLink as Link } from "./dashboard-navigation-link";
import { FinanceSidebarMenu } from "./finance-sidebar-menu";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { ShoppingBag, MapPin, CalendarDays, Scissors, BellRing, ChevronsLeft, ChevronsRight, LockKeyhole, LogOut, Gift, Layers, Megaphone, Package, Settings, Smartphone, Star, UserCog, WalletCards } from "lucide-react";
import { brandStaffSections } from "@/lib/staff/brand-staff-access";
import { SubscriptionCountdown } from "@/components/dashboard/subscription-countdown";
import type { SubscriptionSummary } from "@/lib/platform/subscription-clock";
import { CafeLogo } from "@/components/cafe/cafe-logo";
import { NotificationsPanel } from "@/components/dashboard/notifications-panel";
import { BarndaksaLogo } from "@/components/ui/barndaksa-logo";
import { useResolvedCafeLogoUrl } from "@/lib/cafe/use-resolved-cafe-logo";
import { logoutBarndaksaAuth } from "@/lib/platform/auth";
import { getSidebarFeaturesForBrand, type BrandFeatureOverride } from "@/lib/platform/feature-access";
import type { DashboardShellSnapshot } from "@/lib/performance/dashboard-shell-client";
import { retainOwnerNotificationBrand } from "@/lib/performance/notifications-client";
import type { CafeSettings } from "@/lib/mock/cafe-settings";
import type { AppNotification } from "@/lib/mock/notifications";
import type { PlatformPlan } from "@/lib/platform/admin-data";
import { supportsPrivateWhatsAppSlug } from "@/lib/whatsapp/brand-connection-types";
import { couponsEnabledForSlug } from "@/lib/coupons/config";
import { isFawaselStore } from "@/lib/commerce/fawasel-profile";
import { TRIPLE_C_LOGO, TRIPLE_C_SLUG, tripleCDisplayName } from "@/lib/loyalty/triple-c-card";
import { usesExistingBranchWorkflow } from "@/lib/loyalty/branch-access";
import { mindTopNavigationVisible } from "@/lib/platform/mind-navigation";
import { isLorcaPortfolio } from "@/lib/lorca/profile";
import shell from "./dashboard-sidebar.module.css";

type SidebarProps = {
  serverNow?: () => number;
  snapshot?: DashboardShellSnapshot;
  servicesAvailable?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onNavigate?: () => void;
  onEndMaintenance?: () => void;
  isEndingMaintenance?: boolean;
};
type NavigationState = {
  planId: string;
  plans: PlatformPlan[];
  featureOverrides: BrandFeatureOverride[];
  settings: CafeSettings;
  notifications: AppNotification[];
  subscription?: SubscriptionSummary | null;
};
const initialNavigation: NavigationState = {
  planId: "", plans: [], featureOverrides: [], notifications: [],
  settings: {
    cafeSlug: "", cafeName: "العلامة", businessCategory: "cafes_coffee",
    ownerName: "", ownerEmail: "", ownerPhone: "", description: "", domainStatus: "غير مربوط",
  },
};


export function DashboardSidebar({ snapshot, serverNow, servicesAvailable = false, collapsed = false, onCollapsedChange, onNavigate, onEndMaintenance, isEndingMaintenance = false }: SidebarProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const navigation: NavigationState = snapshot ?? initialNavigation;
  const { settings } = navigation;
  useEffect(() => { retainOwnerNotificationBrand(settings.cafeSlug); }, [settings.cafeSlug]);
  const uploadedLogoUrl = useResolvedCafeLogoUrl(settings);
  const cafeLogoUrl = uploadedLogoUrl || (settings.cafeSlug === TRIPLE_C_SLUG && !settings.logoAssetId && !settings.logoDataUrl ? TRIPLE_C_LOGO : undefined);
  const cafeName = tripleCDisplayName(settings.cafeSlug, settings.cafeName) || "العلامة";
  const isSalon = settings.businessCategory === "hair_salons";
  // The brand's own plan with Branda, card payment included. One name for every brand (user's word of 2026-12-08), apart
  // from the brand's own «الباقات والاشتراكات» for customer coupon packages
  const couponView = useSearchParams()?.get("view");
  const platformPlanLabel = "إدارة اشتراكك في برندة";
  const isFashion = isFawaselStore(settings.cafeSlug);
  const isGifts = settings.businessCategory === "gifts_flowers" || settings.businessCategory === "retail_stores" || settings.businessCategory === "pharmacies" || isFashion;
  const ToggleIcon = collapsed ? ChevronsLeft : ChevronsRight;
  const toggleLabel = collapsed ? "توسيع القائمة الجانبية" : "طي القائمة الجانبية";

  // The shared package catalog also defines desktop, collapsed and mobile navigation.
  // Wait for account context; never flash guessed package permissions.
  // Employees see only the sections their owner granted
  const staff = snapshot?.staff ?? null;
  const links = settings.cafeSlug && servicesAvailable && !staff ? getSidebarFeaturesForBrand({ planId: navigation.planId, plans: navigation.plans, overrides: navigation.featureOverrides, isTrial: navigation.subscription?.status === "trialing" }) : [];
  const financeActive = links.some(({ feature, access }) => feature.id === "finance" && access?.effectiveEnabled);
  const loyaltyActive = links.some(({ feature, access }) => feature.id === "loyalty" && access?.effectiveEnabled);
  const lorca = isLorcaPortfolio(settings.cafeSlug);
  const menuIntegrated = financeActive && !lorca;
  const integrated = !collapsed;

  async function handleLogout() {
    if (onEndMaintenance) {
      onNavigate?.();
      onEndMaintenance();
      return;
    }
    await logoutBarndaksaAuth();
    router.push("/login");
  }

  const exitLabel = onEndMaintenance ? (isEndingMaintenance ? "جاري إنهاء الصيانة" : "إنهاء وضع الصيانة") : "تسجيل الخروج";

  return <aside dir="rtl" className={`sidebar-scroll flex h-full w-full flex-col overflow-y-auto border-l border-[#E5B85C]/15 text-[#F8EFE7] shadow-[-18px_0_60px_rgba(0,0,0,0.56)] transition-colors ${integrated ? shell.integrated : ""}`}
    style={{ background: "radial-gradient(circle at 100% 0%, rgba(229, 184, 92, 0.12), transparent 26%), linear-gradient(180deg, #11100E 0%, #090908 54%, #0D0C0A 100%)" }}>
    <div className={`${shell.brandHeader} border-b border-white/10 ${collapsed ? "px-2 py-3" : "px-3 py-3"}`}>
      <div className={`flex items-center ${collapsed ? "flex-col gap-2" : "justify-between gap-3"}`}>
        <div className={collapsed ? "flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg bg-white/[0.08] ring-1 ring-white/10" : "min-w-0"}>
          <BarndaksaLogo variant="dark" width={collapsed ? 36 : 116} height={collapsed ? 20 : 46} priority className={collapsed ? "scale-90" : shell.brandLogo} />
        </div>
        <button type="button" onClick={() => onCollapsedChange?.(!collapsed)} aria-label={toggleLabel} title={toggleLabel}
          className="flex h-8 w-8 shrink-0 items-center justify-center border border-[#E5B85C]/25 bg-[#E5B85C]/10 text-[#FFD77E] shadow-[0_0_22px_rgba(229,184,92,0.10)] transition hover:border-[#FFD77E]/55 hover:bg-[#E5B85C]/20 hover:text-white">
          <ToggleIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {!collapsed && <p className={`${shell.brandCaption} mt-1 text-right text-[11px] font-normal text-[#A99A90]`}>لوحة تحكم برندة</p>}
    </div>

    {!collapsed && <div className={`${shell.identity} mx-3 mt-3 border border-white/[0.08] border-r-[#E5B85C]/35 bg-white/[0.025] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_42px_rgba(0,0,0,0.22)]`}>
      <div className={`${shell.identityMain} flex items-center gap-2.5`}>
        <div className={`${shell.cafeLogo} relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden bg-[#FCF8F3] shadow-md ring-1 ring-[#E5B85C]/25`}>
          <CafeLogo name={cafeName} logoUrl={cafeLogoUrl} size="sm" className="!shadow-none" />
        </div>
        <div className="min-w-0 flex-1 text-right">
          <p className={`${shell.identityCaption} truncate text-[10px] font-normal text-[#A99A90]`}>بطاقة العلامة التجارية</p>
          <h2 className={`${shell.cafeName} mt-0.5 truncate text-[14px] font-semibold text-white`} title={cafeName}>{cafeName}</h2>
          {settings.ownerName && <p className={`${shell.ownerName} mt-0.5 truncate text-[10px] font-normal text-[#8F8176]`}>{settings.ownerName}</p>}
        </div>
      </div>
      {navigation.subscription && !staff && <div className={shell.subscription}><SubscriptionCountdown subscription={navigation.subscription} serverNow={serverNow} /></div>}
      {servicesAvailable && !staff && <div className={`${shell.notifications} mt-2.5 flex gap-1.5`}><NotificationsPanel key={settings.cafeSlug} cafeSlug={settings.cafeSlug} live={isSalon} className="[&>button]:h-8 [&>button]:w-8 [&>button]:rounded-lg [&>button]:border-white/10 [&>button]:bg-white/[0.06]" /></div>}
    </div>}

    <nav aria-label="قائمة العلامة" className={`${shell.navigation} flex-1 space-y-1 ${collapsed ? "px-2 py-3" : "px-2.5 py-3"}`}>
      {links.filter(({ feature, access }) => feature.id === "finance" && access?.effectiveEnabled).map(({ feature }) => <FinanceSidebarMenu key={feature.id} collapsed={collapsed} onExpand={() => onCollapsedChange?.(false)} onNavigate={onNavigate} cafeSlug={settings.cafeSlug} isSalon={isSalon} isGifts={isGifts} allowedModules={snapshot?.erpModules ?? null} enabledFeatures={links.filter(link => link.access?.effectiveEnabled).map(link => link.feature.id)} />)}
      {links.filter(({ feature }) => feature.id !== "settings" && feature.id !== "pager" && feature.id !== "finance" && feature.id !== "branches" && mindTopNavigationVisible(settings.cafeSlug, feature.id) && (!loyaltyActive || feature.id !== "cashier") && (!financeActive || !["loyalty", "cashier", "settings"].includes(feature.id)) && (!menuIntegrated || feature.id !== "menu")).map(({ feature, access }) => {
        if (feature.id === "loyalty" && access?.effectiveEnabled) return <FinanceSidebarMenu key={feature.id} loyaltyOnly collapsed={collapsed} onExpand={() => onCollapsedChange?.(false)} onNavigate={onNavigate} cafeSlug={settings.cafeSlug} enabledFeatures={links.filter(link => link.access?.effectiveEnabled).map(link => link.feature.id)} />;
        const Icon = feature.id === "menu" ? (isSalon ? Scissors : Package) : feature.id === "loyalty" ? Star : feature.id === "offers" ? Gift : feature.id === "pager" ? BellRing : feature.id === "marketing_campaigns" ? Megaphone : feature.id === "finance" ? WalletCards : Settings;
        const title = lorca && feature.id === "menu" ? "الموقع والخدمات" : settings.businessCategory === "pharmacies" && feature.id === "menu" ? "المتجر الإلكتروني" : isFashion && feature.id === "menu" ? "المتجر والمنتجات" : isGifts && feature.id === "menu" ? "المنتجات والخدمات" : isGifts && feature.id === "settings" ? "إعدادات المتجر" : isSalon && feature.id === "menu" ? "الخدمات والمنتجات" : isSalon && feature.id === "settings" ? "إعدادات الصالون" : feature.sidebarLabel ?? feature.titleAr;
        const locked = !access?.effectiveEnabled;
        const href = feature.route;
        const active = !locked && (pathname === href || pathname.startsWith(`${href}/`)) && !(feature.id === "pager" && pathname.startsWith("/dashboard/pager/reviews"));
        const label = locked ? `${title} — غير مفعلة في الباقة` : title;
        return <Link key={feature.id} href={href} prefetch={locked ? false : undefined} onClick={() => onNavigate?.()} aria-label={label} title={collapsed || locked ? label : undefined} aria-current={active ? "page" : undefined}
          className={`group relative flex min-h-10 w-full items-center overflow-hidden rounded-lg text-[13px] leading-5 transition ${collapsed ? "justify-center px-0" : "justify-between gap-2 px-3"} ${active
            ? "border border-[#E5B85C]/28 bg-[#E5B85C]/10 font-semibold text-white shadow-[0_0_30px_rgba(229,184,92,0.10)] before:absolute before:right-0 before:top-1.5 before:h-7 before:w-0.5 before:bg-[#FFD77E]"
            : locked ? "border border-white/[0.08] bg-white/[0.035] font-normal text-[#8F8176] hover:bg-white/[0.065]"
              : "font-medium text-[#D8CEC5] hover:bg-white/[0.065] hover:text-white"}`}>
          <span className={`flex min-w-0 items-center ${collapsed ? "justify-center" : "gap-2"}`}>
            <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#FFD77E]" : "text-[#B8A99C] group-hover:text-white"}`} aria-hidden="true" />
            {!collapsed && <span className="min-w-0 truncate">{title}{locked && <span className="me-1.5 text-[10px] text-[#F0C568]">غير مفعلة</span>}</span>}
          </span>
          {locked && <span className={collapsed ? "absolute left-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#21170F] text-[#F0C568] ring-1 ring-[#F0C568]/45" : "shrink-0 text-[#F0C568]"}>
            <LockKeyhole className={collapsed ? "h-2.5 w-2.5" : "h-3.5 w-3.5"} aria-hidden="true" />
          </span>}
        </Link>;
      })}
      {isGifts && links.some(({ feature, access }) => feature.id === "menu" && access?.effectiveEnabled) && <Link href="/dashboard/orders" onClick={() => onNavigate?.()} aria-label="الطلبات" title={collapsed ? "الطلبات" : undefined} aria-current={pathname.startsWith("/dashboard/orders") ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname.startsWith("/dashboard/orders") ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>الطلبات</span>}</Link>}
      {!financeActive && (!loyaltyActive || usesExistingBranchWorkflow(settings.cafeSlug)) && links.some(({ feature, access }) => feature.id === "branches" && access?.effectiveEnabled) && mindTopNavigationVisible(settings.cafeSlug, "branches") && links.some(({ feature, access }) => feature.id === "menu" && access?.effectiveEnabled) && <Link href="/dashboard/branches" onClick={() => onNavigate?.()} aria-label="الفروع" title={collapsed ? "الفروع" : undefined} aria-current={pathname === "/dashboard/branches" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname === "/dashboard/branches" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>الفروع</span>}</Link>}
      {isSalon && links.some(({ feature, access }) => feature.id === "menu" && access?.effectiveEnabled) && <Link href="/dashboard/bookings" onClick={() => onNavigate?.()} aria-label="متابعة الحجوزات" title={collapsed ? "متابعة الحجوزات" : undefined} aria-current={pathname.startsWith("/dashboard/bookings") ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname.startsWith("/dashboard/bookings") ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>متابعة الحجوزات</span>}</Link>}
      {staff && servicesAvailable && brandStaffSections.filter(section => staff[section.permission]).map(section => {
        const Icon = section.permission === "menu" ? Package : section.permission === "rewards" ? Gift : Megaphone;
        const active = pathname === section.href;
        return <Link key={section.href} href={section.href} onClick={() => onNavigate?.()} aria-label={section.title} title={collapsed ? section.title : undefined} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${active ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>{section.title}</span>}</Link>;
      })}
      {/* Prepaid packages and coupons ride on the loyalty plan for every brand but Aldeem (user's word of 2026-12-08, lib/coupons/access.ts) */}
      {couponsEnabledForSlug(settings.cafeSlug) && loyaltyActive && servicesAvailable && !staff && <Link href="/dashboard/offers?view=coupon-packages" onClick={() => onNavigate?.()} aria-label="الباقات والاشتراكات" title={collapsed ? "الباقات والاشتراكات" : undefined} aria-current={couponView === "coupon-packages" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${couponView === "coupon-packages" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><Layers className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>الباقات والاشتراكات</span>}</Link>}
      {couponsEnabledForSlug(settings.cafeSlug) && loyaltyActive && servicesAvailable && !staff && <Link href="/dashboard/offers?view=coupons" onClick={() => onNavigate?.()} aria-label="الكوبونات" title={collapsed ? "الكوبونات" : undefined} aria-current={couponView === "coupons" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${couponView === "coupons" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><WalletCards className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>الكوبونات</span>}</Link>}
      {snapshot?.canManageStaffPermissions && servicesAvailable && <Link href="/dashboard/staff-permissions" onClick={() => onNavigate?.()} aria-label="إدارة صلاحيات الموظفين" title={collapsed ? "إدارة صلاحيات الموظفين" : undefined} aria-current={pathname === "/dashboard/staff-permissions" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname === "/dashboard/staff-permissions" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><UserCog className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>إدارة صلاحيات الموظفين</span>}</Link>}
      {supportsPrivateWhatsAppSlug(settings.cafeSlug) && servicesAvailable && !staff && <Link href="/dashboard/brand-phone" onClick={() => onNavigate?.()} aria-label="ربط رقم العلامة التجارية" title={collapsed ? "ربط رقم العلامة التجارية" : undefined} aria-current={pathname === "/dashboard/brand-phone" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname === "/dashboard/brand-phone" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>ربط رقم العلامة التجارية</span>}</Link>}
      {settings.cafeSlug && !financeActive && !staff && <Link href="/dashboard/settings" onClick={() => onNavigate?.()} aria-label="إعدادات البراند" title={collapsed ? "إعدادات البراند" : undefined} aria-current={pathname === "/dashboard/settings" ? "page" : undefined} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13px] font-medium hover:bg-white/[0.065] ${collapsed ? "justify-center" : ""} ${pathname === "/dashboard/settings" ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}><Settings className="h-4 w-4 shrink-0" aria-hidden="true" />{!collapsed && <span>إعدادات البراند</span>}</Link>}
      {settings.cafeSlug && !staff && <Link href="/dashboard/subscription" onClick={() => onNavigate?.()}
        aria-label={platformPlanLabel} title={collapsed ? platformPlanLabel : undefined}
        aria-current={pathname.startsWith("/dashboard/subscription") ? "page" : undefined}
        className={`flex min-h-11 items-center rounded-lg text-[13px] font-medium transition hover:bg-white/[0.065] hover:text-white ${collapsed ? "justify-center" : "gap-2 px-3"} ${pathname.startsWith("/dashboard/subscription") ? "bg-[#E5B85C]/10 text-[#FFD77E]" : "text-[#D8CEC5]"}`}>
        <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!collapsed && <span>{platformPlanLabel}</span>}
      </Link>}
    </nav>

    <div className={`border-t border-white/10 ${collapsed ? "px-2 py-3" : "px-2.5 py-3"}`}>
      {onEndMaintenance && !collapsed && <p className="mb-2 px-3 text-xs font-semibold text-[#FFD77E]">أنت في وضع الصيانة</p>}
      <button type="button" onClick={handleLogout} disabled={isEndingMaintenance} aria-label={exitLabel} title={collapsed ? exitLabel : undefined}
        className={`flex min-h-10 w-full items-center rounded-lg border border-white/10 bg-white/[0.045] text-[13px] font-semibold text-[#F7EFE6] transition hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-200 ${collapsed ? "justify-center px-0" : "justify-between gap-2 px-3"}`}>
        {!collapsed && <span>{exitLabel}</span>}<LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
    </div>
  </aside>;
}
