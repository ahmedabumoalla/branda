import { isHospitalStore } from "@/lib/commerce/hospital-profile";
import { hasManagedSalonBookings } from "@/lib/salon/degrees";
import "server-only";
import { PASTOLA_CAFE_ID, PASTOLA_SLUG } from "@/lib/commerce/pastola-profile";
import { isCommerceBusinessCategory } from "@/lib/commerce/business-category";
import { signatureBrand } from "@/lib/menu/signature-brands";
import { salamProductPhoto, SALAM_SLUG } from "@/lib/menu/salam-juice";
import { gameOverPhoto } from "@/lib/menu/game-over-photos";
import { TRIPLE_C_SLUG } from "@/lib/loyalty/triple-c-card";
import { tripleCPhotoAlt } from "@/lib/menu/triple-c-photos";
import { karamDishPhoto, KARAM_SLUG } from "@/lib/menu/karam-photos";
import { usesDefaultSignatureMenu } from "@/lib/menu/default-signature";
import { resolveBranchMenuSource } from "@/lib/menu/branch-source";

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { getKathMenuAssets } from "@/lib/data/kath-menu-assets";
import { menuContacts } from "@/lib/menu/contacts";
import { getStandaloneHighlights } from "@/lib/data/standalone-highlights";
import { standaloneLogoVariant } from "@/lib/menu/logo-variants";
import { AWJ_ASSETS, AWJ_ID } from "@/lib/menu/awj";
import { publishedMenuLogo } from "@/lib/cafe/published-logo";
import { normalizeBrandPhone } from "@/lib/auth/brand-phone";
import { getBrandPhoneCountry } from "@/lib/data/brand-phone-country";
import { getBrandCurrency } from "@/lib/data/brand-currency";
import { isGreenApiConfigured } from "@/lib/whatsapp/green-api";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPublicCafeBySlugAdmin } from "@/lib/data/cafes";
import { getCafeFeatureCodes } from "@/lib/data/feature-entitlements";
import { featureCodesAllow } from "@/lib/platform/feature-gates";
import { mapDbProductToMenuProduct, type DbMenuProduct } from "@/lib/data/mappers";
import { primaryMediaType } from "@/lib/menu/product-media";
import { giftProductAvailable } from "@/lib/commerce/storefront-cart";
import { isOwnedMenuAsset, isStandaloneProductVisible, readMenuPriceRange, type StandaloneMenu, type StandaloneMenuProduct } from "@/lib/menu/standalone-menu";

const PRODUCT_COLUMNS = "id,cafe_id,category_id,legacy_category,name,description,price,price_options,butcher_details,catalog_kind,calories,preparation_time_minutes,ingredients,available,promo,image_url,image_storage_path,image_gallery,gallery_storage_paths,video_storage_path,media,image_variant,sort_order";
const PAGE_SIZE = 500;
const SHOWCASE_LOGO_WINDOW_MS = 20 * 60_000;

// Live public gates run before this cache. Keys include tenant and the current uploaded path.
// The logo helper's <=30-minute memory age plus this <=20-minute window stays below its 1-hour URL lifetime.
const cachedShowcaseLogo = unstable_cache(async (cafeId: string, source: string, window: number) => {
  void window;
  return publishedMenuLogo(createAdminClient(), cafeId, source);
}, ["public-menu-showcase-logo-v1"], { revalidate: 1200 });

async function readMenuProducts(admin: ReturnType<typeof createAdminClient>, cafeId: string, branchId: string | null, commerce = false) {
  const rows: DbMenuProduct[] = [];
  // Keep explicit pagination: a large published menu must never be truncated.
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const query = admin.from("menu_products").select(commerce ? `${PRODUCT_COLUMNS},commerce_details` : PRODUCT_COLUMNS)
      .eq("cafe_id", cafeId).is("deleted_at", null).order("sort_order").order("id")
      .range(offset, offset + PAGE_SIZE - 1);
    const { data, error } = await (branchId ? query.eq("branch_id", branchId) : query.is("branch_id", null));
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as DbMenuProduct[]));
    if ((data?.length ?? 0) < PAGE_SIZE) return rows;
  }
}

function safeMediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
}

/** Standalone catalog is a package service; no catalog/media work before authorization. */
export const getStandaloneMenu = cache(async (...[slug, , branchSlug]: [slug: string, showcase?: boolean, branchSlug?: string]): Promise<StandaloneMenu | null> => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) return null;
  const admin = createAdminClient();
  // Landing resolution, metadata and menu rendering share this request's lookup.
  const cafe = await getPublicCafeBySlugAdmin(slug);
  if (!cafe || !["active", "published"].includes(String(cafe.status))) return null;
  const features = await getCafeFeatureCodes(String(cafe.id));
  if (!featureCodesAllow(features, "menu")) return null;
  const isPastola = cafe.id === PASTOLA_CAFE_ID && slug === PASTOLA_SLUG;
  const defaultPresentation = usesDefaultSignatureMenu(cafe.business_category, cafe.created_at) && !signatureBrand(slug);

  if (branchSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(branchSlug)) return null;
  const { data: branchRows, error: branchError } = await admin.from("branches").select("id,name,menu_slug,is_primary,active,uses_brand_menu,is_brand_menu_root,deleted_at")
    .eq("cafe_id", cafe.id).order("sort_order").order("id");
  if (branchError) throw branchError;
  const publicBranches = (branchRows ?? []).filter(row => row.active && !row.deleted_at && row.menu_slug);
  const requestedBranch = branchSlug ? publicBranches.find(row => row.menu_slug === branchSlug) : null;
  if (branchSlug && !requestedBranch) return null;
  const source = resolveBranchMenuSource(branchRows ?? [], requestedBranch?.id ?? null, true);
  if (!source) return null;
  const chosenBranch = source.branch;
  const branchId = source.sourceBranchId;
  const sourceBranch = branchRows?.find(row => row.id === branchId);
  const hospitalMenu = isHospitalStore(slug) || (slug === "brand-8ad185ee82e3" && sourceBranch?.menu_slug === "hospital");
  const branchDto = (row: NonNullable<typeof branchRows>[number]) => ({ id: String(row.id), name: String(row.name), slug: String(row.menu_slug) });
  const categoryQuery = admin.from("menu_categories").select("id,name,description,icon").eq("cafe_id", cafe.id)
    .eq("visible", true).is("deleted_at", null).order("sort_order").order("id");

  const [categoryResult, settingsResult, rawRows, identityResult, currency] = await Promise.all([
    branchId ? categoryQuery.eq("branch_id", branchId) : categoryQuery.is("branch_id", null),
    admin.from("cafe_settings").select("logo_url,logo_storage_path,description,instagram,whatsapp").eq("cafe_id", cafe.id).maybeSingle(),
    readMenuProducts(admin, String(cafe.id), branchId, isCommerceBusinessCategory(cafe.business_category) || hospitalMenu || hasManagedSalonBookings(cafe.id)),
    defaultPresentation ? admin.from("cafe_custom_identity").select("palette,logo_storage_path,logo_url,background_storage_path,background_url").eq("cafe_id", cafe.id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    getBrandCurrency(String(cafe.id)),
  ]);
  if (categoryResult.error) throw categoryResult.error;
  if (settingsResult.error) throw settingsResult.error;
  if (identityResult.error) throw identityResult.error;
  const identity = identityResult.data;
  const categories = categoryResult.data ?? [];
  const categoryNames = new Map(categories.map((category) => [String(category.id), String(category.name)]));
  const categoryIds = new Set(categoryNames.keys());
  // Gifts retain sold-out listings; deleted products and hidden categories never expose media.
  const rows = rawRows.filter(row => isStandaloneProductVisible(row, categoryIds, isCommerceBusinessCategory(cafe.business_category)));
  const mapped = rows.map((row) => mapDbProductToMenuProduct(row, categoryNames.get(row.category_id ?? "")));
  const paths = new Set<string>();
  const tripleC = slug === TRIPLE_C_SLUG;
  for (const product of mapped) {
    for (const path of [product.imageAssetId, ...product.imageGallery!.map((item) => item.imageAssetId), ...product.media!.map((item) => item.assetId)]) {
      if (path && isOwnedMenuAsset(path, cafe.id)) paths.add(path);
    }
  }
  const settings = settingsResult.data;
  // Logo processing and product media are independent after the publication gate.
  const [signed, logoUrl, heroUrl] = await Promise.all([
    (async () => {
      const urls = new Map<string, string>();
      // Every public menu reuses stable signatures for unchanged visible images.
      // Only referenced, visible, tenant-owned assets reach this shared signing cache.
      if (paths.size) {
        const data = await getKathMenuAssets([...paths]);
        for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) urls.set(item.path, item.signedUrl);
      }
      return urls;
    })(),
    (async () => {
      const currentPath = identity?.logo_storage_path || settings?.logo_storage_path;
      if (cafe.id === AWJ_ID && currentPath === `${AWJ_ID}/identity/awj-71c6e27bfced7184.png`) return `${AWJ_ASSETS}/logo.png`;
      if (slug === "brand-58afc6014928") return "/menu-art/game-over/logo.webp";
      if (slug === KARAM_SLUG) return "/menu-art/karam/logo.webp";
      const variant = standaloneLogoVariant(cafe.id, settings?.logo_storage_path || settings?.logo_url);
      if (variant) return variant;
      let url = safeMediaUrl(identity?.logo_url) || safeMediaUrl(settings?.logo_url);
      const logoPath = identity?.logo_storage_path || settings?.logo_storage_path;
      if (logoPath && isOwnedMenuAsset(logoPath, cafe.id)) {
        url = (await cachedShowcaseLogo(String(cafe.id), logoPath, Math.floor(Date.now() / SHOWCASE_LOGO_WINDOW_MS))) || url;
      }
      if (slug === SALAM_SLUG) return url || "/menu-art/salam/logo.webp";
      if (isPastola && !logoPath && !url) return "/menu-art/pastola/logo.webp";
      return url || (defaultPresentation ? null : "/brand/barndaksa-logo-brown.png");
    })(),
    (async () => {
      const path = identity?.background_storage_path;
      if (path && isOwnedMenuAsset(path, cafe.id)) {
        const { data, error } = await admin.storage.from("cafe-backgrounds").createSignedUrl(path, 3600);
        if (error) return null;
        return data?.signedUrl || null;
      }
      return safeMediaUrl(identity?.background_url);
    })(),
  ]);
  const resolve = (path?: string, url?: string | null) => (path ? signed.get(path) : null) || safeMediaUrl(url);
  const menuImage = (path: string | undefined, url: string | null | undefined, alt: string) => ({
    url: resolve(path, url),
    alt: tripleC && path && signed.has(path) ? tripleCPhotoAlt(path, alt) : alt,
  });
  const products: StandaloneMenuProduct[] = mapped.map((product) => {
    const salamPhoto = salamProductPhoto(slug, product.id);
    const karamPhoto = karamDishPhoto(slug, product.id);
    const images = [
      menuImage(product.imageAssetId, product.imageDataUrl, product.name),
      ...product.imageGallery!.map((item) => menuImage(item.imageAssetId, item.imageDataUrl, item.alt || product.name)),
      ...product.media!.filter((item) => item.type === "image").map((item) => menuImage(item.assetId, item.url, item.alt || product.name)),
    ].filter((item): item is { url: string; alt: string } => Boolean(item.url));
    const videos = product.media!.filter((item) => item.type === "video")
      .map((item) => ({ url: resolve(item.assetId, item.url), alt: item.alt || product.name }))
      .filter((item): item is { url: string; alt: string } => Boolean(item.url));
    if (!images.length && !videos.length) {
      const illustration = gameOverPhoto(slug, product.id);
      if (illustration) images.push({ url: illustration, alt: product.name });
    }
    return {
      id: product.id, name: product.name, category: product.category, categoryId: product.categoryId,
      description: product.description, price: product.price, priceOptions: product.priceOptions, butcherDetails: product.butcherDetails, calories: product.calories,
      priceMode: hospitalMenu ? product.priceMode : undefined,
      priceRange: hospitalMenu && product.priceMode === undefined && !product.priceOptions?.length ? readMenuPriceRange(product.commerceSnapshot, product.price) : undefined,
      catalogKind: product.catalogKind,
      currencyCode: currency.currencyCode,
      commerceDetails: product.commerceDetails,
      preparationTimeMinutes: product.preparationTimeMinutes, ingredients: product.ingredients,
      available: isCommerceBusinessCategory(cafe.business_category) ? giftProductAvailable(product) : product.available, promo: product.promo,
      primaryMediaType: product.media?.some((item) => item.primary) ? primaryMediaType(product) : undefined,
      images: salamPhoto ? [{ url: salamPhoto, alt: `صورة توضيحية — ${product.name}` }] : karamPhoto ? [{ url: karamPhoto, alt: product.name }] : images.filter((item, index) => images.findIndex((other) => other.url === item.url) === index), videos,
    };
  });
  const publishedIds = new Set(products.map((product) => product.id));
  for (const product of products) {
    if (product.promo?.kind === "منتج مجاني مع الطلب" && !publishedIds.has(product.promo.freeProductId ?? "")) product.promo = null;
  }
  const offersEnabled = featureCodesAllow(features, "offers");
  const highlights = await getStandaloneHighlights(cafe.id, products, offersEnabled, branchId).catch(() => {
    // An optional promotional surface must not take down the published catalog.
    console.error("Standalone highlights unavailable");
    return { asOf: Date.now(), items: [] };
  });
  const rawPalette = identity?.palette;
  const palette = rawPalette && typeof rawPalette === "object" && !Array.isArray(rawPalette) ? Object.fromEntries(Object.entries(rawPalette).filter((entry): entry is [string, string] => typeof entry[1] === "string" && /^#[a-f\d]{6}$/i.test(entry[1]))) : {};
  let stagedCatalog: Pick<StandaloneMenu, "products" | "categories"> | null = null;
  if (process.env.NODE_ENV === "development" && isPastola && !branchRows?.length && !rawRows.length && !categories.length) {
    // Hidden or deleted records still mean the owner has already supplied a catalog.
    const [storedCategories, storedProducts] = await Promise.all([
      admin.from("menu_categories").select("id").eq("cafe_id", cafe.id).limit(1),
      admin.from("menu_products").select("id").eq("cafe_id", cafe.id).limit(1),
    ]);
    if (storedCategories.error) throw storedCategories.error;
    if (storedProducts.error) throw storedProducts.error;
    if (!storedCategories.data.length && !storedProducts.data.length) {
      stagedCatalog = (await import("@/lib/menu/pastola-catalog")).pastolaCatalog();
    }
  }
  return { ...(defaultPresentation ? { presentation: "signature" as const, appearance: { palette, heroUrl } } : {}), branch: chosenBranch ? branchDto(chosenBranch) : null, branches: publicBranches.map(branchDto), businessCategory: cafe.business_category, cafeId: cafe.id, name: cafe.name, slug: cafe.slug, logoUrl, description: settings?.description ?? null, categories, products, highlights, loyaltyEnabled: featureCodesAllow(features, "loyalty"),
    offersEnabled,
    ...(stagedCatalog ?? {}),
    currencyCode: currency.currencyCode, currencyLabel: currency.currencyLabel,
    contacts: { ...menuContacts(cafe.id, settings?.instagram), feedbackEnabled: Boolean(normalizeBrandPhone(settings?.whatsapp ?? "", await getBrandPhoneCountry(cafe.id)) && isGreenApiConfigured()) } };
});
