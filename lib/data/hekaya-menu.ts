import "server-only";
import { hekayaMenuSections } from "@/lib/menu/hekaya-catalog";
import { HEKAYA_ID, HEKAYA_SLUG } from "@/lib/menu/hekaya";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";
import { canUsePrintedMenu } from "@/lib/data/printed-menu";

export async function hekayaMenuForDisplay(menu: StandaloneMenu): Promise<StandaloneMenu> {
  if (menu.cafeId !== HEKAYA_ID || menu.slug !== HEKAYA_SLUG || !await canUsePrintedMenu(menu)) return menu;
  return {
    ...menu,
    categories: hekayaMenuSections.map(section => ({
      id: section.id, name: section.name, description: section.note ?? null,
    })),
    products: hekayaMenuSections.flatMap(section => section.items.map((item, index) => ({
      id: `hekaya-${section.id}-${index + 1}`, name: item.name,
      category: section.name, categoryId: section.id, description: item.note ?? "",
      price: typeof item.price === "number" ? item.price : item.price[0],
      priceRange: typeof item.price === "number" ? undefined : { min: item.price[0], max: item.price[1] },
      calories: typeof item.calories === "number" ? item.calories : undefined,
      calorieRange: item.calories && typeof item.calories !== "number" ? { min: item.calories[0], max: item.calories[1] } : undefined,
      available: true, priceOptions: [], ingredients: [], images: [], videos: [], currencyCode: menu.currencyCode,
    }))),
  };
}
