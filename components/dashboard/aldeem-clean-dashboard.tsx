"use client";

import { memo, useEffect, useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import dynamic from "next/dynamic";
import Image from "next/image";
import { ArrowDownToLine, ArrowUpFromLine, ChartNoAxesCombined, ChevronDown, ClipboardList, Factory, FileText, Info, Landmark, LayoutDashboard, LayoutGrid, LogOut, Menu, Monitor, Network, Package, ReceiptText, RotateCcw, Settings, ShoppingBag, Star, Store, Target, Trash2, Truck, UserRoundCog, UsersRound, Wallet, Warehouse, Percent, PackagePlus, X } from "lucide-react";
import { ArrowRight, Barcode, Image as ImageIcon, Palette, Printer, ShieldCheck } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { exitMaintenanceModeAction } from "@/app/actions/maintenance";
import styles from "./aldeem-clean-dashboard.module.css";
import { integratedSystemGroupsForBrand, isIntegratedLoyaltyRoute, systemItemHref } from "./integrated-system-navigation";
import { isAldeemPeopleSection } from "@/lib/aldeem/people-sections";
import { EmployeePreviewBanner, EmployeePreviewBlocked, useEmployeePreview } from "@/components/aldeem/people/employee-preview";
import { AldeemCapabilityProvider, useCapability } from "@/components/aldeem/people/page-capability";
import { normalizeActions, pageCan, type PageActions } from "@/lib/aldeem/page-permissions";
import { AldeemEmployeeHome, AldeemEmployeePendingPage } from "@/components/aldeem/people/employee-home";
import { ALDEEM_SETTINGS_PAGE_IDS, ALDEEM_SIDEBAR_CATALOG, ALDEEM_STAFF_READY_SECTIONS, aldeemEmployeeSections, aldeemSettingsTick } from "@/lib/aldeem/sidebar-catalog";
import type { AldeemEmployeeSelf } from "@/lib/aldeem/people";
import type { FamilySection } from "@/components/aldeem/families/families-workspace";
import { hrName } from "@/lib/erp/hr";
import { logoutFinanceAction } from "@/app/actions/finance-access";
import { linkedPosPage } from "@/lib/aldeem/pos-setting-pages";
import counterStyles from "@/components/aldeem/counter-definitions.module.css";
import { createDirectoryReader, PackagingWorkspace, type DirectoryResponse } from "@/components/aldeem/packaging-workspace";
import { isPackSection } from "@/lib/aldeem/packaging";
import { ALDEEM_OPERATIONAL_SECTIONS } from "@/lib/aldeem/operational-sections";
import { AldeemRealOverview } from "@/components/aldeem/real-overview";
import { useAldeemLocation } from "@/components/aldeem/use-location";
import { writeAldeemLocation } from "@/lib/aldeem/location";
import { readWorkshopPendingAction } from "@/app/actions/aldeem-packaging";
import peopleStyles from "@/components/aldeem/people/people.module.css";

// Each section's code downloads only when that section is first opened, so the dashboard itself opens fast
const AldeemSalesSettings = dynamic(() => import("./aldeem-sales-settings").then(module => module.AldeemSalesSettings));
const SellerDefinitions = dynamic(() => import("@/components/aldeem/seller-definitions"));
const CounterDefinitions = dynamic(() => import("@/components/aldeem/counter-definitions"));
const AccountPosDirectorySettings = dynamic(() => import("@/components/aldeem/pos-directory-settings").then(module => module.AccountPosDirectorySettings));
const TaxApprovalQueue = dynamic(() => import("@/components/aldeem/tax-counter-workspace").then(module => module.TaxApprovalQueue));
const AccountPosOperations = dynamic(() => import("@/components/aldeem/pos-account-settings").then(module => module.AccountPosOperations));
const AldeemPeopleSection = dynamic(() => import("@/components/aldeem/people/people-section").then(module => module.AldeemPeopleSection));
const AldeemTransfersWorkspace = dynamic(() => import("@/components/aldeem/transfers/transfers-workspace").then(module => module.AldeemTransfersWorkspace));
const AldeemFranchisePointsTrail = dynamic(() => import("@/components/aldeem/franchise-points-trail").then(module => module.AldeemFranchisePointsTrail));
const AccountPromotionSettings = dynamic(() => import("@/components/aldeem/account-promotion-settings").then(module => module.AccountPromotionSettings));
const AldeemMessageSettings = dynamic(() => import("@/components/aldeem/aldeem-message-settings").then(module => module.AldeemMessageSettings));
const AldeemOperationalWorkspace = dynamic(() => import("@/components/aldeem/operational-workspace").then(module => module.AldeemOperationalWorkspace));
const AldeemOperationalPresentation = dynamic(() => import("@/components/aldeem/operational-presentation").then(module => module.AldeemOperationalPresentation));
const AldeemSuppliersWorkspace = dynamic(() => import("@/components/aldeem/suppliers/suppliers-workspace").then(module => module.AldeemSuppliersWorkspace));
const AldeemDiscountsWorkspace = dynamic(() => import("@/components/aldeem/discounts/discounts-workspace").then(module => module.AldeemDiscountsWorkspace));
const AldeemFamilyReceiving = dynamic(() => import("@/components/aldeem/families/family-receiving").then(module => module.AldeemFamilyReceiving));
const AldeemFamiliesWorkspace = dynamic(() => import("@/components/aldeem/families/families-workspace").then(module => module.AldeemFamiliesWorkspace));
const approvalTitle = "اعتماد طلب موظف بإضافة رقم ضريبي لفاتورة";
const AldeemSalesInvoices = memo(dynamic(() => import("./aldeem-sales-invoices").then(module => module.AldeemSalesInvoices)));
const AldeemSalesQuotes = memo(dynamic(() => import("./aldeem-sales-quotes").then(module => module.AldeemSalesQuotes)));
const AldeemSalesReturns = memo(dynamic(() => import("./aldeem-sales-returns").then(module => module.AldeemSalesReturns)));
const AldeemPurchases = memo(dynamic(() => import("./aldeem-purchases").then(module => module.AldeemPurchases)));
const AldeemPurchaseReturns = memo(dynamic(() => import("./aldeem-purchase-returns").then(module => module.AldeemPurchaseReturns)));
const AldeemPosManagement = memo(dynamic(() => import("./aldeem-pos-management").then(module => module.AldeemPosManagement)));
const AldeemCustomers = memo(dynamic(() => import("./aldeem-customers").then(module => module.AldeemCustomers)));
const AldeemManufacturing = dynamic(() => import("@/components/aldeem/aldeem-manufacturing").then(module => module.AldeemManufacturing));
const AldeemFoodSafety = dynamic(() => import("@/components/aldeem/aldeem-manufacturing").then(module => module.AldeemFoodSafety));
const AldeemProductImages = dynamic(() => import("@/components/aldeem/design-studio").then(module => module.AldeemProductImages));
const AldeemLabelPrinting = dynamic(() => import("@/components/aldeem/design-studio").then(module => module.AldeemLabelPrinting));
const AldeemCourierBoard = dynamic(() => import("@/components/aldeem/transfers/courier-board").then(module => module.AldeemCourierBoard));
const AldeemWorkshop = dynamic(() => import("@/components/aldeem/workshop").then(module => module.AldeemWorkshop));
const AldeemFranchiseWorkspace = dynamic(() => import("@/components/aldeem/franchise-workspace").then(module => module.AldeemFranchiseWorkspace));
const AldeemCustomerBalances = dynamic(() => import("./aldeem-customer-balances").then(module => module.AldeemCustomerBalances));
const AldeemCustomerPoints = dynamic(() => import("@/components/aldeem/customer-points").then(module => module.AldeemCustomerPoints));
const AldeemDisposalOrders = dynamic(() => import("@/components/aldeem/disposal-orders").then(module => module.AldeemDisposalOrders));
const AldeemPosSettingsHub = dynamic(() => import("@/components/aldeem/pos-settings-hub").then(module => module.AldeemPosSettingsHub));


// Warm only the code for the sidebar item the user is approaching.
function warmPanel(section: string) {
  let panel: Promise<unknown> | undefined;
  if (section === "sales-invoices") panel = import("./aldeem-sales-invoices");
  else if (section === "sales-quotes") panel = import("./aldeem-sales-quotes");
  else if (section === "sales-returns") panel = import("./aldeem-sales-returns");
  else if (section === "purchase-returns") panel = import("./aldeem-purchase-returns");
  else if (section.startsWith("purchase-")) panel = import("./aldeem-purchases");
  else if (section === "branch-pos-management" || section === "pos-active-shifts" || section === "pos-price-management") panel = import("./aldeem-pos-management");
  else if (section === "customer-management") panel = import("./aldeem-customers");
  else if (section === "customer-balances") panel = import("./aldeem-customer-balances");
  else if (section === "customer-points") panel = import("@/components/aldeem/customer-points");
  else if (section === "producer-receiving") panel = import("@/components/aldeem/families/family-receiving");
  else if (section.startsWith("producer-")) panel = import("@/components/aldeem/families/families-workspace");
  else if (section.startsWith("manufacturing-")) panel = import("@/components/aldeem/aldeem-manufacturing");
  else if (section.startsWith("franchise-")) panel = import("@/components/aldeem/franchise-workspace");
  else if (section.startsWith("workshop-")) panel = import("@/components/aldeem/workshop");
  // Opening the screen can retry a transient chunk download failure.
  void panel?.catch(() => {});
}

const settingsSections = [
  { id: "account-settings", title: "إعدادات الحساب", icon: UserRoundCog },
  { id: "account-information", title: "معلومات الحساب", icon: Info },
  { id: "system-sections", title: "إدارة أقسام النظام", icon: LayoutGrid },
] as const;
const salesSections = [
  { id: "sales-invoices", title: "فواتير المبيعات", icon: ReceiptText },
  { id: "sales-quotes", title: "عروض الأسعار", icon: FileText },
  { id: "sales-returns", title: "مرتجعات الفواتير", icon: RotateCcw },
] as const;
const purchaseSections = [
  { id: "suppliers-directory", title: "الموردون وحساباتهم", icon: Truck },
  { id: "purchase-invoices", title: "فواتير المشتريات", icon: ReceiptText },
  { id: "purchase-returns", title: "مرتجعات المشتريات", icon: RotateCcw },
  { id: "purchase-requests", title: "طلبات الشراء", icon: ClipboardList },
  { id: "purchase-orders", title: "أوامر الشراء", icon: FileText },
] as const;
const posSettingPages = [
  {id:"pos-setting-tax-approvals", title:approvalTitle},
  { id: "pos-setting-counters", title: "تعريف الكاونترات" },
  { id: "pos-setting-sellers", title: "تعريف البائعين" },
  { id: "pos-setting-counter-sellers", title: "ربط الكاونترات بالبائعين" },
  { id: "pos-setting-networks", title: "تعريف الشبكات البنكية" },
  { id: "pos-setting-customers", title: "عملاء نقاط البيع" },
  { id: "pos-setting-sms", title: "رسائل SMS وواتساب" },
  { id: "pos-setting-transactions", title: "معاملات نقاط البيع" },
  { id: "pos-setting-vouchers", title: "القسائم الشرائية" },
  { id: "pos-setting-delivery-companies", title: "تعريف شركات التوصيل" },
  { id: "pos-setting-bonus", title: "تعريف البونص" },
  { id: "pos-setting-counter-activity", title: "حركة الكاونتر" },
  { id: "pos-setting-discount-offers", title: "عروض الخصم" },
  { id: "pos-setting-bonus-groups", title: "مجموعات البونص" },
  { id: "pos-setting-general-bonus", title: "البونص العام للفرع" },
  { id: "pos-setting-promotions", title: "العروض الترويجية" },
  { id: "pos-setting-customer-group", title: "مجموعة عملاء نقاط البيع" },
  { id: "pos-setting-tax-customers", title: "عملاء ضريبيون نقاط البيع" },
] as const;
const posSections = [
  { id: "pos-main-settings", title: "إعدادات نقاط البيع الرئيسية", icon: Settings },
  { id: "branch-pos-management", title: "إدارة نقاط بيع الفروع", icon: Store },
  { id: "pos-active-shifts", title: "الورديات النشطة", icon: ClipboardList },
  { id: "discounts-management", title: "الخصومات", icon: Percent },
  { id: "pos-price-management", title: "إدارة الأسعار لكل نقطة", icon: Settings },
] as const;
const inventorySections = [
  { id: "inventory-products", title: "المنتجات", icon: Package },
  { id: "inventory-warehouses", title: "المستودعات", icon: Warehouse },
  { id: "inventory-transfers", title: "التحويلات والتوريد", icon: Truck },
  { id: "inventory-disposal-orders", title: "أوامر الإتلاف", icon: Trash2 },
] as const;
const producerSections = [
  { id: "producer-receiving", title: "استلام منتجات الأسر", icon: PackagePlus },
  { id: "producer-sales", title: "مبيعات", icon: ReceiptText },
  { id: "producer-returns", title: "مرتجعات", icon: RotateCcw },
  { id: "producer-settlements", title: "تسوية مستحقات", icon: Wallet },
  { id: "producer-accounts", title: "حسابات الأسر المنتجة", icon: UsersRound },
] as const;
const franchiseSections = [
  { id: "franchise-partners", title: "شركاء فرنشايز", icon: UsersRound },
  { id: "franchise-products", title: "منتجات", icon: Package },
  { id: "franchise-agreements", title: "اتفاقيات", icon: FileText },
  { id: "franchise-settlements", title: "تسويات مالية", icon: Wallet },
] as const;
const workshopSections = [
  { id: "workshop-product-order", title: "واجهة طلب المنتجات للفروع", icon: ShoppingBag },
  { id: "workshop-branch-requests", title: "استلام وتجهيز الطلبات", icon: ClipboardList },
  { id: "workshop-deliveries", title: "الإرسال واستلام الفروع", icon: Truck },
  { id: "workshop-courier", title: "مندوب التوصيل بين الفروع", icon: Truck },
] as const;
const customerSections = [
  { id: "customer-management", title: "إدارة العملاء", icon: UsersRound },
  { id: "customer-balances", title: "أرصدة العملاء", icon: Wallet },
  { id: "customer-points", title: "نقاط العملاء", icon: Star },
] as const;
const manufacturingSections = [
  { id: "manufacturing-monitor", title: "مراقبة الإنتاج", icon: Monitor },
  { id: "manufacturing-operations", title: "عمليات التصنيع", icon: Factory },
  { id: "manufacturing-quality", title: "مركز الجودة", icon: ClipboardList },
  { id: "manufacturing-quality-reports", title: "تقارير الجودة", icon: FileText },
  { id: "manufacturing-batches", title: "تتبع الباتشات", icon: Package },
  { id: "manufacturing-food-safety", title: "سجلات سلامة الغذاء", icon: ShieldCheck },
] as const;
// Design and print: product photos, print templates of the documents and labels, and barcode label printing
const designSections = [
  { id: "design-product-images", title: "صور المنتجات", icon: ImageIcon },
  { id: "design-print-templates", title: "قوالب الطباعة", icon: Printer },
  { id: "design-print-labels", title: "ملصقات الباركود", icon: Barcode },
] as const;
const financeSections = [
  { id: "finance-warehouse-report", title: "تقرير مخزون المستودعات", icon: Warehouse },
  { id: "finance-treasuries", title: "الخزائن والحسابات البنكية", icon: Landmark },
  { id: "finance-journal", title: "قيود اليومية", icon: ClipboardList },
  { id: "finance-reports", title: "التقارير", icon: ChartNoAxesCombined },
  { id: "finance-disbursements", title: "سندات الصرف", icon: ArrowUpFromLine },
  { id: "finance-receipts", title: "سندات القبض", icon: ArrowDownToLine },
  { id: "finance-chart-of-accounts", title: "شجرة الحسابات", icon: Network },
  { id: "finance-cost-centers", title: "مراكز التكلفة", icon: Target },
] as const;
const employeeSections = [
  { id: "employee-warehouse-access", title: "صلاحيات المستودعات", icon: UserRoundCog },
  { id: "employee-management", title: "إدارة الموظفين", icon: UsersRound },
  { id: "employee-departments", title: "الأقسام الوظيفية", icon: Network },
  { id: "employee-designations", title: "التسلسل الوظيفي", icon: ClipboardList },
  { id: "employee-types", title: "أنواع الوظائف", icon: FileText },
  { id: "employee-roles", title: "الأدوار الوظيفية", icon: UserRoundCog },
  { id: "employee-schedules", title: "مواعيد العمل", icon: ClipboardList },
  { id: "employee-payroll", title: "مسيرات الرواتب", icon: Wallet },
  { id: "employee-organization", title: "الهيكل التنظيمي", icon: Network },
] as const;
const branchSections = [
  { id: "branch-management", title: "إدارة الفروع", icon: Store },
] as const;
type Section = "overview" | typeof posSettingPages[number]["id"] | typeof settingsSections[number]["id"] | typeof salesSections[number]["id"] | typeof purchaseSections[number]["id"] | typeof posSections[number]["id"] | typeof inventorySections[number]["id"] | typeof producerSections[number]["id"] | typeof franchiseSections[number]["id"] | typeof workshopSections[number]["id"] | typeof customerSections[number]["id"] | typeof manufacturingSections[number]["id"] | typeof designSections[number]["id"] | typeof financeSections[number]["id"] | typeof employeeSections[number]["id"] | typeof branchSections[number]["id"];

const systemGroups = [
  { id: "overview", title: "نظرة عامة", icon: LayoutDashboard, children: [] },
  { id: "sales", title: "المبيعات", icon: ReceiptText, children: salesSections },
  { id: "purchases", title: "المشتريات", icon: ShoppingBag, children: purchaseSections },
  { id: "pos", title: "نقاط البيع", icon: Monitor, children: posSections },
  { id: "inventory", title: "المخزون", icon: Package, children: inventorySections },
  { id: "producers", title: "الأسر المنتجة", icon: UsersRound, children: producerSections },
  { id: "franchise", title: "الفرنشايز", icon: Store, children: franchiseSections },
  { id: "workshop", title: "المعمل", icon: Factory, children: workshopSections },
  { id: "customers", title: "العملاء", icon: UsersRound, children: customerSections },
  { id: "manufacturing", title: "المصنع", icon: Factory, children: manufacturingSections },
  { id: "design", title: "التصميم والطباعة", icon: Palette, children: designSections },
  { id: "finance", title: "المالية", icon: Wallet, children: financeSections },
  { id: "employees", title: "الموظفين", icon: UsersRound, children: employeeSections },
  { id: "branches", title: "الفروع", icon: Store, children: branchSections },
  { id: "settings", title: "الإعدادات", icon: Settings, children: settingsSections },
];

/**
 * User's word of 2026-12-05: every system section opens its real settings here, so no screen points to settings
 * that cannot be reached. A route opens the platform's settings screen; `open` jumps to a sidebar page that already
 * holds the section's settings.
 */
type SettingsItem = { id: string; title: string; icon: typeof Settings; route?: boolean; open?: Section };
const configuredGroups: { id: string; title: string; icon: typeof Settings; children: SettingsItem[] }[] = [
  { id: "sales", title: "المبيعات", icon: ReceiptText, children: [
    { id: "sales-invoices", title: "فواتير المبيعات", icon: FileText },
    { id: "config-price-lists", title: "قوائم الأسعار", icon: Percent, route: true },
  ] },
  { id: "pos", title: "نقاط البيع", icon: Monitor, children: [
    { id: "config-pos", title: "إعدادات نقاط البيع الرئيسية", icon: Settings, open: "pos-main-settings" },
  ] },
  { id: "inventory", title: "المخزون", icon: Package, children: [
    { id: "config-inventory", title: "إعدادات المخزون والمنتجات", icon: Settings, route: true },
    { id: "config-barcodes", title: "إعدادات الباركود", icon: ClipboardList, route: true },
    { id: "config-units", title: "قوالب الوحدات", icon: Package, route: true },
    { id: "config-categories", title: "التصنيفات", icon: Network, route: true },
    { id: "config-brands", title: "الماركات", icon: Star, route: true },
    { id: "config-employee-warehouses", title: "المستودعات الافتراضية للموظفين", icon: Warehouse, route: true },
  ] },
  { id: "finance", title: "المالية", icon: Wallet, children: [
    { id: "config-accounting", title: "إعدادات المحاسبة", icon: Network, route: true },
    { id: "config-finance", title: "إعدادات المالية", icon: Landmark, route: true },
    { id: "config-payments", title: "طرق الدفع", icon: Wallet, route: true },
    { id: "config-taxes", title: "الضرائب", icon: Percent, route: true },
    { id: "config-numbering", title: "الترقيم المتسلسل", icon: FileText, route: true },
  ] },
  { id: "employees", title: "الموظفين", icon: UsersRound, children: [
    { id: "config-employees", title: "إعدادات الموظفين", icon: UsersRound, route: true },
    { id: "config-attendance", title: "إعدادات الحضور", icon: ClipboardList, route: true },
    { id: "config-payroll", title: "إعدادات الرواتب", icon: Wallet, route: true },
    { id: "config-employee-tasks", title: "قوالب مهام الموظفين", icon: ClipboardList, route: true },
    { id: "config-commissions", title: "العمولات", icon: Percent, route: true },
    { id: "config-payroll-templates", title: "قوالب الرواتب", icon: FileText, route: true },
  ] },
  { id: "branches", title: "الفروع", icon: Store, children: [
    { id: "config-branches", title: "إعدادات الفروع", icon: Store, route: true },
  ] },
];
const configuredSettingsIds = configuredGroups.flatMap(group => [group.id, ...group.children.map(child => child.id)]);

function SystemSectionSettings({ onOpen }: { onOpen: (section: Section) => void }) {
  // Only sections that have real settings are listed; nothing opens an empty placeholder. An employee sees only the
  // settings pages ticked for him (the owner and maintenance see all), and the database checks the same ticks
  const { actions } = useCapability();
  const groups = useMemo(() => configuredGroups.map(group => ({ ...group, children: group.children.filter(child => pageCan(actions, aldeemSettingsTick(child.id), "view")) })).filter(group => group.children.length), [actions]);
  const [selected, setSelected] = useAldeemLocation("settingsSection", groups[0]?.children[0]?.id ?? "sales-invoices", configuredSettingsIds);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  if (!groups.length) return null;
  const group = groups.find((item) => item.id === selected || item.children.some((child) => child.id === selected)) ?? groups[0];
  // A group opens its first configured page, so an old link to a group never lands on an empty panel
  const item = group.children.find((child) => child.id === selected) ?? group.children[0];
  const Icon = item.icon;
  return <div className={styles.sectionManager}>
    <aside className={styles.sectionDirectory} aria-label="أقسام النظام وإعداداتها">
      <div className={styles.directoryHeading}><LayoutGrid size={18} aria-hidden="true" /><h2>أقسام النظام</h2></div>
      <nav className={styles.directoryTree} aria-label="اختيار القسم لإعداداته">
        {groups.map(({ id, title, icon: GroupIcon, children }) => <div key={id} className={styles.directoryGroup}>
          <div className={styles.directoryRow}>
            <button type="button" className={`${styles.navItem} ${group.id === id ? styles.groupSelected : ""}`} onClick={() => { const first = children[0]; if (first?.open) { onOpen(first.open); return; } writeAldeemLocation("route", null); setSelected(first?.id ?? id); }}><GroupIcon size={17} aria-hidden="true" /><span>{title}</span></button>
            {children.length > 0 && <button type="button" className={styles.directoryToggle} aria-label={`${collapsed[id] ? "توسيع" : "طي"} ${title}`} aria-expanded={!collapsed[id]} aria-controls={`config-${id}`} onClick={() => setCollapsed((current) => ({ ...current, [id]: !current[id] }))}><ChevronDown size={16} className={`${styles.chevron} ${!collapsed[id] ? styles.expanded : ""}`} aria-hidden="true" /></button>}
          </div>
          {children.length > 0 && <div id={`config-${id}`} className={styles.submenu} hidden={!!collapsed[id]}>
            {children.map((child) => <button type="button" key={child.id} className={`${styles.subItem} ${item.id === child.id ? styles.subActive : ""}`} aria-current={item.id === child.id ? "true" : undefined} onClick={() => { if (child.open) { onOpen(child.open); return; } writeAldeemLocation("route", null); setSelected(child.id); }}><child.icon size={15} aria-hidden="true" /><span>{child.title}</span></button>)}
          </div>}
        </div>)}
      </nav>
    </aside>
    <section className={styles.sectionConfiguration} aria-labelledby="section-settings-title">
      <header className={styles.configurationHeader}><div className={styles.configurationIcon}><Icon size={22} aria-hidden="true" /></div><div><span>{group.title} / {item.title}</span><h2 id="section-settings-title">{item.title.startsWith("إعدادات") ? item.title : `إعدادات ${item.title}`}</h2></div></header>
      {item.id === "sales-invoices" && (pageCan(actions, "config-sales-invoices", "update") ? <AldeemSalesSettings /> : <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><AldeemSalesSettings /></fieldset>)}
      {item.route && ALDEEM_OPERATIONAL_SECTIONS[item.id] && <AldeemOperationalWorkspace key={item.id} section={item.id} />}
    </section>
  </div>;
}

function LogoutButton() {
  const { pending } = useFormStatus();
  return <button disabled={pending}><LogOut size={17} aria-hidden="true" />{pending ? "جار الخروج" : "تسجيل الخروج"}</button>;
}

export function AldeemCleanDashboard({ warehouseDirectory, costCenters = {}, maintenance, enabledFeatures = [], children, employee }: { employee?: AldeemEmployeeSelf; warehouseDirectory?: DirectoryResponse; costCenters?: Readonly<Record<string, string | null>>; maintenance: boolean; enabledFeatures?: readonly string[]; children?: React.ReactNode }) {
  const directory = useMemo(() => createDirectoryReader(warehouseDirectory), [warehouseDirectory]);
  const pathname = usePathname();
  const router = useRouter();
  const loyaltyPage = isIntegratedLoyaltyRoute(pathname, true);
  const loyaltyLinks = integratedSystemGroupsForBrand("khayal-aldeem").find(group => group.id === "loyalty")?.items.flatMap(item => {
    const href = systemItemHref(item, { cafeSlug: "khayal-aldeem", enabledFeatures, isSalon: false, isGifts: false });
    return href ? [{ title: item.label, href }] : [];
  }) ?? [];
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const [purchasesOpen, setPurchasesOpen] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [posSettingsCollapsed, setPosSettingsCollapsed] = useState(true);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [producersOpen, setProducersOpen] = useState(false);
  const [franchiseOpen, setFranchiseOpen] = useState(false);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [customersOpen, setCustomersOpen] = useState(false);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [manufacturingOpen, setManufacturingOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [financeOpen, setFinanceOpen] = useState(false);
  const [employeesOpen, setEmployeesOpen] = useState(false);
  const [branchesOpen, setBranchesOpen] = useState(false);
  // On phones the menu folds under one button and closes once a page is chosen
  const [navOpen, setNavOpen] = useState(false);
  const query = useSearchParams();
  const preview = useEmployeePreview(employee ? null : query?.get("preview") ?? null);
  // The employee's ticks per page: the sidebar shows the pages with «عرض», and each page shows only the buttons ticked under it
  const pageActions = useMemo(() => employee ? normalizeActions((employee.actions ?? employee.employee.pageActions) as PageActions | null, employee.employee.sidebarSections) : preview?.actions ?? null, [employee, preview]);
  // «إدارة أقسام النظام» opens once any of its settings pages is ticked, listing only those
  const employeeAllowed = useMemo(() => employee && pageActions ? aldeemEmployeeSections(Object.keys(pageActions)) : null, [employee, pageActions]);
  const capability = useMemo(() => ({ actions: pageActions, owner: !employee && !preview, previewId: employee ? null : preview?.id ?? null }), [pageActions, employee, preview]);
  // Preview mirrors a real employee: the overview is always open, like employeeAllowed
  const previewSet = useMemo(() => preview ? new Set(["overview", ...preview.allowed]) : null, [preview]);
  const previewAllowed = employeeAllowed ?? previewSet;
  // The POS settings pages open with the «إعدادات نقاط البيع الرئيسية» tick
  const sectionKey = (id: string) => id.startsWith("pos-setting") ? "pos-main-settings" : id;
  const previewShows = (item: { id: string }) => !previewAllowed || previewAllowed.has(sectionKey(item.id));
  const previewHides = (list: readonly { id: string }[]) => !!previewAllowed && !list.some(previewShows);
  const requestedSection = query?.get("aldeem.section") ?? null;
  const [section, setWorkspaceSection] = useAldeemLocation<Section>("section", "overview", ["overview", ...posSettingPages.map(item => item.id), ...systemGroups.flatMap(group => group.children.map(child => child.id))], requestedSection);
  // Preview mirrors the employee exactly: a page that still runs from the owner's dashboard shows the waiting page, not the owner's buttons
  const staffPending = !!previewAllowed && section !== "overview" && !ALDEEM_STAFF_READY_SECTIONS.has(section.startsWith("pos-setting") ? "pos-main-settings" : section);
  // Pages with their own hero title do not repeat it in the shell header
  const heroSection = isAldeemPeopleSection(section) || section.startsWith("producer-") || section.startsWith("workshop-")
    || ["inventory-transfers", "inventory-disposal-orders", "suppliers-directory", "discounts-management", "pos-main-settings", "design-product-images", "design-print-labels"].includes(section);
  function setSection(value: Section) {
    setNavOpen(false);
    if (loyaltyPage) router.push(`/dashboard?aldeem.section=${encodeURIComponent(value)}`);
    else setWorkspaceSection(value);
  }
  // «رجوع» above each page title returns to the pages opened before it in this visit, then to the overview (user's word of 2026-12-10).
  // The address is replaced on each move, so the browser's own history cannot do this
  const [trail, setTrail] = useState<{ seen: Section; stack: Section[]; back: boolean }>({ seen: section, stack: [], back: false });
  if (trail.seen !== section) setTrail(old => ({ seen: section, back: false, stack: old.back ? old.stack : [...old.stack.filter(item => item !== section).slice(-19), old.seen] }));
  function goBack() {
    const target = trail.stack.at(-1) ?? "overview";
    setTrail(old => ({ ...old, back: true, stack: old.stack.slice(0, -1) }));
    setSection(target);
  }
  // A settings page chosen from the employee's home opens inside «إدارة أقسام النظام» on that page
  function openPage(value: string) {
    if (!ALDEEM_SETTINGS_PAGE_IDS.includes(value)) { setSection(value as Section); return; }
    setSection("system-sections");
    writeAldeemLocation("settingsSection", value === "config-sales-invoices" ? "sales-invoices" : value);
  }
  const [salesVisited, setSalesVisited] = useState(false);
  const [quotesVisited, setQuotesVisited] = useState(false);
  const [returnsVisited, setReturnsVisited] = useState(false);
  const currentPosSection = section === "branch-pos-management" || section === "pos-active-shifts" || section === "pos-price-management" ? section : null;
  const [lastPosSection, setLastPosSection] = useState<typeof currentPosSection>(null);
  const [purchasesVisited, setPurchasesVisited] = useState<Record<string, boolean>>({});
  const [customersVisited, setCustomersVisited] = useState(false);
  // A visited screen stays mounted (hidden) so coming back keeps its state; recorded while rendering instead of after it
  if (currentPosSection && lastPosSection !== currentPosSection) setLastPosSection(currentPosSection);
  if (section.startsWith("purchase-") && !purchasesVisited[section]) setPurchasesVisited(current => ({ ...current, [section]: true }));
  if (section === "customer-management" && !customersVisited) setCustomersVisited(true);
  if (section === "sales-invoices" && !salesVisited) setSalesVisited(true);
  if (section === "sales-quotes" && !quotesVisited) setQuotesVisited(true);
  if (section === "sales-returns" && !returnsVisited) setReturnsVisited(true);
  const mountedPosSection = currentPosSection ?? lastPosSection;
  const selectedSettings = settingsSections.find((item) => item.id === section);
  const selectedSales = salesSections.find((item) => item.id === section);
  const selectedPurchase = purchaseSections.find((item) => item.id === section);
  const selectedPos = posSections.find((item) => item.id === section);
  const posSettingPage = posSettingPages.find(item => item.id === section);
  const linked = linkedPosPage(section);
  const [taxPending, setTaxPending] = useState(0);
  // Workshop orders waiting for this viewer, polled while the page is visible; shown to whoever has a workshop page
  const [workshopPending, setWorkshopPending] = useState<{ prepare: number; receive: number; courier?: number } | null>(null);
  const workshopVisible = !(preview && !employee) && (!previewAllowed || workshopSections.some(item => previewAllowed.has(item.id)));
  useEffect(() => {
    if (!workshopVisible) return;
    let live = true;
    const read = () => { if (document.visibilityState === "visible") readWorkshopPendingAction().then(result => { if (live && result.ok) setWorkshopPending(result.data); }, () => undefined); };
    read();
    const timer = window.setInterval(read, 60_000);
    document.addEventListener("visibilitychange", read);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", read); };
  }, [workshopVisible, section]);
  const workshopBadge = (id: string) => !workshopPending ? 0 : id === "workshop-branch-requests" ? workshopPending.prepare : id === "workshop-deliveries" ? workshopPending.receive : id === "workshop-courier" ? workshopPending.courier ?? 0 : 0;
  const workshopTotal = workshopPending ? workshopPending.prepare + workshopPending.receive + (workshopPending.courier ?? 0) : 0;
  const inPosSettings = section === "pos-main-settings" || !!posSettingPage;
  const posSettingsExpanded = inPosSettings && !posSettingsCollapsed;
  const selectedInventory = inventorySections.find((item) => item.id === section);
  const selectedProducer = producerSections.find((item) => item.id === section);
  const selectedFranchise = franchiseSections.find((item) => item.id === section);
  const selectedWorkshop = workshopSections.find((item) => item.id === section);
  const selectedCustomer = customerSections.find((item) => item.id === section);
  const selectedManufacturing = manufacturingSections.find((item) => item.id === section);
  const selectedDesign = designSections.find((item) => item.id === section);
  const selectedFinance = financeSections.find((item) => item.id === section);
  const selectedEmployee = employeeSections.find((item) => item.id === section);
  const selectedBranch = branchSections.find((item) => item.id === section);
  const selectedPage = selectedSales ?? selectedPurchase ?? selectedPos ?? selectedInventory ?? selectedProducer ?? selectedFranchise ?? selectedWorkshop ?? selectedCustomer ?? selectedManufacturing ?? selectedDesign ?? selectedFinance ?? selectedEmployee ?? selectedBranch ?? selectedSettings;
  // Old bookmarks reopen the new workspace, never the retired dashboard UI.
  useEffect(() => { if (!employee && pathname !== "/dashboard" && !loyaltyPage) router.replace(`/dashboard${window.location.search}`); }, [pathname, router, loyaltyPage, employee]);
  function exitMaintenance() {
    setError("");
    startTransition(async () => {
      try { await exitMaintenanceModeAction(); window.location.assign("/admin/cafes"); }
      catch { setError("تعذر إنهاء وضع الصيانة حاول مجددًا"); }
    });
  }
  return <div className={styles.shell} dir="rtl">
    <a className={styles.skip} href="#aldeem-overview">انتقل إلى المحتوى</a>
    <aside className={styles.sidebar} aria-label="قائمة الديم" data-nav-open={navOpen ? "true" : undefined} onKeyDown={event => { if (event.key === "Escape" && navOpen) { setNavOpen(false); document.getElementById("aldeem-menu-toggle")?.focus(); } }}>
      <Link prefetch={false} href={employee ? "/finance/khayal-aldeem/team" : "/dashboard"} onClick={() => setSection("overview")} className={styles.brand} aria-label="الديم نظرة عامة">
        <Image src="/aldeem/logo.webp" alt="الديم" width={389} height={73} priority />
      </Link>
      <button type="button" id="aldeem-menu-toggle" className={styles.menuToggle} aria-expanded={navOpen} aria-controls="aldeem-sidebar-nav" onClick={() => setNavOpen(open => !open)}>
        {navOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}<span>{navOpen ? "إغلاق القائمة" : "القائمة"}</span>
      </button>
      <div className={styles.workspace}><span className={styles.dot} aria-hidden="true" /><span className={styles.workspaceName}>{employee ? hrName(employee.employee) : "مساحة عمل الديم"}</span></div>
      <nav id="aldeem-sidebar-nav" aria-label="لوحة تحكم الديم">
        <button type="button" hidden={!previewShows({ id: "overview" })} onClick={() => setSection("overview")} className={`${styles.navItem} ${section === "overview" ? styles.active : ""}`} aria-current={section === "overview" ? "page" : undefined}><LayoutDashboard size={19} strokeWidth={1.6} aria-hidden="true" /><span>نظرة عامة</span></button>
        <button type="button" className={`${styles.navItem} ${selectedSales ? styles.groupSelected : ""}`} onClick={() => setSalesOpen((open) => !open)} aria-expanded={salesOpen} aria-controls="aldeem-sales-menu" hidden={previewHides(salesSections)}>
          <ReceiptText size={19} strokeWidth={1.6} aria-hidden="true" /><span>المبيعات</span><ChevronDown size={15} className={`${styles.chevron} ${salesOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-sales-menu" className={styles.submenu} hidden={!salesOpen}>
          {salesSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedPurchase ? styles.groupSelected : ""}`} onClick={() => setPurchasesOpen((open) => !open)} aria-expanded={purchasesOpen} aria-controls="aldeem-purchases-menu" hidden={previewHides(purchaseSections)}>
          <ShoppingBag size={19} strokeWidth={1.6} aria-hidden="true" /><span>المشتريات</span><ChevronDown size={15} className={`${styles.chevron} ${purchasesOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-purchases-menu" className={styles.submenu} hidden={!purchasesOpen}>
          {purchaseSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedPos || posSettingPage ? styles.groupSelected : ""}`} onClick={() => setPosOpen((open) => !open)} aria-expanded={posOpen} aria-controls="aldeem-pos-menu" hidden={previewHides(posSections)}>
          <Monitor size={19} strokeWidth={1.6} aria-hidden="true" /><span>نقاط البيع</span><ChevronDown size={15} className={`${styles.chevron} ${posOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-pos-menu" className={styles.submenu} hidden={!posOpen}>
          {posSections.filter(previewShows).map(({ id, title, icon: Icon }) => id === "pos-main-settings" ? (
            <div key={id}>
              <button type="button" className={`${styles.subItem} ${inPosSettings ? styles.subActive : ""}`} aria-expanded={posSettingsExpanded} aria-controls="aldeem-pos-settings-options" onClick={() => {
                setPosSettingsCollapsed(inPosSettings && !posSettingsCollapsed);
                if (!inPosSettings) setSection(id);
              }}>
                <Icon size={16} aria-hidden="true" /><span>{title}</span>{taxPending>0&&<b aria-label="طلبات اعتماد معلقة">{taxPending}</b>}
                <ChevronDown size={14} aria-hidden="true" className={`${styles.chevron} ${posSettingsExpanded ? styles.expanded : ""}`} />
              </button>
              <div id="aldeem-pos-settings-options" className={styles.submenu} hidden={!posSettingsExpanded}>
                {posSettingPages.filter(previewShows).map(item => <button key={item.id} type="button" className={`${styles.subItem} ${section === item.id ? styles.subActive : ""}`} aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}><span>{item.title}</span>{item.id==="pos-setting-tax-approvals"&&taxPending>0&&<b aria-label="طلبات بانتظار الاعتماد">{taxPending}</b>}</button>)}
              </div>
            </div>
          ) : <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedInventory ? styles.groupSelected : ""}`} onClick={() => setInventoryOpen((open) => !open)} aria-expanded={inventoryOpen} aria-controls="aldeem-inventory-menu" hidden={previewHides(inventorySections)}>
          <Package size={19} strokeWidth={1.6} aria-hidden="true" /><span>المخزون</span><ChevronDown size={15} className={`${styles.chevron} ${inventoryOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-inventory-menu" className={styles.submenu} hidden={!inventoryOpen}>
          {inventorySections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={id === "inventory-warehouses" ? () => void directory.read().catch(() => {}) : undefined} onFocus={id === "inventory-warehouses" ? () => void directory.read().catch(() => {}) : undefined} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedProducer ? styles.groupSelected : ""}`} onClick={() => setProducersOpen((open) => !open)} aria-expanded={producersOpen} aria-controls="aldeem-producers-menu" hidden={previewHides(producerSections)}>
          <UsersRound size={19} strokeWidth={1.6} aria-hidden="true" /><span>الأسر المنتجة</span><ChevronDown size={15} className={`${styles.chevron} ${producersOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-producers-menu" className={styles.submenu} hidden={!producersOpen}>
          {producerSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedFranchise ? styles.groupSelected : ""}`} onClick={() => setFranchiseOpen((open) => !open)} aria-expanded={franchiseOpen} aria-controls="aldeem-franchise-menu" hidden={previewHides(franchiseSections)}>
          <Store size={19} strokeWidth={1.6} aria-hidden="true" /><span>الفرنشايز</span><ChevronDown size={15} className={`${styles.chevron} ${franchiseOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-franchise-menu" className={styles.submenu} hidden={!franchiseOpen}>
          {franchiseSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedWorkshop ? styles.groupSelected : ""}`} onClick={() => setWorkshopOpen((open) => !open)} aria-expanded={workshopOpen} aria-controls="aldeem-workshop-menu" hidden={previewHides(workshopSections)}>
          <Factory size={19} strokeWidth={1.6} aria-hidden="true" /><span>المعمل</span>{workshopTotal > 0 && !workshopOpen && <b style={groupBadge} aria-label="طلبات معمل بانتظارك">{workshopTotal}</b>}<ChevronDown size={15} className={`${styles.chevron} ${workshopOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-workshop-menu" className={styles.submenu} hidden={!workshopOpen}>
          {workshopSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span>{workshopBadge(id) > 0 && <b aria-label={id === "workshop-deliveries" ? "طلبات بانتظار تأكيد استلامك" : id === "workshop-courier" ? "طلبات بانتظار توصيلك" : "طلبات بانتظار قبولك أو إرسالك"}>{workshopBadge(id)}</b>}</button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedCustomer ? styles.groupSelected : ""}`} onClick={() => setCustomersOpen((open) => !open)} aria-expanded={customersOpen} aria-controls="aldeem-customers-menu" hidden={previewHides(customerSections)}>
          <UsersRound size={19} strokeWidth={1.6} aria-hidden="true" /><span>العملاء</span><ChevronDown size={15} className={`${styles.chevron} ${customersOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-customers-menu" className={styles.submenu} hidden={!customersOpen}>
          {customerSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        {enabledFeatures.includes("loyalty") && loyaltyLinks.length > 0 && <>
          <button type="button" className={`${styles.navItem} ${loyaltyPage ? styles.groupSelected : ""}`} onClick={() => setLoyaltyOpen(open => !open)} aria-expanded={loyaltyOpen} aria-controls="aldeem-loyalty-menu" hidden={!!previewAllowed}>
            <Star size={19} strokeWidth={1.6} aria-hidden="true" /><span>نقاط الولاء والاختام</span><ChevronDown size={15} className={`${styles.chevron} ${loyaltyOpen ? styles.expanded : ""}`} aria-hidden="true" />
          </button>
          <div id="aldeem-loyalty-menu" className={styles.submenu} hidden={!loyaltyOpen}>
            {loyaltyLinks.map(({ href, title }) => <Link prefetch={false} key={href} href={href} onClick={() => setNavOpen(false)} className={`${styles.subItem} ${pathname === href ? styles.subActive : ""}`} aria-current={pathname === href ? "page" : undefined}><span>{title}</span></Link>)}
          </div>
        </>}
        <button type="button" className={`${styles.navItem} ${selectedManufacturing ? styles.groupSelected : ""}`} onClick={() => setManufacturingOpen((open) => !open)} aria-expanded={manufacturingOpen} aria-controls="aldeem-manufacturing-menu" hidden={previewHides(manufacturingSections)}>
          <Factory size={19} strokeWidth={1.6} aria-hidden="true" /><span>المصنع</span><ChevronDown size={15} className={`${styles.chevron} ${manufacturingOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-manufacturing-menu" className={styles.submenu} hidden={!manufacturingOpen}>
          {manufacturingSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedDesign ? styles.groupSelected : ""}`} onClick={() => setDesignOpen((open) => !open)} aria-expanded={designOpen} aria-controls="aldeem-design-menu" hidden={previewHides(designSections)}>
          <Palette size={19} strokeWidth={1.6} aria-hidden="true" /><span>التصميم والطباعة</span><ChevronDown size={15} className={`${styles.chevron} ${designOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-design-menu" className={styles.submenu} hidden={!designOpen}>
          {designSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedFinance ? styles.groupSelected : ""}`} onClick={() => setFinanceOpen((open) => !open)} aria-expanded={financeOpen} aria-controls="aldeem-finance-menu" hidden={previewHides(financeSections)}>
          <Wallet size={19} strokeWidth={1.6} aria-hidden="true" /><span>المالية</span><ChevronDown size={15} className={`${styles.chevron} ${financeOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-finance-menu" className={styles.submenu} hidden={!financeOpen}>
          {financeSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onPointerEnter={() => warmPanel(id)} onFocus={() => warmPanel(id)} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedEmployee ? styles.groupSelected : ""}`} onClick={() => setEmployeesOpen((open) => !open)} aria-expanded={employeesOpen} aria-controls="aldeem-employees-menu" hidden={previewHides(employeeSections)}>
          <UsersRound size={19} strokeWidth={1.6} aria-hidden="true" /><span>الموظفين</span><ChevronDown size={15} className={`${styles.chevron} ${employeesOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-employees-menu" className={styles.submenu} hidden={!employeesOpen}>
          {employeeSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedBranch ? styles.groupSelected : ""}`} onClick={() => setBranchesOpen((open) => !open)} aria-expanded={branchesOpen} aria-controls="aldeem-branches-menu" hidden={previewHides(branchSections)}>
          <Store size={19} strokeWidth={1.6} aria-hidden="true" /><span>الفروع</span><ChevronDown size={15} className={`${styles.chevron} ${branchesOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-branches-menu" className={styles.submenu} hidden={!branchesOpen}>
          {branchSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
        <button type="button" className={`${styles.navItem} ${selectedSettings ? styles.groupSelected : ""}`} onClick={() => setSettingsOpen((open) => !open)} aria-expanded={settingsOpen} aria-controls="aldeem-settings-menu" hidden={previewHides(settingsSections)}>
          <Settings size={19} strokeWidth={1.6} aria-hidden="true" /><span>الإعدادات</span><ChevronDown size={15} className={`${styles.chevron} ${settingsOpen ? styles.expanded : ""}`} aria-hidden="true" />
        </button>
        <div id="aldeem-settings-menu" className={styles.submenu} hidden={!settingsOpen}>
          {settingsSections.filter(previewShows).map(({ id, title, icon: Icon }) => <button key={id} type="button" className={`${styles.subItem} ${section === id ? styles.subActive : ""}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{title}</span></button>)}
        </div>
      </nav>
      <footer className={styles.footer}>
        {/* A cashier opens his other pages here from his section chooser and goes back to it from this button */}
        {employee?.role === "cashier" && <button type="button" style={{ marginBottom: 8, color: "var(--aldeem-primary)" }} onClick={() => window.location.assign("/finance/khayal-aldeem/pos")}><LayoutGrid size={17} aria-hidden="true" />العودة لأقسامي</button>}
        {employee ? <button type="button" onClick={() => { void logoutFinanceAction().finally(() => window.location.replace("/finance/khayal-aldeem/login?access=employee")); }}><LogOut size={17} aria-hidden="true" />تسجيل الخروج</button> : maintenance ? <button type="button" onClick={exitMaintenance} disabled={pending}><LogOut size={17} aria-hidden="true" />{pending ? "جار إنهاء الصيانة" : "إنهاء وضع الصيانة"}</button> : <form action={logoutAction}><LogoutButton /></form>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.platformSignature}>
          <span>يعمل بواسطة</span>
          <Image src="/brand/barndaksa-logo-brown.png" alt="برندة" width={80} height={43} />
        </div>
      </footer>
    </aside>
    <AldeemCapabilityProvider value={capability}>
    <main id="aldeem-overview" className={`${styles.canvas} ${!loyaltyPage && posSettingPage ? styles.blankPosPage : ""}`} tabIndex={-1} aria-label={loyaltyPage ? "نقاط الولاء والاختام" : posSettingPage?.title ?? selectedPage?.title ?? "نظرة عامة"}>
      {preview && !employee && <EmployeePreviewBanner preview={preview} />}
      {previewAllowed && !loyaltyPage && !previewAllowed.has(sectionKey(section)) ? <EmployeePreviewBlocked preview={preview ?? { id: employee!.employee.id, name: hrName(employee!.employee), role: employee!.role, loginActive: true, allowed: previewAllowed }} onOpen={openPage} /> : loyaltyPage ? children : <>
      {section==="pos-setting-tax-approvals"&&<TaxApprovalQueue demo={false} onCount={setTaxPending} onExit={() => setSection("pos-main-settings")} />}
      {section === "pos-setting-sellers" && <SellerDefinitions onOpenBindings={() => setSection("pos-setting-counter-sellers")} onExit={() => setSection("pos-main-settings")} />}
      {section === "pos-setting-counters" && <CounterDefinitions onExit={() => setSection("pos-main-settings")} />}
      {linked && <section key={section} className={counterStyles.page}>
        {linked !== "messages" && <header className={counterStyles.header}><div><span>إعدادات نقاط البيع الرئيسية</span><h1>{posSettingPage?.title}</h1></div><button type="button" onClick={() => setSection("pos-main-settings")}>رجوع للإعدادات</button></header>}
        {linked === "directories" ? <AccountPosDirectorySettings section={section} />
          : linked === "messages" ? <AldeemMessageSettings demo={false} onExit={() => setSection("pos-main-settings")} />
          : linked === "promotions" ? <AccountPromotionSettings section={section} />
          : linked === "customers" ? <AldeemCustomers />
          : <AccountPosOperations section={section} go={id => setSection(id as Section)} />}
      </section>}
      {selectedPage && !heroSection && <header className={styles.pageHeader}><button type="button" className={styles.pageBack} onClick={goBack} aria-label="رجوع إلى الصفحة السابقة"><ArrowRight size={15} aria-hidden="true" />رجوع</button><h1>{selectedPage.title}</h1></header>}
      {section === "pos-main-settings" && <AldeemPosSettingsHub pages={posSettingPages.filter(previewShows)} taxPending={taxPending} onOpen={id => setSection(id as Section)} />}
      {section === "system-sections" && <SystemSectionSettings onOpen={value => setSection(value)} />}
      {staffPending ? <AldeemEmployeePendingPage title={selectedPage?.title ?? "صفحة"} /> : section === "overview" ? (employee ? <><AldeemEmployeeHome self={employee} onOpen={openPage} />{pageActions?.overview?.includes("view") && <AldeemRealOverview onNavigate={value => openPage(value)} />}</> : preview ? <PreviewHome name={preview.name} allowed={preview.allowed} onOpen={openPage} /> : <AldeemRealOverview onNavigate={value => setSection(value as Section)} />) : section === "inventory-transfers" ? <AldeemTransfersWorkspace key={section} /> : section === "suppliers-directory" ? <AldeemSuppliersWorkspace key={section} /> : section === "discounts-management" ? <AldeemDiscountsWorkspace key={section} /> : isAldeemPeopleSection(section) ? <AldeemPeopleSection key={section} section={section} /> : isPackSection(section) ? <PackagingWorkspace key={section} section={section} directory={directory} /> : section === "inventory-disposal-orders" ? <AldeemDisposalOrders key={section} directory={directory} /> : section === "finance-treasuries" ? <AldeemOperationalPresentation key={section} section={section} /> : ALDEEM_OPERATIONAL_SECTIONS[section] && <AldeemOperationalWorkspace key={section} section={section} costCenters={costCenters} />}
      {!staffPending && <>
      {section === "producer-receiving" ? <AldeemFamilyReceiving /> : selectedProducer && <AldeemFamiliesWorkspace key={section} section={section as FamilySection} />}
      {section === "manufacturing-food-safety" && <AldeemFoodSafety />}
      {section === "design-product-images" && <AldeemProductImages />}
      {section === "design-print-labels" && <AldeemLabelPrinting />}
      {selectedManufacturing && section !== "manufacturing-food-safety" && <AldeemManufacturing key={section} initialTab={section === "manufacturing-quality-reports" ? "report" : section === "manufacturing-batches" ? "trace" : section === "manufacturing-operations" || section === "manufacturing-monitor" ? "production" : "quality"} />}
      {section === "workshop-courier" && <AldeemCourierBoard />}
      {selectedWorkshop && section !== "workshop-courier" && <AldeemTransfersWorkspace key={section} scope="workshop" view={section === "workshop-product-order" ? "order" : section === "workshop-branch-requests" ? "requests" : "deliveries"} legacy={<AldeemWorkshop section={section} />} />}
      {selectedFranchise && <AldeemFranchiseWorkspace key={section} section={section} />}
      {section === "customer-points" && <AldeemCustomerPoints />}
      {section === "customer-points" && <AldeemFranchisePointsTrail key={section} />}
      {section === "franchise-settlements" && <PointsTrailToggle />}
      {(customersVisited || section === "customer-management") && <div hidden={section !== "customer-management"}><AldeemCustomers /></div>}
      {section === "customer-balances" && <AldeemCustomerBalances />}
      {(salesVisited || section === "sales-invoices") && <div hidden={section !== "sales-invoices"}><AldeemSalesInvoices /></div>}
      {(quotesVisited || section === "sales-quotes") && <div hidden={section !== "sales-quotes"}><AldeemSalesQuotes /></div>}
      {(returnsVisited || section === "sales-returns") && <div hidden={section !== "sales-returns"}><AldeemSalesReturns /></div>}
      {mountedPosSection && <div hidden={!currentPosSection}><AldeemPosManagement section={mountedPosSection} /></div>}
      {(purchasesVisited["purchase-invoices"] || section === "purchase-invoices") && <div hidden={section !== "purchase-invoices"}><AldeemPurchases kind="invoice" /></div>}
      {(purchasesVisited["purchase-requests"] || section === "purchase-requests") && <div hidden={section !== "purchase-requests"}><AldeemPurchases kind="request" /></div>}
      {(purchasesVisited["purchase-orders"] || section === "purchase-orders") && <div hidden={section !== "purchase-orders"}><AldeemPurchases kind="order" /></div>}
      {(purchasesVisited["purchase-returns"] || section === "purchase-returns") && <div hidden={section !== "purchase-returns"}><AldeemPurchaseReturns /></div>}
      </>}
      </>}
    </main>
    </AldeemCapabilityProvider>
  </div>;
}

const groupBadge = { marginInlineStart: "auto", minWidth: 22, padding: "1px 7px", borderRadius: 999, background: "var(--aldeem-primary)", color: "#fff", fontSize: 11, textAlign: "center" } as const;

/** «الدخول بالنيابة» on the overview: the pages opened for the employee, as his own home lists them */
function PreviewHome({ name, allowed, onOpen }: { name: string; allowed: Set<string>; onOpen: (section: string) => void }) {
  const groups = ALDEEM_SIDEBAR_CATALOG.map(group => ({ ...group, children: group.children.filter(child => child.id !== "overview" && allowed.has(child.id)) })).filter(group => group.children.length);
  return <div className={peopleStyles.page} dir="rtl">
    <h2 className={peopleStyles.homeHeading}>صفحات {name}</h2>
    {groups.length ? <div className={peopleStyles.homeGrid}>{groups.map(group => <article key={group.id} className={peopleStyles.homeCard}>
      <div className={peopleStyles.homeCardHead}><div><h3>{group.title}</h3><p>{group.children.length.toLocaleString("ar-SA")} صفحة</p></div></div>
      <div className={peopleStyles.homeLinks}>{group.children.map(child => <button key={child.id} type="button" className={peopleStyles.homeLink} onClick={() => onOpen(child.id)}><span>{child.title}</span></button>)}</div>
    </article>)}</div>
      : <div className={peopleStyles.empty}><h2>لم تُفتح له صفحات بعد</h2><p>حدد صفحاته من زر الصلاحيات في ملفه</p></div>}
  </div>;
}

// The points trail reads a period of the whole ledger: on the settlements page it loads only when asked for
function PointsTrailToggle() {
  const [open, setOpen] = useState(false);
  return open ? <AldeemFranchisePointsTrail /> : <div className={styles.trailToggle}><button type="button" onClick={() => setOpen(true)}>عرض تتبع النقاط بين الفروع</button></div>;
}
