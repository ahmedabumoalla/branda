import { z } from "zod";
import { getBrandCurrency } from "@/lib/data/brand-currency";
import { withMenuProductPriceMode } from "@/lib/menu/product-price-mode";
import { isLorcaPortfolio } from "@/lib/lorca/profile";
import { isCommerceBusinessCategory } from "@/lib/commerce/business-category";
import { butcherProductDetailsSchema, type ButcherProductDetails } from "@/lib/menu/butcher-products";
import { commerceDetailsSchema, type CommerceDetails } from "@/lib/commerce/product-details";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOwnerCafeContext, getPublicCafeBySlugAdmin } from "@/lib/data/cafes";
import { clearServerMemoryCache } from "@/lib/performance/server-memory-cache";
import { isOwnedMenuAsset } from "@/lib/menu/standalone-menu";
import { resolveBranchMenuSource } from "@/lib/menu/branch-source";
import {
  mapDbCategoryToRecord,
  mapDbProductToMenuProduct,
  type DbMenuCategory,
  type DbMenuProduct,
} from "@/lib/data/mappers";
import type { MenuCategoryRecord } from "@/lib/mock/menu-categories";
import type { EventTicketSettings, MenuProduct } from "@/lib/mock/menu";
import type {
  PublicCategorySummary,
  PublicProductSummary,
  PublicPromoSummary,
} from "@/lib/cafe/public-product-summary";

function invalidatePublicMenuSurfaces(slug: string) {
  const normalizedSlug = slug.trim().toLowerCase();

  clearServerMemoryCache(`public-menu:${normalizedSlug}`);
  clearServerMemoryCache(`public-products:${normalizedSlug}`);
  clearServerMemoryCache(`public-product:${normalizedSlug}`);
  clearServerMemoryCache(`public-product-catalog-summary:${normalizedSlug}`);
  clearServerMemoryCache(`public-cafe-fast:${normalizedSlug}`);
  revalidatePath("/dashboard/menu");
  revalidatePath(`/menu/${normalizedSlug}`);
  revalidatePath(`/c/${normalizedSlug}`);
  revalidatePath(`/c/${normalizedSlug}/products/latest`);
  revalidatePath(`/c/${normalizedSlug}/products/popular`);
  revalidatePath(`/c/${normalizedSlug}/products/offers`);
}

type DbEventTicketSetting = {
  product_id: string;
  event_start_at: string | null;
  event_end_at: string | null;
  venue_name: string | null;
  gate_name: string | null;
  capacity: number | null;
  ticket_type: string | null;
  ticket_valid_from: string | null;
  ticket_valid_until: string | null;
  max_per_customer: number | null;
  checkin_policy: "single_use" | "multi_use" | null;
};

function mapEventTicketSetting(row: DbEventTicketSetting): EventTicketSettings {
  return {
    eventStartAt: row.event_start_at,
    eventEndAt: row.event_end_at,
    venueName: row.venue_name,
    gateName: row.gate_name,
    capacity: row.capacity == null ? null : Number(row.capacity),
    ticketType: row.ticket_type,
    ticketValidFrom: row.ticket_valid_from,
    ticketValidUntil: row.ticket_valid_until,
    maxPerCustomer: row.max_per_customer == null ? null : Number(row.max_per_customer),
    checkinPolicy: row.checkin_policy ?? "single_use",
  };
}

async function attachEventTicketSettings(
  supabase: Awaited<ReturnType<typeof createClient>> | ReturnType<typeof createAdminClient>,
  cafeId: string,
  products: MenuProduct[]
) {
  if (!products.length) return products;

  const productIds = products.map((product) => product.id);
  const { data, error } = await supabase
    .from("event_ticket_settings")
    .select("*")
    .eq("cafe_id", cafeId)
    .in("product_id", productIds);

  if (error) {
    if (error.code === "42P01") return products;
    throw error;
  }

  const settingsByProductId = new Map(
    ((data ?? []) as DbEventTicketSetting[]).map((row) => [
      row.product_id,
      mapEventTicketSetting(row),
    ])
  );

  return products.map((product) => ({
    ...product,
    eventTicketSettings: settingsByProductId.get(product.id) ?? product.eventTicketSettings ?? null,
  }));
}

type DbPublicProductSummary = {
  id: string;
  category_id: string | null;
  legacy_category: string | null;
  name: string;
  image_url: string | null;
  image_storage_path: string | null;
  price: number;
  available: boolean;
  promo: unknown;
};

function publicPromoSummary(value: unknown): PublicPromoSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const promo = value as Record<string, unknown>;
  if (
    typeof promo.kind !== "string" ||
    typeof promo.startDate !== "string" ||
    typeof promo.endDate !== "string"
  ) {
    return null;
  }
  return {
    kind: promo.kind as PublicPromoSummary["kind"],
    discountMode:
      promo.discountMode === "percent" || promo.discountMode === "fixed_price"
        ? promo.discountMode
        : undefined,
    discountPercent:
      typeof promo.discountPercent === "number"
        ? promo.discountPercent
        : undefined,
    discountedPrice:
      typeof promo.discountedPrice === "number"
        ? promo.discountedPrice
        : undefined,
    customText:
      typeof promo.customText === "string" ? promo.customText : undefined,
    startDate: promo.startDate,
    endDate: promo.endDate,
  };
}

async function publicPrimaryBranchFilter(supabase: ReturnType<typeof createAdminClient>, cafeId: string) {
  const { data, error } = await supabase.from("branches").select("id,active,menu_slug,uses_brand_menu,is_brand_menu_root,deleted_at").eq("cafe_id", cafeId)
    .eq("is_brand_menu_root", true);
  if (error) throw error;
  const source = resolveBranchMenuSource(data ?? [], null, true);
  // An inactive/deleted root must not expose a hidden unbranched catalogue.
  if (!source) return "id.is.null";
  return source.sourceBranchId ? `branch_id.eq.${source.sourceBranchId}` : "branch_id.is.null";
}

export async function getPublicProductCatalogSummaryBySlug(slug: string) {
  const cafe = await getPublicCafeBySlugAdmin(slug);
  if (!cafe) return null;
  const supabase = createAdminClient();
  const branchFilter = await publicPrimaryBranchFilter(supabase, cafe.id);
  const [{ data: categories, error: categoryError }, { data: products, error: productError }] =
    await Promise.all([
      supabase
        .from("menu_categories")
        .select("id,name,sort_order,visible")
        .eq("cafe_id", cafe.id).or(branchFilter)
        .eq("visible", true)
        .is("deleted_at", null)
        .order("sort_order"),
      supabase
        .from("menu_products")
        .select(
          "id,category_id,legacy_category,name,image_url,image_storage_path,price,available,promo",
        )
        .eq("cafe_id", cafe.id).or(branchFilter)
        .eq("available", true)
        .is("deleted_at", null)
        .order("sort_order"),
    ]);

  if (categoryError) throw categoryError;
  if (productError) throw productError;

  const categorySummaries = (categories ?? []).map(
    (category): PublicCategorySummary => ({
      id: String(category.id),
      name: String(category.name),
      sortOrder: Number(category.sort_order ?? 0),
      visible: true,
    }),
  );
  const categoryNames = new Map(
    categorySummaries.map((category) => [category.id, category.name]),
  );
  const productSummaries = ((products ?? []) as DbPublicProductSummary[]).map(
    (product): PublicProductSummary => ({
      id: product.id,
      name: product.name,
      price: Number(product.price),
      available: product.available,
      categoryId: product.category_id ?? undefined,
      category:
        (product.category_id
          ? categoryNames.get(product.category_id)
          : undefined) ??
        product.legacy_category ??
        "غير مصنف",
      imageAssetId: product.image_storage_path ?? undefined,
      imageDataUrl: product.image_url,
      promo: publicPromoSummary(product.promo),
    }),
  );

  return {
    products: productSummaries,
    categories: categorySummaries,
    totalCount: productSummaries.length,
  };
}

export async function getPublicMenuBySlug(slug: string) {
  const cafe = await getPublicCafeBySlugAdmin(slug);
  if (!cafe) return { categories: [] as MenuCategoryRecord[], products: [] as MenuProduct[] };

  const supabase = createAdminClient();
  const branchFilter = await publicPrimaryBranchFilter(supabase, cafe.id);

  const [{ data: categories }, { data: products }] = await Promise.all([
    supabase
      .from("menu_categories")
      .select("*")
      .eq("cafe_id", cafe.id).or(branchFilter)
      .eq("visible", true)
      .is("deleted_at", null)
      .order("sort_order"),
    supabase
      .from("menu_products")
      .select("*")
      .eq("cafe_id", cafe.id).or(branchFilter)
      .eq("available", true)
      .is("deleted_at", null)
      .order("sort_order"),
  ]);

  const categoryRows = (categories ?? []) as DbMenuCategory[];
  const categoryMap = new Map(categoryRows.map((c) => [c.id, c.name]));

  const mappedProducts = ((products ?? []) as DbMenuProduct[]).map((p) =>
    mapDbProductToMenuProduct(p, p.category_id ? categoryMap.get(p.category_id) : undefined)
  );

  return {
    categories: categoryRows.map((c) => mapDbCategoryToRecord(slug, c)),
    products: await attachEventTicketSettings(supabase, cafe.id, mappedProducts),
  };
}

export async function getOwnerMenu(branchId?: string | null) {
  const cafe = await requireOwnerCafeContext("menu");
  const supabase = await createClient();

  if (branchId) {
    if (branchId !== "main") z.string().uuid().parse(branchId);
    const { data, error } = await supabase.from("branches").select("id,active,menu_slug,uses_brand_menu,is_brand_menu_root,deleted_at").eq("cafe_id", cafe.id);
    if (error) throw error;
    const source = resolveBranchMenuSource(data ?? [], branchId === "main" ? null : branchId);
    if (!source) throw new Error("الفرع أو المنيو الأساسي غير متاح");
    branchId = source.sourceBranchId;
  }
  const categoryQuery = supabase.from("menu_categories").select("*").eq("cafe_id", cafe.id).is("deleted_at", null).order("sort_order");
  const productQuery = supabase.from("menu_products").select("*").eq("cafe_id", cafe.id).is("deleted_at", null).order("sort_order");
  const [{ data: categories, error: categoryError }, { data: products, error: productError }, currency] = await Promise.all([
    branchId === undefined ? categoryQuery : branchId ? categoryQuery.eq("branch_id", branchId) : categoryQuery.is("branch_id", null),
    branchId === undefined ? productQuery : branchId ? productQuery.eq("branch_id", branchId) : productQuery.is("branch_id", null),
    getBrandCurrency(cafe.id),
  ]);
  if (categoryError) throw categoryError;
  if (productError) throw productError;

  const categoryRows = (categories ?? []) as DbMenuCategory[];
  const categoryMap = new Map(categoryRows.map((c) => [c.id, c.name]));

  const mappedProducts = ((products ?? []) as DbMenuProduct[]).map((p) =>
    mapDbProductToMenuProduct(p, p.category_id ? categoryMap.get(p.category_id) : undefined)
  );

  // This owner/maintenance context is authorized before signing tenant media
  const paths = [...new Set(mappedProducts.flatMap(product => [product.imageAssetId,
    ...(product.imageGallery ?? []).map(image => image.imageAssetId)]))]
    .filter((path): path is string => Boolean(path && isOwnedMenuAsset(path, cafe.id)));
  if (paths.length) {
    const { data: signed, error: imageError } = await createAdminClient().storage.from("menu-products").createSignedUrls(paths, 600);
    if (imageError) throw new Error("تعذر تحميل صور المنتجات حاول تحديث الصفحة");
    const urls = new Map((signed ?? []).filter(item => item.path && item.signedUrl && !item.error).map(item => [item.path, item.signedUrl]));
    for (const product of mappedProducts) {
      if (product.imageAssetId && urls.has(product.imageAssetId)) product.imageDataUrl = urls.get(product.imageAssetId)!;
      product.imageGallery = (product.imageGallery ?? []).map(image => ({ ...image, imageDataUrl: image.imageAssetId && urls.get(image.imageAssetId) || image.imageDataUrl }));
    }
  }

  return {
    cafe,
    currencyCode: currency.currencyCode,
    currencyLabel: currency.currencyLabel,
    categories: categoryRows.map((c) => mapDbCategoryToRecord(cafe.slug, c)),
    products: await attachEventTicketSettings(supabase, cafe.id, mappedProducts),
  };
}

const productGalleryItemSchema = z.object({
  type: z.enum(["image", "video"]).optional(),
  assetId: z.string().optional(),
  imageAssetId: z.string().optional(),
  videoAssetId: z.string().optional(),
  imageDataUrl: z.string().optional().nullable(),
  url: z.string().optional().nullable(),
  alt: z.string().optional(),
  mimeType: z.string().optional(),
});

// Legacy imports use PostgreSQL UUIDs without RFC version/variant bits
// Keep canonical hex validation while preserving existing catalogue identities
const menuRecordId = z.guid();

const productSchema = z.object({
  branchId: z.string().uuid().optional().nullable(),
  id: menuRecordId.optional(),
  name: z.string().min(1),
  categoryId: menuRecordId.optional().nullable(),
  category: z.string().optional(),
  description: z.string().optional().default(""),
  price: z.number().finite().min(0),
  priceMode: z.enum(["fixed", "cashier"]).optional(),
  priceOptions: z.array(z.number().finite().min(0)).max(10).optional(),
  butcherDetails: butcherProductDetailsSchema.optional(),
  calories: z.number().optional().nullable(),
  loyaltyPoints: z.number().int().min(0),
  catalogKind: z.enum(["product", "service"]).optional(),
  commerceDetails: commerceDetailsSchema.optional(),
  expectedCommerceDetails: z.record(z.string(), z.unknown()).refine(value => JSON.stringify(value).length <= 200_000).optional(),
  preparationTimeMinutes: z.number().optional().nullable(),
  redeemableWithPoints: z.boolean(),
  redemptionPoints: z.number().optional().nullable(),
  availableForPickup: z.boolean(),
  pickupLeadTimeMinutes: z.number().optional().nullable(),
  ingredients: z.array(z.string()),
  available: z.boolean(),
  imageVariant: z.string(),
  imageStoragePath: z.string().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  imageGallery: z.array(productGalleryItemSchema).optional().default([]),
  videoStoragePath: z.string().optional().nullable(),
  media: z.array(z.object({
    type: z.enum(["image", "video"]),
    primary: z.boolean().optional(),
    assetId: z.string().optional(),
    url: z.string().optional().nullable(),
    alt: z.string().optional(),
    mimeType: z.string().optional(),
  })).optional().default([]),
  promo: z.object({
    kind: z.enum(["خصم", "منتج مجاني مع الطلب", "عرض مخصص"]),
    discountMode: z.enum(["percent", "fixed_price"]).optional(),
    discountPercent: z.number().min(0).max(100).optional(),
    discountedPrice: z.number().min(0).optional(),
    freeProductId: menuRecordId.optional(),
    customText: z.string().optional(),
    startDate: z.string().refine((value) => Number.isFinite(Date.parse(value))),
    endDate: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  }).optional().nullable(),
  eventTicketSettings: z.object({
    eventStartAt: z.string().optional().nullable(),
    eventEndAt: z.string().optional().nullable(),
    venueName: z.string().optional().nullable(),
    gateName: z.string().optional().nullable(),
    capacity: z.number().int().nonnegative().optional().nullable(),
    ticketType: z.string().optional().nullable(),
    ticketValidFrom: z.string().optional().nullable(),
    ticketValidUntil: z.string().optional().nullable(),
    maxPerCustomer: z.number().int().positive().optional().nullable(),
    checkinPolicy: z.enum(["single_use", "multi_use"]).optional().default("single_use"),
  }).optional().nullable(),
}).superRefine((product, context) => {
  if (product.priceOptions?.length && new Set([product.price, ...product.priceOptions]).size > 10) context.addIssue({ code: "custom", path: ["priceOptions"], message: "الحد الأقصى عشرة أسعار للصنف" });
  const promo = product.promo;
  if (!promo) return;
  const invalid = Date.parse(promo.endDate) < Date.parse(promo.startDate)
    || (promo.kind === "خصم" && (promo.discountMode === "fixed_price"
      ? promo.discountedPrice == null || promo.discountedPrice >= product.price
      : !promo.discountPercent))
    || (promo.kind === "منتج مجاني مع الطلب" && !promo.freeProductId);
  if (invalid) context.addIssue({ code: "custom", path: ["promo"], message: "تحقق من سعر العرض وتواريخه والمنتج المرتبط" });
});

type MenuProductPayload = {
  price_options?: number[];
  butcher_details?: ButcherProductDetails;
  branch_id?: string | null;
  cafe_id: string;
  category_id: string | null;
  legacy_category: string | null;
  name: string;
  description: string;
  price: number;
  calories: number | null;
  loyalty_points: number;
  catalog_kind: "product" | "service";
  commerce_details?: CommerceDetails | Record<string, unknown>;
  preparation_time_minutes: number | null;
  redeemable_with_points: boolean;
  redemption_points: number | null;
  available_for_pickup: boolean;
  pickup_lead_minutes: number | null;
  ingredients: string[];
  available: boolean;
  image_variant: string;
  image_storage_path: string | null;
  image_url: string | null;
  image_gallery: NonNullable<MenuProduct["imageGallery"]>;
  gallery_storage_paths: string[];
  video_storage_path: string | null;
  media: NonNullable<MenuProduct["media"]>;
  promo: unknown;
};

function persistableUrl(value?: string | null) {
  if (!value) return null;
  return value.startsWith("http://") || value.startsWith("https://") ? value : null;
}

function normalizeProductImageGallery(
  gallery: z.infer<typeof productGalleryItemSchema>[]
): NonNullable<MenuProduct["imageGallery"]> {
  return gallery
    .map((item) => {
      const assetId = item.assetId?.trim() || undefined;
      const imageAssetId = item.imageAssetId?.trim() || undefined;
      const videoAssetId = item.videoAssetId?.trim() || undefined;
      const type: "image" | "video" =
        item.type === "video" || videoAssetId ? "video" : "image";

      if (type === "video") {
        const videoPath = videoAssetId ?? assetId;
        return {
          type,
          assetId: videoPath,
          videoAssetId: videoPath,
          imageDataUrl: null,
          alt: item.alt?.trim() || undefined,
          mimeType: item.mimeType?.trim() || undefined,
        };
      }

      const imagePath = imageAssetId ?? assetId;
      return {
        type,
        assetId: imagePath,
        imageAssetId: imagePath,
        imageDataUrl: persistableUrl(item.imageDataUrl ?? item.url),
        alt: item.alt?.trim() || undefined,
      };
    })
    .filter((item) => item.imageAssetId || item.videoAssetId || item.imageDataUrl);
}

function normalizeProductMedia(
  media: NonNullable<z.infer<typeof productSchema>["media"]>
): NonNullable<MenuProduct["media"]> {
  return media
    .map((item) => ({
      type: item.type,
      primary: item.primary === true,
      assetId: item.assetId?.trim() || undefined,
      url: persistableUrl(item.url),
      alt: item.alt?.trim() || undefined,
      mimeType: item.mimeType?.trim() || undefined,
    }))
    .filter((item) => item.assetId || item.url);
}

function mergeProductGalleryItems(
  gallery: NonNullable<MenuProduct["imageGallery"]>
): NonNullable<MenuProduct["imageGallery"]> {
  const seen = new Set<string>();
  return gallery.filter((item) => {
    const key = item.videoAssetId
      ? `video:${item.videoAssetId}`
      : item.imageAssetId
        ? `image:${item.imageAssetId}`
        : item.imageDataUrl
          ? `image-url:${item.imageDataUrl}`
          : "";
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function galleryStoragePaths(gallery: NonNullable<MenuProduct["imageGallery"]>) {
  return gallery
    .map((item) => item.imageAssetId?.trim() || item.assetId?.trim())
    .filter((path): path is string => Boolean(path));
}

function nullIfBlank(value?: string | null) {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}

async function upsertEventTicketSettings(
  supabase: Awaited<ReturnType<typeof createClient>>,
  cafeId: string,
  productId: string,
  settings: EventTicketSettings | null | undefined
) {
  const payload = {
    product_id: productId,
    cafe_id: cafeId,
    event_start_at: nullIfBlank(settings?.eventStartAt),
    event_end_at: nullIfBlank(settings?.eventEndAt),
    venue_name: nullIfBlank(settings?.venueName),
    gate_name: nullIfBlank(settings?.gateName),
    capacity: settings?.capacity ?? null,
    ticket_type: nullIfBlank(settings?.ticketType) ?? "general_admission",
    ticket_valid_from: nullIfBlank(settings?.ticketValidFrom),
    ticket_valid_until: nullIfBlank(settings?.ticketValidUntil),
    max_per_customer: settings?.maxPerCustomer ?? null,
    checkin_policy: settings?.checkinPolicy ?? "single_use",
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase
    .from("event_ticket_settings")
    .upsert(payload, { onConflict: "product_id" });

  if (error) throw error;
}

async function assertMenuWriteSource(supabase: Awaited<ReturnType<typeof createClient>>, cafeId: string, table: "menu_products" | "menu_categories", recordId?: string, targetBranchId?: string | null) {
  const branchIds = new Set<string>();
  if (targetBranchId) branchIds.add(targetBranchId);
  if (recordId) {
    const { data, error } = await supabase.from(table).select("branch_id").eq("cafe_id", cafeId).eq("id", recordId).maybeSingle();
    if (error) throw error;
    if (data?.branch_id) branchIds.add(String(data.branch_id));
  }
  if (!branchIds.size) return;
  const { data, error } = await supabase.from("branches").select("id,uses_brand_menu").eq("cafe_id", cafeId).in("id", [...branchIds]).is("deleted_at", null);
  if (error) throw error;
  if ((data ?? []).length !== branchIds.size) throw new Error("الفرع غير متاح لهذا الحساب");
  if (data?.some(branch => branch.uses_brand_menu)) throw new Error("هذا الفرع يعتمد المنيو الأساسي عدل المنيو الأساسي أو فعّل منيو مستقل للفرع");
}

export async function upsertMenuProduct(input: z.infer<typeof productSchema>) {
  const parsed = productSchema.parse(input);
  const cafe = await requireOwnerCafeContext("menu");
  if (parsed.priceMode !== undefined && cafe.slug !== "mind-hospital") {
    throw new Error("طريقة تسعير الكاشير متاحة لمنتجات MND المستشفى فقط");
  }
  if (parsed.butcherDetails && cafe.businessCategory !== "butcher_shops") {
    throw new Error("مواصفات اللحوم متاحة لحساب الملحمة فقط");
  }
  const supabase = await createClient();
  await assertMenuWriteSource(supabase, cafe.id, "menu_products", parsed.id, parsed.branchId);
  let hospitalPreviousDetails: Record<string, unknown> | null | undefined;
  if (parsed.priceMode !== undefined && parsed.id) {
    const { data: existingPrice, error: priceError } = await supabase.from("menu_products")
      .select("commerce_details").eq("id", parsed.id).eq("cafe_id", cafe.id).is("deleted_at", null).maybeSingle();
    if (priceError) throw priceError;
    if (existingPrice) hospitalPreviousDetails = existingPrice.commerce_details as Record<string, unknown> | null;
  }
  if (cafe.businessCategory === "butcher_shops" && !parsed.butcherDetails) {
    if (!parsed.id) throw new Error("حدد نوع اللحم ووحدات البيع وأسعارها");
    const { data: existing, error: existingError } = await supabase.from("menu_products")
      .select("id").eq("id", parsed.id).eq("cafe_id", cafe.id).is("deleted_at", null).maybeSingle();
    if (existingError) throw existingError;
    if (!existing) throw new Error("حدد نوع اللحم ووحدات البيع وأسعارها");
  }
  const imageGallery = normalizeProductImageGallery(parsed.imageGallery ?? []);
  const requestedVideoStoragePath = parsed.videoStoragePath?.trim() || undefined;
  const media = normalizeProductMedia([
    ...parsed.media,
    ...(requestedVideoStoragePath && !parsed.media.some((item) => item.type === "video" && item.assetId === requestedVideoStoragePath)
      ? [{ type: "video" as const, assetId: requestedVideoStoragePath }]
      : []),
  ]);
  const videoStoragePath =
    requestedVideoStoragePath ??
    media.find((item) => item.type === "video" && item.assetId)?.assetId ??
    null;
  const productGallery = mergeProductGalleryItems([
    ...imageGallery,
    ...media
      .filter((item) => item.type === "image")
      .map((item) => ({
        type: "image" as const,
        assetId: item.assetId,
        imageAssetId: item.assetId,
        imageDataUrl: item.url ?? null,
        alt: item.alt,
      })),
  ]);

  const payload: MenuProductPayload = {
    ...(parsed.branchId !== undefined ? { branch_id: parsed.branchId } : {}),
    cafe_id: cafe.id,
    category_id: parsed.categoryId ?? null,
    legacy_category: parsed.category ?? null,
    name: parsed.name,
    description: parsed.description,
    price: parsed.butcherDetails?.units[0].price ?? parsed.price,
    ...(cafe.businessCategory === "butcher_shops" && parsed.butcherDetails ? { butcher_details: parsed.butcherDetails } : {}),
    ...(parsed.priceOptions !== undefined ? { price_options: parsed.priceOptions.length ? [...new Set([parsed.price, ...parsed.priceOptions])].sort((a,b) => a-b) : [] } : {}),
    calories: parsed.calories ?? null,
    loyalty_points: 0,
    catalog_kind: isLorcaPortfolio(cafe.slug) ? "service" : cafe.businessCategory === "gifts_flowers" ? (parsed.catalogKind ?? "product") : cafe.businessCategory === "hair_salons" ? (parsed.catalogKind ?? "service") : "product",
    ...(isCommerceBusinessCategory(cafe.businessCategory) && parsed.commerceDetails !== undefined ? { commerce_details: parsed.commerceDetails } : {}),
    preparation_time_minutes: parsed.preparationTimeMinutes ?? null,
    redeemable_with_points: false,
    redemption_points: null,
    available_for_pickup: parsed.availableForPickup,
    pickup_lead_minutes: parsed.pickupLeadTimeMinutes ?? null,
    ingredients: parsed.ingredients,
    available: parsed.available,
    image_variant: parsed.imageVariant,
    image_storage_path: parsed.imageStoragePath ?? null,
    image_url: persistableUrl(parsed.imageUrl),
    image_gallery: productGallery,
    gallery_storage_paths: galleryStoragePaths(productGallery),
    video_storage_path: videoStoragePath,
    media,
    promo: parsed.promo ?? null,
  };
  if (parsed.priceMode !== undefined) {
    payload.commerce_details = withMenuProductPriceMode(hospitalPreviousDetails, parsed.priceMode);
    payload.price_options = [];
    if (parsed.priceMode === "cashier") {
      payload.price = 0;
      payload.price_options = [];
      payload.promo = null;
      payload.available_for_pickup = false;
    }
  }

  if (parsed.id) {
    let update = supabase
      .from("menu_products")
      .update(payload)
      .eq("id", parsed.id)
      .eq("cafe_id", cafe.id);
    const compareCommerce = isCommerceBusinessCategory(cafe.businessCategory) && parsed.expectedCommerceDetails !== undefined;
    if (compareCommerce) update = update.eq("commerce_details", JSON.stringify(parsed.expectedCommerceDetails));
    if (hospitalPreviousDetails !== undefined) {
      const expected = parsed.expectedCommerceDetails ?? hospitalPreviousDetails;
      update = expected === null ? update.is("commerce_details", null) : update.eq("commerce_details", JSON.stringify(expected));
    }
    const { data, error } = await update.select("*").maybeSingle();

    if (error) throw error;
    if (data) {
      if (cafe.businessCategory === "events_conferences") {
        await upsertEventTicketSettings(supabase, cafe.id, String(data.id), parsed.eventTicketSettings);
      }
      invalidatePublicMenuSurfaces(cafe.slug);
      return data as DbMenuProduct;
    }

    if (compareCommerce || hospitalPreviousDetails !== undefined) throw new Error("تغيرت بيانات المنتج أو مخزونه حدث الصفحة وأعد التعديل");
    if (cafe.businessCategory === "butcher_shops" && !parsed.butcherDetails) {
      throw new Error("تغير المنتج حدث الصفحة وأعد المحاولة");
    }

    const { data: inserted, error: insertError } = await supabase
      .from("menu_products")
      .insert({ ...payload, id: parsed.id })
      .select("*")
      .single();

    if (insertError) throw insertError;
    if (cafe.businessCategory === "events_conferences") {
      await upsertEventTicketSettings(supabase, cafe.id, String(inserted.id), parsed.eventTicketSettings);
    }
    invalidatePublicMenuSurfaces(cafe.slug);
    return inserted as DbMenuProduct;
  }

  const { data, error } = await supabase
    .from("menu_products")
    .insert(payload)
    .select("*")
    .single();

  if (error) throw error;
  if (cafe.businessCategory === "events_conferences") {
    await upsertEventTicketSettings(supabase, cafe.id, String(data.id), parsed.eventTicketSettings);
  }
  invalidatePublicMenuSurfaces(cafe.slug);
  return data as DbMenuProduct;
}

export async function softDeleteMenuProduct(productId: string) {
  const cafe = await requireOwnerCafeContext("menu");
  const supabase = await createClient();
  await assertMenuWriteSource(supabase, cafe.id, "menu_products", productId);
  const { error } = await supabase
    .from("menu_products")
    .update({ deleted_at: new Date().toISOString(), available: false })
    .eq("id", productId)
    .eq("cafe_id", cafe.id);
  if (error) throw error;
  invalidatePublicMenuSurfaces(cafe.slug);
}

const categorySchema = z.object({
  branchId: z.string().uuid().optional().nullable(),
  id: menuRecordId.optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  sortOrder: z.number().int(),
  visible: z.boolean(),
  featured: z.boolean(),
  icon: z.string().optional(),
  imageStoragePath: z.string().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
});

type MenuCategoryPayload = {
  branch_id?: string | null;
  cafe_id: string;
  name: string;
  description: string | null;
  sort_order: number;
  visible: boolean;
  featured: boolean;
  icon: string | null;
  image_storage_path: string | null;
  image_url: string | null;
};

export async function upsertMenuCategory(input: z.infer<typeof categorySchema>) {
  const parsed = categorySchema.parse(input);
  const cafe = await requireOwnerCafeContext("menu");
  const supabase = await createClient();
  await assertMenuWriteSource(supabase, cafe.id, "menu_categories", parsed.id, parsed.branchId);

  const payload: MenuCategoryPayload = {
    ...(parsed.branchId !== undefined ? { branch_id: parsed.branchId } : {}),
    cafe_id: cafe.id,
    name: parsed.name,
    description: parsed.description ?? null,
    sort_order: parsed.sortOrder,
    visible: parsed.visible,
    featured: parsed.featured,
    icon: parsed.icon ?? null,
    image_storage_path: parsed.imageStoragePath ?? null,
    image_url: parsed.imageUrl ?? null,
  };

  if (parsed.id) {
    const { data, error } = await supabase
      .from("menu_categories")
      .update(payload)
      .eq("id", parsed.id)
      .eq("cafe_id", cafe.id)
      .select("*")
      .single();
    if (error) throw error;
    const record = mapDbCategoryToRecord(cafe.slug, data as DbMenuCategory);
    invalidatePublicMenuSurfaces(cafe.slug);
    return record;
  }

  const { data, error } = await supabase
    .from("menu_categories")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw error;
  const record = mapDbCategoryToRecord(cafe.slug, data as DbMenuCategory);
  invalidatePublicMenuSurfaces(cafe.slug);
  return record;
}

export async function getPublicMenuPageBySlug(
  slug: string,
  options: { cursor?: number; limit?: number } = {},
) {
  const cafe = await getPublicCafeBySlugAdmin(slug);
  if (!cafe) return null;
  const supabase = createAdminClient();
  const branchFilter = await publicPrimaryBranchFilter(supabase, cafe.id);
  const cursor = Math.max(options.cursor ?? 0, 0);
  const limit = Math.min(Math.max(options.limit ?? 16, 1), 20);

  const [
    { data: categories, error: categoryError },
    { data: products, error: productError, count: totalCount },
  ] =
    await Promise.all([
      supabase
        .from("menu_categories")
        .select("*")
        .eq("cafe_id", cafe.id).or(branchFilter)
        .eq("visible", true)
        .is("deleted_at", null)
        .order("sort_order"),
      supabase
        .from("menu_products")
        .select("*", { count: "exact" })
        .eq("cafe_id", cafe.id).or(branchFilter)
        .eq("available", true)
        .is("deleted_at", null)
        .order("sort_order")
        .range(cursor, cursor + limit),
    ]);

  if (categoryError) throw categoryError;
  if (productError) throw productError;
  const categoryRows = (categories ?? []) as DbMenuCategory[];
  const categoryMap = new Map(categoryRows.map((category) => [category.id, category.name]));
  const hasMore = (products?.length ?? 0) > limit;
  const pageRows = ((products ?? []) as DbMenuProduct[]).slice(0, limit);
  const mappedProducts = pageRows.map((product) =>
    mapDbProductToMenuProduct(
      product,
      product.category_id ? categoryMap.get(product.category_id) : undefined,
    ),
  );

  return {
    categories: categoryRows.map((category) => mapDbCategoryToRecord(slug, category)),
    products: await attachEventTicketSettings(supabase, cafe.id, mappedProducts),
    nextCursor: hasMore ? cursor + limit : null,
    totalCount: totalCount ?? pageRows.length,
  };
}

export async function getPublicProductBySlug(slug: string, productId: string) {
  const cafe = await getPublicCafeBySlugAdmin(slug);
  if (!cafe) return null;
  const supabase = createAdminClient();
  const branchFilter = await publicPrimaryBranchFilter(supabase, cafe.id);
  const { data: product, error } = await supabase
    .from("menu_products")
    .select("*")
    .eq("id", productId)
    .eq("cafe_id", cafe.id).or(branchFilter)
    .eq("available", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!product) return null;

  let categoryName: string | undefined;
  if (product.category_id) {
    const { data: category } = await supabase
      .from("menu_categories")
      .select("name")
      .eq("id", product.category_id)
      .eq("cafe_id", cafe.id).or(branchFilter)
      .maybeSingle();
    categoryName = category?.name;
  }
  const mapped = mapDbProductToMenuProduct(product as DbMenuProduct, categoryName);
  const [withSettings] = await attachEventTicketSettings(supabase, cafe.id, [mapped]);
  return withSettings;
}

export type DeleteMenuCategoryResult =
  | { ok: true }
  | { ok: false; reason: "has_products"; linkedProducts: number }
  | { ok: false; reason: "not_found" };

export async function softDeleteMenuCategory(
  categoryId: string
): Promise<DeleteMenuCategoryResult> {
  const parsedCategoryId = menuRecordId.parse(categoryId);
  const cafe = await requireOwnerCafeContext("menu");
  const supabase = await createClient();
  await assertMenuWriteSource(supabase, cafe.id, "menu_categories", parsedCategoryId);

  const { count, error: productsError } = await supabase
    .from("menu_products")
    .select("id", { count: "exact", head: true })
    .eq("cafe_id", cafe.id)
    .eq("category_id", parsedCategoryId)
    .is("deleted_at", null);

  if (productsError) throw productsError;
  if ((count ?? 0) > 0) {
    return { ok: false, reason: "has_products", linkedProducts: count ?? 0 };
  }

  const { data, error } = await supabase
    .from("menu_categories")
    .update({ deleted_at: new Date().toISOString(), visible: false })
    .eq("id", parsedCategoryId)
    .eq("cafe_id", cafe.id)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) return { ok: false, reason: "not_found" };

  invalidatePublicMenuSurfaces(cafe.slug);
  return { ok: true };
}

export async function saveAllMenuCategories(categories: MenuCategoryRecord[]) {
  const results: MenuCategoryRecord[] = [];
  for (const cat of categories) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(cat.id);
    const saved = await upsertMenuCategory({
      branchId: cat.branchId,
      id: isUuid ? cat.id : undefined,
      name: cat.name,
      description: cat.description,
      sortOrder: cat.sortOrder,
      visible: cat.visible,
      featured: cat.featured,
      icon: cat.icon,
      imageStoragePath: cat.imageAssetId ?? null,
      imageUrl: null,
    });
    results.push(saved);
  }
  return results;
}
