import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseMenuDiscount, type MenuDiscount } from "@/lib/finance/menu-discount";

/** The brand's discount while it is on, for the public menu and the cashier (null on any failure: prices stay as they are) */
export async function getMenuDiscount(cafeId: string): Promise<MenuDiscount | null> {
  const { data, error } = await createAdminClient().rpc("menu_discount_for", { p_cafe: cafeId });
  if (error) return null;
  return parseMenuDiscount(data);
}
