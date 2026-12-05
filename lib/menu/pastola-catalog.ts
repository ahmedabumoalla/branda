import type { StandaloneMenu, StandaloneMenuProduct } from "./standalone-menu";
import source from "./pastola-source.json";

const photoRoot = "https://media.finedinemenu.com/filters:strip_exif()/filters:format(webp)/880x0/";

// Local pre-publication snapshot of the owner's FineDine menu. Database rows
// remain authoritative as soon as the editable catalog has been imported.
export function pastolaCatalog(): Pick<StandaloneMenu, "categories" | "products"> {
  const categoryNames = new Map(source.categories.map(category => [category.id, category.name]));
  const products = source.products.map(({ image, ...item }): StandaloneMenuProduct => ({
    ...item,
    category: categoryNames.get(item.categoryId)!,
    ingredients: [],
    images: [{ url: photoRoot + image, alt: item.name }],
    videos: [],
  }));
  return { categories: source.categories, products };
}
