"use client";

import { DashboardNavigationLink as Link } from "@/components/dashboard/dashboard-navigation-link";
import { AdminNavigationLink } from "@/components/admin/admin-navigation-link";
import { usePathname, useRouter } from "next/navigation";
import {
  BriefcaseBusiness,
  BadgePercent,
  Building2,
  Radar,
  ChartNoAxesCombined,
  ChevronsLeft,
  ChevronsRight,
  CircleDollarSign,
  ClipboardList,
  Home,
  Layers3,
  Receipt,
  RotateCcw,
  LogOut,
  Megaphone,
  UserRoundCog,
  Settings2,
  Users,
} from "lucide-react";
import { BarndaksaLogo } from "@/components/ui/barndaksa-logo";
import { logoutBarndaksaAuth } from "@/lib/platform/auth";

const links = [
  ["الرئيسية", "/admin", Home],
  ["العلامات التجارية", "/admin/cafes", Building2],
  ["مراقبة العلامات", "/admin/brand-monitoring", Radar],
  ["العملاء", "/admin/customers", Users],
  ["عملاء العلامات التجارية", "/admin/brand-customers", Users],
  ["تحليلات العلامات التجارية", "/admin/brand-analytics", ChartNoAxesCombined],
  ["الحملات التسويقية", "/admin/marketing-campaigns", Megaphone],
  ["العمليات", "/admin/operations", ClipboardList],
  ["الباقات", "/admin/plans", Layers3],
  ["طلبات الاشتراك في الباقات", "/admin/subscription-requests", Receipt],
  ["طلبات الإلغاء والاسترجاع", "/admin/subscription-cancellations", RotateCcw],
  ["فواتير الاشتراكات", "/admin/subscription-invoices", Receipt],
  ["المالية", "/admin/finance", CircleDollarSign],
  ["كوبونات خصم المنصة", "/admin/platform-coupons", BadgePercent],
  ["المحتوى ورسائل التواصل", "/admin/content", Megaphone],
  ["طلبات التواصل", "/admin/contact-requests", ClipboardList],
  ["طلبات التوظيف", "/admin/jobs", BriefcaseBusiness],
  ["إدارة المناديب", "/admin/representatives", UserRoundCog],
  ["خيارات المنصة", "/admin/options", Settings2],
  ["الدعم", "/admin/support", ClipboardList],
] as const;

type AdminSidebarProps = {
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onNavigate?: () => void;
};

export function AdminSidebar({
  collapsed = false,
  onCollapsedChange,
  onNavigate,
}: AdminSidebarProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const ToggleIcon = collapsed ? ChevronsLeft : ChevronsRight;
  const toggleLabel = collapsed ? "توسيع القائمة الجانبية" : "طي القائمة الجانبية";

  async function handleLogout() {
    await logoutBarndaksaAuth();
    router.push("/login");
  }

  function handleToggleCollapsed() {
    onCollapsedChange?.(!collapsed);
  }

  return (
    <aside
      dir="rtl"
      className="sidebar-scroll flex h-full w-full flex-col overflow-y-auto border-l border-white/10 bg-gradient-to-b from-[#0f0c0a] via-[#1a1210] to-[#241610] text-[#F8F4EF] shadow-[-16px_0_48px_rgba(0,0,0,0.5)]"
    >
      <div className={`border-b border-white/10 ${collapsed ? "px-2 py-3" : "px-4 py-5"}`}>
        <div className={`flex items-center ${collapsed ? "flex-col gap-2" : "justify-between gap-3"}`}>
          <Link href="/" prefetch={false} onClick={onNavigate} aria-label="برندة الرئيسية" className={`${collapsed ? "flex h-11 w-11 items-center justify-center overflow-hidden rounded-lg bg-white/[0.08] ring-1 ring-white/10" : "min-w-0 flex-1"} rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F6C35B]`}>
            <BarndaksaLogo
              variant="dark"
              width={collapsed ? 36 : 132}
              height={collapsed ? 20 : 52}
              priority
              className={collapsed ? "scale-90" : "mx-auto"}
            />
          </Link>
          <button
            type="button"
            onClick={handleToggleCollapsed}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#F6C35B]/30 bg-[#F6C35B]/10 text-[#F6C35B] transition hover:border-[#F6C35B]/60 hover:bg-[#F6C35B]/20"
            aria-label={toggleLabel}
            title={toggleLabel}
          >
            <ToggleIcon className="h-4 w-4" />
          </button>
        </div>
        {!collapsed ? (
          <p className="mt-2 text-center text-[11px] font-bold text-[#CBB29C]">
            لوحة تحكم المنصة
          </p>
        ) : null}
      </div>

      {!collapsed ? (
        <div className="mx-3 mt-4 rounded-[16px] border border-[#F6C35B]/20 bg-[#F6C35B]/5 p-4 shadow-[0_0_26px_rgba(246,195,91,0.08),inset_0_1px_0_rgba(255,255,255,0.06)]">
          <p className="text-xs font-bold text-[#CBB29C]">صلاحية الدخول</p>
          <h2 className="mt-1 text-xl font-black text-[#F8F4EF]">مدير المنصة</h2>
          <p className="mt-2 text-xs font-bold text-[#7A6255]">
            Cyber-Eco • Bento Dashboard
          </p>
          <Link
            href="/dashboard"
            className="mt-3 flex h-10 items-center justify-center rounded-xl bg-gradient-to-l from-[#F6C35B] to-[#d4a84a] text-sm font-black text-[#241610] shadow-[0_0_18px_rgba(246,195,91,0.25)] transition hover:brightness-105"
          >
            لوحة العلامة
          </Link>
        </div>
      ) : null}

      <nav className={`flex-1 space-y-1 ${collapsed ? "px-2 py-3" : "px-3 py-4"}`}>
        {links.map(([title, href, Icon]) => {
          const active =
            href === "/admin" ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

          return (
            <AdminNavigationLink
              key={href}
              href={href}
              onClick={onNavigate}
              title={collapsed ? title : undefined}
              aria-label={collapsed ? title : undefined}
              className={`group flex h-10 items-center rounded-xl text-[13px] font-black transition ${
                collapsed ? "justify-center px-0" : "justify-between gap-2 px-3"
              } ${
                active
                  ? "bg-[#F6C35B]/15 text-[#F6C35B] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_0_20px_rgba(246,195,91,0.12)]"
                  : "text-[#CBB29C] hover:bg-white/5 hover:text-[#F8F4EF]"
              }`}
            >
              {!collapsed ? <span className="min-w-0 truncate">{title}</span> : null}
              <Icon
                className={`h-4 w-4 ${active ? "text-[#F6C35B]" : "text-[#7A6255] group-hover:text-[#F6C35B]"}`}
              />
            </AdminNavigationLink>
          );
        })}
      </nav>

      <div className={`space-y-2 border-t border-white/10 ${collapsed ? "px-2 py-3" : "px-3 py-4"}`}>
        <button
          type="button"
          onClick={handleLogout}
          title={collapsed ? "تسجيل الخروج" : undefined}
          aria-label={collapsed ? "تسجيل الخروج" : undefined}
          className={`flex h-10 w-full items-center rounded-xl border border-red-500/25 bg-red-500/10 text-xs font-black text-red-300 transition hover:bg-red-500/20 ${
            collapsed ? "justify-center px-0" : "justify-between gap-2 px-3"
          }`}
        >
          {!collapsed ? <span>تسجيل الخروج</span> : null}
          <LogOut className="h-5 w-5" />
        </button>
      </div>
    </aside>
  );
}
