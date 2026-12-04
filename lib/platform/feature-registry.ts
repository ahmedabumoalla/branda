export type PlatformFeatureCategory =
  | "core"
  | "commerce"
  | "operations"
  | "growth"
  | "experience"
  | "settings"
  | "finance";

export type PlatformFeatureRiskLevel =
  | "safe"
  | "business"
  | "financial"
  | "compliance"
  | "integration";

export type PlatformFeatureStatus = "active" | "preview" | "coming_soon" | "hidden";

export type PlatformFeaturePlanLevel = "starter" | "basic" | "pro" | "growth" | "enterprise";

export type PlatformFeatureDefinition = {
  id:
    | "home"
    | "menu"
    | "orders"

    | "offers"
    | "marketing_campaigns"
    | "loyalty"
    | "cashier"
    | "finance"
    | "pager"
    | "customers"
    | "reports"
    | "settings"
    | "theme"
    | "domains"
    | "branches"

    | "experience_reviews"
    | "subscription"
    | "growth_os"
    | "customer_segments"
    | "in_store_table_wars"
    | "ai_menu_engineer";
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  category: PlatformFeatureCategory;
  route: string;
  dashboardPath?: string | null;
  sidebarLabel?: string;
  sidebarGroup?: string;
  showInSidebarWhenEnabled?: boolean;
  sidebarVisible: boolean;
  brandNavigation?: boolean;
  packageAssignable: boolean;
  /** Configuration in the admin plan editor only; never grants customer access. */
  adminPackageOnly?: boolean;
  /** Separately sold services require explicit inclusion, even in legacy all packages. */
  explicitPackageOnly?: boolean;
  defaultEnabled: boolean;
  requiredPlanLevel?: PlatformFeaturePlanLevel;
  iconKey?: string;
  riskLevel: PlatformFeatureRiskLevel;
  status: PlatformFeatureStatus;
  sortOrder: number;
  dependencies?: PlatformFeatureDefinition["id"][];
};

export type PlatformFeatureId = PlatformFeatureDefinition["id"];
export type PlatformFeatureCode = "all" | PlatformFeatureId;

export const platformFeatureRegistry: readonly PlatformFeatureDefinition[] = [
  {
    id: "finance",
    titleAr: "برندة المالية",
    titleEn: "Branda Finance",
    descriptionAr: "المبيعات وكاشير مستقل بالصور والمشتريات والموردون والعملاء والأصناف والمخزون والخزينة والورديات والعهد وأرصدة البنوك والنقدية ونقاط البيع والموظفين والتقارير المحاسبية",
    category: "finance",
    route: "/dashboard/finance",
    sidebarVisible: true,
    brandNavigation: true,
    packageAssignable: true,
    explicitPackageOnly: true,
    defaultEnabled: false,
    iconKey: "WalletCards",
    riskLevel: "financial",
    status: "active",
    sortOrder: 95,
  },
  {
    id: "marketing_campaigns",
    titleAr: "الحملات التسويقية",
    titleEn: "Marketing Campaigns",
    descriptionAr: "حملات واتساب من رقم العلامة التجارية",
    category: "growth",
    route: "/dashboard/campaigns",
    sidebarVisible: true,
    brandNavigation: true,
    packageAssignable: true,
    defaultEnabled: false,
    iconKey: "Megaphone",
    riskLevel: "integration",
    status: "active",
    sortOrder: 75,
  },
  {
    id: "pager",
    brandNavigation: true,
    titleAr: "نظام البيجر",
    titleEn: "Digital Pager",
    descriptionAr: "استدعاء العملاء عبر واتساب ومتابعة الاستلام وتقييم الخدمة",
    category: "operations",
    route: "/dashboard/pager",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    iconKey: "BellRing",
    riskLevel: "integration",
    status: "active",
    sortOrder: 85,
  },
  {
    id: "home",
    titleAr: "لوحة التحكم",
    titleEn: "Dashboard",
    descriptionAr: "الواجهة الرئيسية لصاحب العلامة وملخص التشغيل",
    category: "core",
    route: "/dashboard",
    sidebarVisible: true,
    packageAssignable: false,
    defaultEnabled: true,
    iconKey: "Home",
    riskLevel: "safe",
    status: "active",
    sortOrder: 10,
  },
  {
    id: "menu",
    brandNavigation: true,
    sidebarLabel: "المنيو والمنتجات",
    titleAr: "المنيو / المنتجات",
    titleEn: "Menu and Products",
    descriptionAr: "إدارة المنتجات والتصنيفات والأسعار المعروضة للعملاء",
    category: "commerce",
    route: "/dashboard/menu",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "starter",
    iconKey: "Package",
    riskLevel: "business",
    status: "active",
    sortOrder: 30,
  },
  {
    id: "orders",
    titleAr: "الطلبات",
    titleEn: "Orders",
    descriptionAr: "استقبال وإدارة طلبات العملاء من الفرع الإلكتروني",
    category: "commerce",
    route: "/dashboard/orders",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "starter",
    iconKey: "ShoppingBag",
    riskLevel: "business",
    status: "active",
    sortOrder: 40,
    dependencies: ["menu"],
  },
  {
    id: "offers",
    brandNavigation: true,
    titleAr: "العروض",
    titleEn: "Offers",
    descriptionAr: "إدارة العروض الترويجية الظاهرة للعملاء",
    category: "growth",
    route: "/dashboard/offers",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "basic",
    iconKey: "Gift",
    riskLevel: "business",
    status: "active",
    sortOrder: 60,
    dependencies: ["menu"],
  },
  {
    id: "loyalty",
    brandNavigation: true,
    titleAr: "الولاء والمكافآت",
    titleEn: "Loyalty and Rewards",
    descriptionAr: "بطاقات الولاء والمكافآت المرتبطة بتجربة العملاء",
    category: "growth",
    route: "/dashboard/loyalty",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "pro",
    iconKey: "Star",
    riskLevel: "business",
    status: "active",
    sortOrder: 70,
  },
  {
    id: "cashier",
    titleAr: "إدارة الموظفين",
    titleEn: "Cashier",
    descriptionAr: "إضافة الموظفين ودخولهم لتسجيل الأختام وصرف المكافآت حسب نوع النشاط",
    category: "operations",
    route: "/dashboard/cashier",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "basic",
    iconKey: "DoorOpen",
    riskLevel: "business",
    status: "active",
    sortOrder: 80,
  },
  {
    id: "branches",
    brandNavigation: true,
    titleAr: "الفروع",
    titleEn: "Branches",
    descriptionAr: "إدارة الفروع ومعلوماتها المرتبطة بالعلامة",
    category: "operations",
    route: "/dashboard/branches",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "basic",
    iconKey: "MapPin",
    riskLevel: "business",
    status: "active",
    sortOrder: 90,
  },
  {
    id: "customers",
    titleAr: "العملاء",
    titleEn: "Customers",
    descriptionAr: "عرض عملاء العلامة وسجلهم التشغيلي",
    category: "experience",
    route: "/dashboard/customers",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "basic",
    iconKey: "Users",
    riskLevel: "business",
    status: "active",
    sortOrder: 100,
  },
  {
    id: "reports",
    titleAr: "التقارير",
    titleEn: "Reports",
    descriptionAr: "تقارير مختصرة عن النشاط والطلبات والولاء",
    category: "operations",
    route: "/dashboard/reports",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "pro",
    iconKey: "BarChart3",
    riskLevel: "business",
    status: "active",
    sortOrder: 110,
  },
  {
    id: "experience_reviews",
    titleAr: "مراجعة توثيق التجارب",
    titleEn: "Experience Reviews",
    descriptionAr: "توثيقات التجارب والمكافآت المرتبطة بها",
    category: "experience",
    route: "/dashboard/experience-reviews",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "pro",
    iconKey: "BadgeCheck",
    riskLevel: "business",
    status: "active",
    sortOrder: 140,
  },
  {
    id: "settings",
    brandNavigation: true,
    sidebarLabel: "إعدادات البراند",
    titleAr: "الإعدادات",
    titleEn: "Settings",
    descriptionAr: "إعدادات العلامة الأساسية وبيانات التواصل",
    category: "settings",
    route: "/dashboard/settings",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    iconKey: "Settings",
    riskLevel: "business",
    status: "active",
    sortOrder: 160,
  },
  {
    id: "theme",
    titleAr: "الثيم",
    titleEn: "Theme",
    descriptionAr: "تخصيص هوية وثيم الفرع الإلكتروني",
    category: "settings",
    route: "/dashboard/theme",
    sidebarVisible: true,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "basic",
    iconKey: "Palette",
    riskLevel: "business",
    status: "active",
    sortOrder: 170,
  },
  {
    id: "domains",
    titleAr: "الدومين",
    titleEn: "Domains",
    descriptionAr: "ربط وإدارة الدومينات من إعدادات العلامة",
    category: "settings",
    route: "/dashboard/settings",
    sidebarVisible: false,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "pro",
    iconKey: "Globe",
    riskLevel: "integration",
    status: "active",
    sortOrder: 180,
  },
  {
    id: "subscription",
    titleAr: "الاشتراك والباقات",
    titleEn: "Subscription and Plans",
    descriptionAr: "إدارة اشتراك العلامة والباقات المتاحة",
    category: "settings",
    route: "/dashboard/subscription",
    sidebarVisible: true,
    packageAssignable: false,
    defaultEnabled: true,
    iconKey: "CreditCard",
    riskLevel: "financial",
    status: "active",
    sortOrder: 190,
  },
  {
    id: "growth_os",
    titleAr: "مركز النمو",
    titleEn: "Growth OS",
    descriptionAr: "توصيات ومؤشرات تساعد العلامة على زيادة المبيعات",
    category: "growth",
    route: "",
    dashboardPath: "/dashboard/growth",
    sidebarGroup: "ميزات مفعلة",
    showInSidebarWhenEnabled: true,
    sidebarVisible: false,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "enterprise",
    iconKey: "Sparkles",
    riskLevel: "business",
    status: "preview",
    sortOrder: 210,
  },
  {
    id: "customer_segments",
    titleAr: "شرائح العملاء",
    titleEn: "Customer Segments",
    descriptionAr: "تقسيم العملاء حسب النشاط والتكرار والولاء",
    category: "experience",
    route: "",
    dashboardPath: "/dashboard/customer-segments",
    sidebarGroup: "ميزات مفعلة",
    showInSidebarWhenEnabled: true,
    sidebarVisible: false,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "growth",
    iconKey: "UsersRound",
    riskLevel: "business",
    status: "preview",
    sortOrder: 220,
  },
  {
    id: "in_store_table_wars",
    titleAr: "ألعاب العلامة التجارية",
    titleEn: "Table Wars",
    descriptionAr: "ألعاب تفاعلية داخل الفرع تزيد تفاعل العملاء أثناء الانتظار تبدأ بلعبة حرب الطاولات",
    category: "experience",
    route: "",
    dashboardPath: "/dashboard/table-wars",
    sidebarGroup: "ميزات مفعلة",
    showInSidebarWhenEnabled: true,
    sidebarVisible: false,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "growth",
    iconKey: "Swords",
    riskLevel: "business",
    status: "preview",
    sortOrder: 305,
  },
  {
    id: "ai_menu_engineer",
    titleAr: "AI Menu Engineer",
    titleEn: "AI Menu Engineer",
    descriptionAr: "توصيات ذكية للمنيو والأسعار والحملات",
    category: "growth",
    route: "",
    dashboardPath: "/dashboard/ai-menu-engineer",
    sidebarGroup: "ميزات مفعلة",
    showInSidebarWhenEnabled: true,
    sidebarVisible: false,
    packageAssignable: true,
    defaultEnabled: false,
    requiredPlanLevel: "enterprise",
    iconKey: "Bot",
    riskLevel: "business",
    status: "preview",
    sortOrder: 310,
    dependencies: ["menu"],
  },
];

export const platformFeatureIds = platformFeatureRegistry.map((feature) => feature.id);

export const platformPlanFeatureDefaults = {
  free: ["menu"],
  launch: ["menu", "orders", "branches", "theme"],
  starter: ["menu", "orders", "branches", "theme"],
  basic: ["menu", "orders", "offers", "cashier", "branches", "theme"],
  growth: [
    "menu",
    "orders",
    "offers",
    "loyalty",
    "cashier",
    "customers",
    "branches",
    "experience_reviews",
    "theme",
    "customer_segments",
  ],
  professional: [
    "menu",
    "orders",
    "offers",
    "loyalty",
    "cashier",
    "customers",
    "reports",
    "branches",
    "experience_reviews",
    "theme",
    "domains",
    "growth_os",
    "ai_menu_engineer",
  ],
  pro: [
    "menu",
    "orders",
    "offers",
    "loyalty",
    "cashier",
    "customers",
    "reports",
    "branches",
    "experience_reviews",
    "theme",
    "domains",
    "growth_os",
    "ai_menu_engineer",
  ],
  experimental: [
    "growth_os",
    "ai_menu_engineer",
  ],
} satisfies Record<string, readonly PlatformFeatureId[]>;

export function getPlatformFeatureDefinition(featureId: string) {
  return platformFeatureRegistry.find((feature) => feature.id === featureId);
}
