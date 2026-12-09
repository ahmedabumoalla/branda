import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getActiveUser } from "@/lib/auth/active-user";
import { readActiveProfileRole } from "@/lib/auth/active-profile-role";
import { createAdminClient } from "@/lib/supabase/admin";

export const managedBrandCookie = "branda_managed_brand";
export type ManagedBrand = { id: string; slug: string; name: string; businessCategory: string; logoPath?: string | null };
export type BrandManagement = { userId: string; name: string; brands: ManagedBrand[]; loyaltyLanding: boolean };

// PostgREST embeds this primary-key relationship as an object. Older versions
// may return a one-element array. Both are filtered by the authenticated user's RLS.
export function hasManagementRegistration(row: unknown): boolean {
  if (Array.isArray(row)) return row.length > 0;
  return !!row && typeof row === "object" && "user_id" in row;
}

export async function readBrandManagement(client: SupabaseClient, user: User, registered: boolean): Promise<BrandManagement | null> {
  const loyaltyLanding = user.app_metadata?.brand_management === true;
  if (!registered && !loyaltyLanding) return null;
  const { data, error } = await client.rpc("get_brand_management_dashboard");
  if (error) throw new Error("تعذر تحميل العلامات حاول مرة أخرى");
  if (!data || typeof data.name !== "string" || !Array.isArray(data.brands)) throw new Error("حساب إدارة العلامات غير متاح");
  return { userId: user.id, name: data.name, brands: data.brands, loyaltyLanding };
}

export const getBrandManagement = cache(async () => {
  const client = await createClient();
  const user = await getActiveUser(client);
  if (!user) return null;
  if (user.app_metadata?.brand_management === true) return readBrandManagement(client, user, false);
  const { data, error } = await readActiveProfileRole(client, user.id);
  if (error) throw error;
  return readBrandManagement(client, user, hasManagementRegistration(data?.brand_management_accounts));
});

export async function selectedManagedBrand(management: BrandManagement) {
  const value = (await cookies()).get(managedBrandCookie)?.value;
  return management.brands.find(brand => value === `${management.userId}:${brand.id}`) ?? null;
}

/** The path comes only from the live authorized brand list, never from a caller. */
function ownedLogoPath(brand: ManagedBrand) {
  const path = brand.logoPath;
  return path && path.startsWith(`${brand.id}/`) && !path.includes("..") && !path.includes("\\") ? path : undefined;
}

export async function managedBrandLogo(cafeId: string) {
  const management = await getBrandManagement();
  const brand = management?.brands.find(brand => brand.id === cafeId);
  const path = brand && ownedLogoPath(brand);
  if (!path) return undefined;
  const { data, error } = await createAdminClient().storage.from("cafe-logos").createSignedUrl(path, 300);
  if (error) return undefined;
  return data?.signedUrl;
}

/** Sign only authorized paths, in batches that keep the chooser usable for large groups. */
export async function managedBrandLogos() {
  const management = await getBrandManagement();
  const paths = management?.brands.flatMap(brand => ownedLogoPath(brand) ?? []) ?? [];
  const urls = new Map<string, string>();
  if (!paths.length) return urls;
  const bucket = createAdminClient().storage.from("cafe-logos");
  for (let start = 0; start < paths.length; start += 100) {
    const { data } = await bucket.createSignedUrls(paths.slice(start, start + 100), 300);
    for (const file of data ?? []) if (file.path && file.signedUrl && !file.error) urls.set(file.path, file.signedUrl);
  }
  return urls;
}
