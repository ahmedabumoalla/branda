import "server-only";
import { canUsePrintedMenu } from "./printed-menu";
import catalog from "@/lib/menu/bayt-dimashqi-catalog.json";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";

export const BAYT_SLUG = "brand-c15aff5a781d";
export const BAYT_ID = "cde17f64-24c1-449f-9b2b-ebca97c8326c";

export async function baytMenuForDisplay(menu: StandaloneMenu): Promise<StandaloneMenu> {
  if (menu.slug !== BAYT_SLUG || menu.cafeId !== BAYT_ID || !await canUsePrintedMenu(menu)) return menu;
  return {
    ...menu,
    categories: catalog.map(({ id, name }) => ({ id, name, description: null })),
    products: catalog.flatMap(group => group.items.map((item, index) => ({
      id: `reference-${group.id}-${index + 1}`, categoryId: group.id, category: group.name,
      name: item.name, description: [
        "description" in item ? item.description : undefined,
        item.prices.length === 3 ? item.prices.map((price, i) => `${["نفر", "صحن وسط", "صحن كبير"][i]} ${price} ${menu.currencyLabel || "ريال"}`).join(" · ") : undefined,
      ].filter(Boolean).join(" · "),
      price: item.prices[0], priceOptions: item.prices.length > 1 ? item.prices : [],
      calories: item.calories, available: true, ingredients: [], videos: [],
      images: item.photo ? [{ url: `/bayt-dimashqi/dishes/${item.photo}.webp`, alt: item.name }]
        : [{ url: `/menu-art/bayt/items/${group.id}-${index + 1}.webp`, alt: `صورة توضيحية — ${item.name}` }],
      currencyCode: menu.currencyCode,
    }))),
  };
}
