"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ChevronDown, MapPin, Phone, Search, X } from "lucide-react";
import { trackBrandEngagement } from "@/lib/analytics/public-tracking";
import { formatAccountAmount } from "@/lib/currency/account-currency";
import { HEKAYA_LOGO } from "@/lib/menu/hekaya";
import { matchesMenuSearch, type StandaloneMenu, type StandaloneMenuProduct } from "@/lib/menu/standalone-menu";
import { productFinalPrice } from "@/lib/mock/menu";
import { getProductOffers, getPublishedOfferPromo } from "@/lib/offers/published-offers";
import { ProductDetails } from "./bistro-menu";
import { LoyaltyLinkContent } from "./loyalty-link-content";
import { MenuServices } from "./menu-services";
import { ProductOfferBadge } from "./product-offer-details";
import s from "./hekaya-menu.module.css";

type HekayaItem = StandaloneMenuProduct & { calorieRange?: { min: number; max: number } };
type HekayaCatalog = Omit<StandaloneMenu, "products"> & { products: HekayaItem[] };
type ContactDetails = { address: string; phone: string; snapchat: string; instagram: string };
type Section = StandaloneMenu["categories"][number] & { items: HekayaItem[] };

function groupItems(categories: StandaloneMenu["categories"], products: HekayaItem[]): Section[] {
  const sections = new Map(categories.map(category => [category.id, { ...category, items: [] as HekayaItem[] }]));
  for (const product of products) {
    let section = product.categoryId ? sections.get(product.categoryId) : undefined;
    if (!section) {
      const name = product.category?.trim() || "أصناف أخرى";
      const id = "unassigned:" + name;
      section = sections.get(id);
      if (!section) {
        section = { id, name, description: null, items: [] };
        sections.set(id, section);
      }
    }
    section.items.push(product);
  }
  return [...sections.values()].filter(section => section.items.length);
}

function priceText(item: HekayaItem, discounted: boolean) {
  if (item.priceMode === "cashier" || item.butcherDetails?.units[0]?.priceMode === "cashier") return "عند البيع";
  const values = item.priceRange ? [item.priceRange.min, item.priceRange.max]
    : item.priceOptions?.length ? item.priceOptions : [item.price];
  return values.map(value => formatAccountAmount(discounted ? productFinalPrice(value, item.promo) : value, item.currencyCode, "en-US"))
    .join(item.priceRange ? "–" : " / ");
}

function calorieText(item: HekayaItem) {
  return item.calorieRange ? `${item.calorieRange.min}–${item.calorieRange.max}` : item.calories?.toString();
}

function Logo() {
  return <span className={s.mark}><img src={HEKAYA_LOGO} alt="قهوة حكاية" width={1050} height={1123} /></span>;
}

export function HekayaMenu({ menu, loyalty, contacts }: { menu: HekayaCatalog; loyalty: boolean; contacts?: ContactDetails }) {
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [asOf, setAsOf] = useState(menu.highlights?.asOf ?? 0);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!menu.highlights?.items.length) return;
    const timer = window.setInterval(() => setAsOf(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [menu.highlights]);

  const products = useMemo(() => {
    if (!menu.highlights) return menu.products;
    const time = Math.max(asOf, menu.highlights.asOf);
    return menu.products.map(product => ({
      ...product, promo: getPublishedOfferPromo(product, menu.highlights, time),
      offers: getProductOffers(product, menu.highlights, time),
    }));
  }, [menu.products, menu.highlights, asOf]);
  const groups = useMemo(() => groupItems(menu.categories, products), [menu.categories, products]);
  const activeId = groups.some(group => group.id === category) ? category : "";
  const visibleGroups = useMemo(() => {
    const chosen = groups.filter(group => !activeId || group.id === activeId);
    if (!query.trim()) return chosen;
    return chosen.map(group => ({ ...group, items: group.items.filter(item => matchesMenuSearch(item, query)) })).filter(group => group.items.length);
  }, [groups, activeId, query]);
  const visibleItems = visibleGroups.flatMap(group => group.items);
  const position = visibleItems.findIndex(item => item.id === selectedId);
  const selected = visibleItems[position];
  const currency = menu.currencyLabel || "ر.س";

  function selectCategory(id: string) {
    setCategory(id);
    setQuery("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  return <main className={s.page} dir="rtl" data-hekaya-menu>
    <h1 className={s.sr}>منيو قهوة حكاية</h1>
    <div className={s.layout}>
      <aside className={s.index} aria-label="أقسام منيو قهوة حكاية">
        <Logo />
        <nav className={s.categories} aria-label="تصفية حسب القسم">
          <button type="button" aria-pressed={!activeId} onClick={() => selectCategory("")}>كل الأقسام</button>
          {groups.map(group => <button type="button" key={group.id} aria-pressed={activeId === group.id} onClick={() => selectCategory(group.id)}>{group.name}</button>)}
        </nav>
      </aside>
      <div className={s.sheet}>
        <div className={s.tools}>
          <span className={s.mobileMark}><Logo /></span>
          <div className={s.search}>
            <Search size={19} aria-hidden="true" />
            <input ref={search} aria-label="بحث في جميع أصناف المنيو" type="search" autoComplete="off" placeholder="ابحث في المنيو" value={query} onChange={e => { setCategory(""); setQuery(e.target.value); }} />
            {query && <button type="button" aria-label="مسح البحث" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={17} aria-hidden="true" /></button>}
          </div>
          <div className={s.select}>
            <select aria-label="اختر قسم المنيو" value={activeId} onChange={event => selectCategory(event.target.value)}>
              <option value="">كل الأقسام</option>
              {groups.map(group => <option value={group.id} key={group.id}>{group.name}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </div>
          <div className={s.services}><MenuServices menu={menu} compact /></div>
        </div>
        <p className={s.sr} role="status">{query.trim() ? `عدد الأصناف المطابقة ${visibleItems.length}` : ""}</p>
        <div className={s.cards} data-one={visibleGroups.length === 1 || undefined}>
          {visibleGroups.map(group => <section key={group.id} className={s.category} aria-label={group.name}>
            <h2 className={s.legend}>{group.name}</h2>
            <div className={s.columns} aria-hidden="true"><span>الصنف</span><span>السعر <small>({currency})</small></span><span>السعرات</span></div>
            <ul className={s.rows}>
              {group.items.map(item => {
                const price = priceText(item, true);
                const regularPrice = priceText(item, false);
                const calories = calorieText(item);
                return <li key={item.id}>
                  <button type="button" className={s.row} aria-haspopup="dialog" onClick={() => setSelectedId(item.id)}>
                    <span className={s.identity}>
                      {item.images[0]?.url && <img className={s.thumb} src={item.images[0].url} alt="" width={46} height={46} loading="lazy" decoding="async" />}
                      <span className={s.itemCopy}><strong dir="auto">{item.name}</strong>
                        {item.description && <span className={s.description} dir="auto">{item.description}</span>}
                        {!item.available && <small>غير متوفر حاليًا</small>}
                        {(item.promo || item.offers?.length) ? <span className={s.offer}><ProductOfferBadge product={item} products={products} /></span> : null}
                      </span>
                    </span>
                    <span className={s.price}><bdi>{price}</bdi><span className={s.sr}> {currency}</span>{regularPrice !== price && <del dir="ltr">{regularPrice}</del>}</span>
                    <span className={s.kcal}>{calories ? <><bdi>{calories}</bdi><span className={s.sr}> سعرة حرارية</span></> : <><span aria-hidden="true">—</span><span className={s.sr}>السعرات غير مدونة</span></>}</span>
                  </button>
                </li>;
              })}
            </ul>
            {group.description && <p className={s.note}>{group.description}</p>}
          </section>)}
        </div>
        {!visibleGroups.length && <div className={s.empty}><p>{query.trim() ? "لم نعثر على أصناف مطابقة" : "لا توجد أصناف معروضة حاليًا"}</p>{query.trim() && <button type="button" onClick={() => { selectCategory(""); search.current?.focus(); }}>عرض كل الأصناف</button>}</div>}
        <footer className={s.footer}>
          {contacts && <address>
            {menu.contacts.location?.googleUrl ? <a href={menu.contacts.location.googleUrl} target="_blank" rel="noopener noreferrer"><MapPin size={16} aria-hidden="true" />{contacts.address}</a> : <span><MapPin size={16} aria-hidden="true" />{contacts.address}</span>}
            <a href={`tel:${contacts.phone}`} aria-label={`اتصل بقهوة حكاية ${contacts.phone}`}><Phone size={15} aria-hidden="true" /><bdi>{contacts.phone}</bdi></a>
            <a href={menu.contacts.instagramUrl || `https://www.instagram.com/${encodeURIComponent(contacts.instagram)}/`} target="_blank" rel="noopener noreferrer" aria-label={`إنستقرام ${contacts.instagram}`}><Camera size={16} aria-hidden="true" /><bdi>{contacts.instagram}</bdi></a>
            <a href={`https://www.snapchat.com/add/${encodeURIComponent(contacts.snapchat)}`} target="_blank" rel="noopener noreferrer" aria-label={`سناب شات ${contacts.snapchat}`}><bdi>{contacts.snapchat}</bdi></a>
          </address>}
          {loyalty && <Link className={s.loyalty} href={`/loyalty/${encodeURIComponent(menu.slug)}?source=menu`} onClick={() => trackBrandEngagement(menu.slug, "menu_loyalty_click")}><LoyaltyLinkContent label="بطاقة ولاء حكاية" /></Link>}
        </footer>
      </div>
    </div>
    {selected && <ProductDetails key={selected.id} product={selected.calorieRange ? {
      ...selected, calories: undefined, description: [selected.description, `${calorieText(selected)} سعرة حرارية`].filter(Boolean).join(" · "),
    } : selected} products={products} close={() => setSelectedId(null)}
      browse={direction => setSelectedId(visibleItems[(position + direction + visibleItems.length) % visibleItems.length].id)}
      total={visibleItems.length} position={position} brandSlug={menu.slug} brandCaption={menu.name} hideEmptyMedia />}
  </main>;
}
