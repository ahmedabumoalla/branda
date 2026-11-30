import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";

/** Call only after the public menu and the tenant's printed catalog have been identified. */
export async function canUsePrintedMenu(menu: StandaloneMenu): Promise<boolean> {
  if (!menu.cafeId || menu.branch || menu.branches?.length || menu.products.length || menu.categories.length) return false;

  // The public projection omits hidden and deleted rows. Check the whole tenant,
  // including other branches, so clearing a managed catalog keeps it empty.
  try {
    const { data, error } = await createAdminClient().from("cafes")
      .select("id,menu_products!cafe_id(id),menu_categories!cafe_id(id)")
      .eq("id", menu.cafeId)
      .limit(1, { referencedTable: "menu_products" })
      .limit(1, { referencedTable: "menu_categories" })
      .maybeSingle();
    return !error && !!data && Array.isArray(data.menu_products) && !data.menu_products.length
      && Array.isArray(data.menu_categories) && !data.menu_categories.length;
  } catch {
    return false;
  }
}
