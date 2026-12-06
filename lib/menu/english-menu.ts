import "server-only";
import { englishCatalogText } from "@/lib/cashier/catalog-translation";
import type { StandaloneMenu } from "@/lib/menu/standalone-menu";

/**
 * The brand's own menu wording read in English for a visitor who chose English (Mr. Fish, user's word of
 * 2026-12-06). Product, category and offer wording only; prices, photos and ids stay as they are.
 */
export async function englishMenu(menu: StandaloneMenu): Promise<StandaloneMenu> {
  const texts = new Set<string>();
  const add = (value: string | null | undefined) => { if (value && value.trim()) texts.add(value); };
  add(menu.description);
  for (const category of menu.categories) { add(category.name); add(category.description); }
  for (const product of menu.products) { add(product.name); add(product.description); add(product.category); for (const item of product.ingredients ?? []) add(item); }
  for (const offer of menu.highlights?.items ?? []) { add(offer.title); add(offer.description); add(offer.productName); }
  const list = [...texts].slice(0, 400);
  const read = new Map(await Promise.all(list.map(async text => [text, await englishCatalogText(text)] as const)));
  const en = <T extends string | null | undefined>(value: T): T => (value && read.get(value) ? read.get(value) : value) as T;
  return {
    ...menu,
    description: en(menu.description),
    categories: menu.categories.map(category => ({ ...category, name: en(category.name), description: en(category.description) })),
    products: menu.products.map(product => ({ ...product, name: en(product.name), description: en(product.description), category: en(product.category), ingredients: (product.ingredients ?? []).map(item => en(item)) })),
    highlights: menu.highlights ? { ...menu.highlights, items: menu.highlights.items.map(offer => ({ ...offer, title: en(offer.title), description: en(offer.description), productName: en(offer.productName) })) } : menu.highlights,
  };
}
