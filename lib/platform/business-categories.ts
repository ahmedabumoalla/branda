export type BusinessCategoryId =
  | "cafes_coffee"
  | "restaurants"
  | "butcher_shops"
  | "car_washes"
  | "other"
  | "massage_centers"
  | "beauty_centers"
  | "hair_salons"
  | "gifts_flowers"
  | "clinics_health_centers"
  | "gyms_fitness"
  | "retail_stores"
  | "pharmacies"
  | "clothing_stores"
  | "furniture"
  | "events_conferences";

export const AVAILABLE_BUSINESS_CATEGORY_IDS = ["cafes_coffee", "restaurants", "butcher_shops", "hair_salons", "gifts_flowers", "retail_stores", "pharmacies", "car_washes", "massage_centers"] as const;
export const SELF_SIGNUP_CATEGORIES = [...AVAILABLE_BUSINESS_CATEGORY_IDS, "other"] as const;

export const BUSINESS_CATEGORIES: {
  id: BusinessCategoryId;
  label: string;
  available: boolean;
  dashboardPath: string | null;
  icon: string;
}[] = [
  { id: "cafes_coffee", label: "مقاهي وكوفيهات", available: true, dashboardPath: "/dashboard", icon: "Coffee" },
  { id: "restaurants", label: "مطاعم", available: true, dashboardPath: "/dashboard", icon: "Utensils" },
  { id: "butcher_shops", label: "ملحمة", available: true, dashboardPath: "/dashboard", icon: "Beef" },
  { id: "car_washes", label: "مغاسل سيارات", available: true, dashboardPath: "/dashboard", icon: "Car" },
  { id: "massage_centers", label: "مراكز المساج والعناية الشخصية", available: true, dashboardPath: "/dashboard", icon: "Sparkles" },
  { id: "beauty_centers", label: "مراكز تجميل", available: false, dashboardPath: null, icon: "Scissors" },
  { id: "hair_salons", label: "صالونات الحلاقة الرجالية", available: true, dashboardPath: "/dashboard", icon: "Scissors" },
  { id: "gifts_flowers", label: "متاجر الهدايا والورود", available: true, dashboardPath: "/dashboard", icon: "Flower2" },
  { id: "clinics_health_centers", label: "العيادات والمراكز الصحية", available: false, dashboardPath: null, icon: "HeartPulse" },
  { id: "gyms_fitness", label: "صالات الرياضة واللياقة البدنية", available: false, dashboardPath: null, icon: "Dumbbell" },
  { id: "retail_stores", label: "متاجر البيع بالتجزئة والجملة والتصنيع", available: true, dashboardPath: "/dashboard", icon: "ShoppingBag" },
  // User's word of 2026-12-07: pharmacies, run as an online store and never called a menu
  { id: "pharmacies", label: "صيدليات", available: true, dashboardPath: "/dashboard", icon: "ShoppingBag" },
  { id: "clothing_stores", label: "متاجر الملابس", available: false, dashboardPath: null, icon: "Shirt" },
  { id: "furniture", label: "المفروشات", available: false, dashboardPath: null, icon: "Armchair" },
  { id: "events_conferences", label: "الفعاليات والمؤتمرات", available: false, dashboardPath: "/dashboard", icon: "CalendarDays" },
];

export function getDashboardPathForCategory(category: string | null | undefined) {
  return BUSINESS_CATEGORIES.find((item) => item.id === category)?.dashboardPath ?? "/dashboard";
}
