import {
  getAllPlatformFeatures,
  type BrandFeatureOverride,
  getDashboardSidebarFeatures,
  getPackageAssignableFeatures,
} from "@/lib/platform/feature-access";
import type { PlatformFeatureCode } from "@/lib/platform/feature-registry";

export type PlatformFeature = PlatformFeatureCode;

export type PlanDurationUnit = "day" | "month" | "year";

export type PlatformPlan = {
  id: string;
  name: string;
  priceMonthly: number;
  offerEnabled: boolean;
  annualDiscountPercent?: number;
  offerPrice?: number;
  offerLabel?: string | null;
  offerEndsAt?: string | null;
  durationOptions?: number[];
  durationUnit: PlanDurationUnit;
  durationCount: number;
  description: string;
  active: boolean;
  isDefault: boolean;
  isUpgradeBundle?: boolean;
  features: PlatformFeature[];
  /** Sections of the integrated system this package includes; null or missing means every section */
  erpModules?: string[] | null;
  categoryId?: string;
  maxOrdersMonthly?: number | null;
  maxProductsMonthly?: number | null;
  maxBranches?: number | null;
  trialDays?: number | null;
  freeAfterTrial?: boolean;
};

export type PlatformCafe = {
  ownerUserId?: string;
  signupPending?: boolean;
  phoneCountry?: import("@/lib/auth/brand-phone").BrandPhoneCountry;
  id: string;
  slug: string;
  name: string;
  nameEn?: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  ownerDelivery?: import("@/lib/platform/brand-onboarding").BrandOwnerDelivery;
  trialAwaitingDelivery?: boolean;
  ownerLoginEmail?: string;
  passwordAccessNote?: string;
  maintenanceAccountNumber?: string;
  businessCategory?: string;
  businessCategoryLabel?: string;
  logoUrl?: string;
  logoAssetId?: string;
  description?: string;
  instagram?: string;
  whatsapp?: string;
  whatsappSender?: import("@/lib/whatsapp/admin-sender-summary").AdminWhatsAppSummary;
  taxNumber?: string;
  commercialRegister?: string;
  maroofCertificate?: string;
  planId: string;
  planName?: string;
  planIds?: string[];
  activePlanIds?: string[];
  planNames?: string[];
  subscriptionRevision?: string | null;
  subscriptionExpiryMixed?: boolean;
  planExpiresAt?: string | null;
  planExpiresAtExact?: string | null;
  subscriptionId?: string | null;
  subscriptionUpdatedAt?: string | null;
  subscriptionExpiryEditable?: boolean;
  planStartedAt?: string | null;
  planRemainingDays?: number | null;
  hasActivePlan?: boolean;
  subscriptionStatus?: string;
  cancellation?: import("@/lib/account/cancellation").BrandCancellation;
  status: "نشط" | "موقوف" | "ملغى بطلب المستخدم";
  totalRevenue: number;
  totalOrders: number;
  customersCount: number;
  productsCount?: number;
  offersCount?: number;
  branchesCount?: number;
  experienceSubmissionsCount?: number;
  experienceRewardsCount?: number;
  loyaltyCardsCount?: number;
  loyaltyStampsCount?: number;
  supportTicketsCount?: number;
  subscriptionsCount?: number;
  renewalsCount?: number;
  createdAt: string;
  publicUrl?: string;
  customDomain?: string;
  customDomainStatus?: "غير مربوط" | "بانتظار التحقق" | "مربوط";
  purchasedDomain?: string;
  purchasedDomainStatus?: "غير مربوط" | "بانتظار التحقق" | "مربوط";
  purchasedDomainCreatedAt?: string;
  purchasedDomainConnectedAt?: string;
  featureOverrides?: BrandFeatureOverride[];
};

export type PlatformCustomer = {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  cafeId: string;
  cafeName: string;
  status: "نشط" | "موقوف";
  totalSpent: number;
  loyaltyPoints: number;
  createdAt: string;
};

export type PlatformOperation = {
  id: string;
  cafeId: string;
  cafeName: string;
  customerName?: string;
  type:
    | "طلب"
    | "دفع"
    | "تقييم"
    | "تسجيل علامة"
    | "تغيير باقة"
    | "شراء دومين"
    | "ربط دومين";
  title: string;
  amount?: number;
  status: string;
  createdAt: string;
};

export const dashboardPlatformFeatures = getDashboardSidebarFeatures().map((feature) => ({
  id: feature.id,
  title: feature.titleAr,
  href: feature.route,
}));

export const allPlatformFeatures = getAllPlatformFeatures().map((feature) => ({
  id: feature.id,
  title: feature.titleAr,
  category: feature.category,
  route: feature.route,
  status: feature.status,
  packageAssignable: feature.packageAssignable,
}));

export const packageAssignablePlatformFeatures = getPackageAssignableFeatures().map((feature) => ({
  id: feature.id,
  title: feature.titleAr,
  category: feature.category,
  route: feature.route,
  status: feature.status,
  packageAssignable: feature.packageAssignable,
}));

export const mockPlatformPlans: PlatformPlan[] = [];
export const mockPlatformCafes: PlatformCafe[] = [];
export const mockPlatformCustomers: PlatformCustomer[] = [];
export const mockPlatformOperations: PlatformOperation[] = [];

export const mockPlatformOptions = {
  allowCafeSignup: true,
  requireCafeApproval: true,
  platformCommissionPercent: 3,
  supportEmail: "support@barndaksa.com",
  defaultPlanId: "starter",
};
