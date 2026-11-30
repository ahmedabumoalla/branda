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
      category: section.name, categoryId: section.id,
      description: [item.note, typeof item.calories === "object" && item.calories ? `${item.calories[0]}–${item.calories[1]} سعرة حرارية` : undefined].filter(Boolean).join(" · "),
      price: typeof item.price === "number" ? item.price : item.price[0],
      priceRange: typeof item.price === "number" ? undefined : { min: item.price[0], max: item.price[1] },
      calories: typeof item.calories === "number" ? item.calories : undefined,
      available: true, priceOptions: [], ingredients: [], videos: [], currencyCode: menu.currencyCode,
      images: [{ url: `/menu-art/hekaya/items/${section.id}-${index + 1}.webp`, alt: `صورة توضيحية — ${item.name}` }],
    }))),
  };
}
