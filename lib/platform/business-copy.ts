import type { BusinessCategoryId } from "@/lib/platform/business-categories";

export type BusinessKind = "cafe" | "restaurant" | "butcher" | "barbershop" | "events" | "gifts" | "clothing" | "retail" | "car_wash" | "spa" | "other";

export function resolveBusinessKind(
  category?: string | null
): BusinessKind {
  if (category === "car_washes") return "car_wash";
  if (category === "massage_centers") return "spa";
  if (category === "other") return "other";
  if (category === "hair_salons") return "barbershop";
  if (category === "clothing_stores") return "clothing";
  if (category === "retail_stores" || category === "pharmacies") return "retail";
  if (category === "gifts_flowers") return "gifts";
  if (category === "butcher_shops") return "butcher";
  if (category === "restaurants" || category === "restaurant") {
    return "restaurant";
  }

  if (category === "events_conferences" || category === "events") {
    return "events";
  }

  return "cafe";
}

export function isRestaurantCategory(category?: string | null) {
  return resolveBusinessKind(category) === "restaurant";
}

export function isEventsCategory(category?: string | null) {
  return resolveBusinessKind(category) === "events";
}

export type BusinessCopy = {
  kind: BusinessKind;
  categoryId: BusinessCategoryId;
  brandNoun: string;
  casualNoun: string;
  pageNoun: string;
  itemSingular: string;
  itemPlural: string;
  menuSearchPlaceholder: string;
  freeRewardName: string;
  loyaltyUnitSingular: string;
  loyaltyUnitPlural: string;
  loyaltyUnitLit: string;
};

const cafeCopy: BusinessCopy = {
  kind: "cafe",
  categoryId: "cafes_coffee",
  brandNoun: "مقهى",
  casualNoun: "كوفي",
  pageNoun: "صفحة الكوفي",
  itemSingular: "مشروب",
  itemPlural: "مشروبات",
  menuSearchPlaceholder: "ابحث عن مشروب أو منتج",
  freeRewardName: "كوب مجاني",
  loyaltyUnitSingular: "كوب",
  loyaltyUnitPlural: "أكواب",
  loyaltyUnitLit: "أكواب مضيئة",
};

const restaurantCopy: BusinessCopy = {
  kind: "restaurant",
  categoryId: "restaurants",
  brandNoun: "مطعم",
  casualNoun: "مطعم",
  pageNoun: "صفحة المطعم",
  itemSingular: "طبق",
  itemPlural: "أطباق",
  menuSearchPlaceholder: "ابحث عن طبق أو منتج",
  freeRewardName: "وجبة مجانية",
  loyaltyUnitSingular: "طبق",
  loyaltyUnitPlural: "أطباق",
  loyaltyUnitLit: "أطباق مضيئة",
};

const butcherCopy: BusinessCopy = {
  kind: "butcher",
  categoryId: "butcher_shops",
  brandNoun: "ملحمة",
  casualNoun: "ملحمة",
  pageNoun: "صفحة الملحمة",
  itemSingular: "منتج",
  itemPlural: "منتجات",
  menuSearchPlaceholder: "ابحث عن لحم أو منتج",
  freeRewardName: "مكافأة خاصة",
  loyaltyUnitSingular: "ختم",
  loyaltyUnitPlural: "أختام",
  loyaltyUnitLit: "أختام مكتملة",
};

const barbershopCopy: BusinessCopy = {
  kind: "barbershop",
  categoryId: "hair_salons",
  brandNoun: "صالون حلاقة",
  casualNoun: "صالون",
  pageNoun: "صفحة الصالون",
  itemSingular: "خدمة",
  itemPlural: "خدمات",
  menuSearchPlaceholder: "ابحث عن خدمة أو منتج",
  freeRewardName: "خدمة مجانية",
  loyaltyUnitSingular: "زيارة",
  loyaltyUnitPlural: "زيارات",
  loyaltyUnitLit: "زيارات مضيئة",
};

const eventsCopy: BusinessCopy = {
  kind: "events",
  categoryId: "events_conferences",
  brandNoun: "فعالية",
  casualNoun: "فعالية",
  pageNoun: "صفحة الفعالية",
  itemSingular: "تذكرة",
  itemPlural: "تذاكر",
  menuSearchPlaceholder: "ابحث عن تذكرة أو باقة",
  freeRewardName: "تذكرة مجانية",
  loyaltyUnitSingular: "زيارة",
  loyaltyUnitPlural: "زيارات",
  loyaltyUnitLit: "زيارات مضيئة",
};

export function getBusinessCopy(category?: string | null): BusinessCopy {
  const kind = resolveBusinessKind(category);
  if (kind === "spa") return {
    kind, categoryId: "massage_centers", brandNoun: "مركز مساج وعناية شخصية", casualNoun: "مركز", pageNoun: "صفحة المركز",
    itemSingular: "خدمة", itemPlural: "الخدمات", menuSearchPlaceholder: "ابحث عن خدمة",
    freeRewardName: "جلسة مجانية", loyaltyUnitSingular: "زيارة", loyaltyUnitPlural: "زيارات", loyaltyUnitLit: "زيارات مضيئة",
  };
  if (kind === "car_wash" || kind === "other") {
    const wash = kind === "car_wash";
    return {
      kind, categoryId: wash ? "car_washes" : "other",
      brandNoun: wash ? "مغسلة سيارات" : "علامة تجارية", casualNoun: wash ? "مغسلة" : "علامة",
      pageNoun: wash ? "صفحة المغسلة" : "صفحة العلامة",
      itemSingular: wash ? "خدمة" : "منتج أو خدمة", itemPlural: wash ? "الخدمات" : "المنتجات والخدمات",
      menuSearchPlaceholder: wash ? "ابحث عن خدمة" : "ابحث عن منتج أو خدمة",
      freeRewardName: "مكافأة خاصة", loyaltyUnitSingular: "ختم", loyaltyUnitPlural: "أختام", loyaltyUnitLit: "أختام مكتملة",
    };
  }
  if (kind === "restaurant") return restaurantCopy;
  if (kind === "butcher") return butcherCopy;
  if (kind === "barbershop") return barbershopCopy;
  if (kind === "events") return eventsCopy;
  if (kind === "clothing" || kind === "retail") return {
    kind, categoryId: kind === "retail" ? "retail_stores" : "clothing_stores", brandNoun: "متجر", casualNoun: "متجر", pageNoun: "صفحة المتجر",
    itemSingular: "منتج", itemPlural: "المنتجات", menuSearchPlaceholder: "ابحث عن منتج",
    freeRewardName: "مكافأة خاصة", loyaltyUnitSingular: "ختم", loyaltyUnitPlural: "أختام", loyaltyUnitLit: "أختام مكتملة",
  };
  if (kind === "gifts") return {
    kind: "gifts", categoryId: "gifts_flowers", brandNoun: "متجر", casualNoun: "متجر", pageNoun: "صفحة المتجر",
    itemSingular: "منتج أو خدمة", itemPlural: "المنتجات والخدمات", menuSearchPlaceholder: "ابحث عن منتج أو خدمة",
    freeRewardName: "مكافأة خاصة", loyaltyUnitSingular: "ختم", loyaltyUnitPlural: "أختام", loyaltyUnitLit: "أختام مكتملة",
  };
  return cafeCopy;
}
