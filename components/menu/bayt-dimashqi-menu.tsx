"use client";

import { useState } from "react";
import { ChevronLeft, Search, X } from "lucide-react";
import { matchesMenuSearch, type StandaloneMenu } from "@/lib/menu/standalone-menu";
import { productFinalPrice } from "@/lib/mock/menu";
import { ProductDetails } from "./bistro-menu";
import { BrandLoyaltyEntry } from "./brand-loyalty-entry";
import { MenuServices } from "./menu-services";
import s from "./bayt-dimashqi-menu.module.css";

const assets = "/bayt-dimashqi";
const photos: Record<string, string> = {
  "المشويات": "grills", "الشاورما والبروستد": "shawarma", "المقبلات": "starters",
  "الوجبات": "meals", "المعجنات": "pastries", "البيتزا": "pizza",
};
const numbers = new Intl.NumberFormat("ar-SA", { maximumFractionDigits: 2 });
const sizes = ["نفر", "صحن وسط", "صحن كبير"];

export function BaytDimashqiMenu({ menu, loyalty }: { menu: StandaloneMenu; loyalty: boolean }) {
  const [categoryId, setCategoryId] = useState(menu.categories[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const sections = menu.categories.map(c => ({ id: c.id, name: c.name }));
  const knownIds = new Set(sections.map(c => c.id));
  if (menu.products.some(p => !p.categoryId || !knownIds.has(p.categoryId))) {
    sections.push({ id: "uncategorized", name: "أصناف أخرى" });
  }
  const current = sections.find(c => c.id === categoryId) ?? sections[0];
  const groupOf = (id?: string | null) => id && knownIds.has(id) ? id : "uncategorized";
  const searching = Boolean(query.trim());
  const items = menu.products.filter(p => searching ? matchesMenuSearch(p, query) : groupOf(p.categoryId) === current?.id);
  const position = items.findIndex(p => p.id === selectedId);
  const selected = items[position];
  const categoryImage = photos[current?.name ?? ""] ?? "grills";
  const currency = menu.currencyLabel || "ريال";
  const selectedSizes = selected?.id.startsWith("reference-") && selected.priceOptions?.length === 3
    ? selected.priceOptions.map((value, index) => `${sizes[index]} ${numbers.format(value)} ${currency}`).join(" · ") : "";
  return <main dir="rtl" className={s.page}>
    <h1 className={s.sr}>منيو بيت الدمشقي</h1>
    <div className={s.spread}>
      <aside className={s.index} aria-label="أقسام المنيو">
        <div className={s.cover}>
          <img className={s.food} src={`${assets}/${categoryImage}.webp`} alt="" fetchPriority="high" />
          <img className={s.logo} src={`${assets}/logo.webp`} alt="بيت الدمشقي" width="88" height="83" />
          <div className={s.caption}><span>منيو بيت الدمشقي</span><h2>{current?.name ?? "المنيو"}</h2></div>
        </div>
        <nav aria-label="اختر القسم" className={s.sections}>
          {sections.map(section => <button key={section.id} type="button" aria-pressed={!searching && current?.id === section.id}
            onClick={() => { setCategoryId(section.id); setQuery(""); }}>
            {photos[section.name] && <img src={`${assets}/${photos[section.name]}.webp`} alt="" loading="lazy" width="44" height="44" />}
            <span>{section.name}</span>
          </button>)}
        </nav>
      </aside>
      <section className={s.catalog} aria-label="أصناف المنيو">
        <div className={s.search}>
          <Search aria-hidden="true" size={20} />
          <input type="search" aria-label="ابحث في جميع الأقسام" placeholder="ابحث عن طبق في المنيو" value={query} onChange={e => setQuery(e.target.value)} />
          {query && <button type="button" aria-label="مسح البحث" onClick={() => setQuery("")}><X size={17} /></button>}
        </div>
        <div className={s.heading}><h2>{searching ? "نتائج البحث" : current?.name ?? "الأصناف"}</h2>
          <span aria-live="polite">{numbers.format(items.length)} {items.length >= 3 && items.length <= 10 ? "أصناف" : "صنف"}</span>
        </div>
        <ul className={s.list}>
          {items.map(product => {
            const prices = product.priceOptions?.length ? product.priceOptions : [product.price];
            const labeled = prices.length === 3 && product.id.startsWith("reference-");
            return <li key={product.id}>
              <button type="button" className={s.dish} onClick={() => setSelectedId(product.id)}>
                {product.images[0] && <img key={product.images[0].url} className={s.dishPhoto} src={product.images[0].url}
                  alt="" width={76} height={76} loading="lazy" decoding="async" />}
                <span className={s.dishInfo}><strong>{product.name}</strong>
                  {product.description && <span>{product.description}</span>}
                  <small>{searching && <span>{product.category} </span>}{product.calories != null && <span>{numbers.format(product.calories)} سعرة حرارية</span>}</small>
                </span>
                <span className={s.prices}>{prices.map((amount, i) => <span key={i} className={s.price}>
                  {labeled && <small>{sizes[i]}</small>}<b>{numbers.format(productFinalPrice(amount, product.promo))}</b> <em>{currency}</em>
                </span>)}</span><ChevronLeft size={16} className={s.chevron} aria-hidden="true" />
              </button>
            </li>;
          })}
        </ul>
        {!items.length && <p className={s.empty}>{searching ? "ما لقينا طبق بهذا الاسم" : "لا توجد أصناف في هذا القسم حاليًا"}</p>}
      </section>
    </div>
    {loyalty && <BrandLoyaltyEntry slug={menu.slug} name={menu.name} logoUrl={`${assets}/logo.webp`} palette={{ background: "#30201b", foreground: "#fff6e7", muted: "#e6b994", cardBackground: "#fff5e1", cardForeground: "#35231a", cardBack: "#84371d" }} />}
    <footer className={s.footer}><span>بيت الدمشقي</span><MenuServices menu={menu} compact /></footer>
    {selected && <ProductDetails key={selected.id} product={selectedSizes ? { ...selected, description: [selected.description, selectedSizes].filter(Boolean).join(" · ") } : selected} products={menu.products} close={() => setSelectedId(null)}
      brandSlug={menu.slug} brandCaption="بيت الدمشقي" hideEmptyMedia position={position} total={items.length}
      browse={direction => setSelectedId(items[(position + direction + items.length) % items.length].id)} />}
  </main>;
}
