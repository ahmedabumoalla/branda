import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Menu photos live in the private menu-products bucket: the coupon pages show them through signed links, one hour
 * long, the same way the menu pages do (2026-12-06)
 */
export async function couponProductImages(cafeId: string, productIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(productIds)].filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 200);
  const images = new Map<string, string>();
  if (!ids.length) return images;
  const db = createAdminClient();
  const { data } = await db.from("menu_products").select("id,image_url,image_storage_path").eq("cafe_id", cafeId).in("id", ids);
  const rows = (data ?? []) as { id: string; image_url: string | null; image_storage_path: string | null }[];
  const paths = rows.map(row => row.image_storage_path).filter((path): path is string => Boolean(path && path.startsWith(`${cafeId}/`)));
  const signed = paths.length ? await db.storage.from("menu-products").createSignedUrls([...new Set(paths)], 3600) : { data: [] };
  const byPath = new Map((signed.data ?? []).filter(item => !item.error && item.signedUrl).map(item => [item.path, item.signedUrl]));
  for (const row of rows) {
    const url = (row.image_storage_path && byPath.get(row.image_storage_path)) || row.image_url;
    if (url) images.set(row.id, url);
  }
  return images;
}
