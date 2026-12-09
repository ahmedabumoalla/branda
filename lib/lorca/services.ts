import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { createAdminClient } from "@/lib/supabase/admin";
import { LORCA_CAFE_ID, LORCA_SLUG } from "./profile";

const launchCategory = "489b9f40-6ee7-592d-91de-2d1560f84ab8";
const launchServices = [
  "02e364bf-f44c-5b65-8be1-6b2dde69a6df",
  "2c136149-dc97-5556-9b40-cbfc9d31618f",
  "f4570742-d47d-5d10-8a11-6f9e5ea2f8bf",
];

/** Called only with the result of the normal, entitlement-checked public menu loader. */
export const getLorcaServices = cache(async (menu: StandaloneMenu) => {
  const visible = menu.products.filter(product => product.available)
    .map(({ id, name, description }) => ({ id, name, description }));
  if (
    process.env.NODE_ENV !== "development" || process.env.LORCA_PREVIEW_STAGED_SERVICES !== "1" ||
    menu.cafeId !== LORCA_CAFE_ID || menu.slug !== LORCA_SLUG || menu.branch || menu.branches?.length ||
    menu.categories.some(category => category.id === launchCategory)
  ) return visible;
  const host = (await headers()).get("host") ?? "";
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return visible;

  // Check the section revision and its services together, from a single database snapshot.
  const services = await createAdminClient().from("menu_products")
    .select("id,name,description,section:menu_categories!inner(id)")
    .eq("cafe_id", LORCA_CAFE_ID).eq("category_id", launchCategory).eq("catalog_kind", "service")
    .in("id", launchServices).eq("available", true).is("branch_id", null).is("deleted_at", null)
    .eq("section.id", launchCategory).eq("section.cafe_id", LORCA_CAFE_ID).eq("section.visible", false)
    .eq("section.updated_at", "2026-12-09T05:54:59.292747Z").is("section.branch_id", null).is("section.deleted_at", null)
    .order("sort_order").order("id");
  if (services.error) throw services.error;
  return [...visible, ...(services.data ?? []).map(row => ({ id: row.id, name: row.name, description: row.description ?? "" }))];
});
