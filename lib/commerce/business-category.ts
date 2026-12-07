/** Categories supported by the shared catalog, orders and financial settlement. */
export function isCommerceBusinessCategory(category: string | null | undefined) {
  return category === "gifts_flowers" || category === "clothing_stores" || category === "retail_stores" || category === "pharmacies";
}

/** User's word of 2026-12-07: a pharmacy's page is an online store, never a menu */
export function isPharmacy(category: string | null | undefined) {
  return category === "pharmacies";
}
