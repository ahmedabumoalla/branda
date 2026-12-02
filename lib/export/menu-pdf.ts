import { jsPDF } from "jspdf";
import { formatAccountAmount, menuCurrencyLabel } from "@/lib/currency/account-currency";
import { SALAM_SLUG } from "@/lib/menu/salam-juice";
import { AWJ_SLUG } from "@/lib/menu/awj";
import { isCommerceBusinessCategory } from "@/lib/commerce/business-category";
import { productMinimumPrice } from "@/lib/commerce/storefront-cart";
import type { StandaloneMenu, StandaloneMenuProduct } from "@/lib/menu/standalone-menu";
import { productFinalPrice } from "@/lib/mock/menu";
import { getPublishedOfferPromo } from "@/lib/offers/published-offers";

type Identity = { logo?: string | null; hero?: string | null; accent: string; paper: string };
type RGB = [number, number, number];
const paperWhite: RGB = [255, 255, 255];
const ink: RGB = [34, 31, 29];
const numbers = new Intl.NumberFormat("ar");

function mix(a: RGB, b: RGB, weight: number): RGB {
  return a.map((n, i) => Math.round(n * (1 - weight) + b[i] * weight)) as RGB;
}

function rgb(color: string): RGB {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

async function embedFonts(pdf: jsPDF) {
  await Promise.all(["regular", "bold"].map(async weight => {
    const response = await fetch(`/fonts/tajawal-${weight}.ttf`, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error("Menu PDF font unavailable");
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const file = `Tajawal-${weight}.ttf`;
    const style = weight === "bold" ? "bold" : "normal";
    pdf.addFileToVFS(file, btoa(binary));
    pdf.addFont(file, "Tajawal", style);
    // The PDF shaper emits isolated presentation forms for some Arabic letters.
    pdf.setFont("Tajawal", style);
    const font = pdf.getFont().metadata as unknown as { cmap: { unicode: { codeMap: Record<number, number> } } };
    const map = font.cmap.unicode.codeMap;
    for (let code = 0xfe80; code <= 0xfefc; code++) {
      const base = String.fromCharCode(code).normalize("NFKC");
      if (!map[code] && base.length === 1 && map[base.charCodeAt(0)]) map[code] = map[base.charCodeAt(0)];
    }
  }));
}

// Decode one small batch at a time. Use the public menu's media URLs and never proxy arbitrary URLs on the server.
async function imageData(source: string | null | undefined, width: number, height: number, fit: "cover" | "product" | "logo" = "cover") {
  if (!source) return null;
  let objectUrl = "";
  try {
    const url = new URL(source, window.location.href);
    if (!["http:", "https:", "data:"].includes(url.protocol)) return null;
    // Our own CDN paths are also served by local previews and both production hostnames.
    if (["barndaksa.com", "www.barndaksa.com"].includes(url.hostname) && /^\/(brand-assets|menu-art|menu-logos)\//.test(url.pathname)) {
      url.host = location.host;
      url.protocol = location.protocol;
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), credentials: "same-origin" });
    if (!response.ok) return null;
    objectUrl = URL.createObjectURL(await response.blob());
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const scale = fit === "cover" ? Math.max(width / img.width, height / img.height) : Math.min(width / img.width, height / img.height);
    const w = img.width * scale, h = img.height * scale;
    if (fit !== "logo") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, width, height); }
    ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    return fit === "logo" ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function prices(p: StandaloneMenuProduct, menu: StandaloneMenu) {
  const code = p.currencyCode || menu.currencyCode;
  const currency = menu.currencyLabel || menuCurrencyLabel(code);
  const awj = menu.slug === AWJ_SLUG;
  const promo = awj ? null : getPublishedOfferPromo(p, menu.highlights);
  const amount = (n: number) => formatAccountAmount(productFinalPrice(n, promo), code);
  // El Salam publishes cup and bottle sizes in the item description.
  if (menu.slug === SALAM_SLUG && !promo && !p.priceOptions?.length && !p.priceRange && p.priceMode !== "cashier") {
    const sizes = p.description?.split("/").map(part => part.trim()) ?? [];
    if (sizes.length > 1 && sizes.every(part => /^(?:صغير[ةه]?|وسط|كبير[ةه]?)\s+\d+(?:[.,]\d+)?$/.test(part))
      && Number(sizes[0].split(/\s+/)[1].replace(",", ".")) === p.price) return sizes;
  }
  if (isCommerceBusinessCategory(menu.businessCategory)) {
    if (p.commerceDetails?.quoteOnly) return ["السعر عند تأكيد الطلب"];
    const value = formatAccountAmount(productMinimumPrice(p), code);
    return [(p.commerceDetails?.options?.length ? "من " : "") + value + " " + currency, ...(!p.available ? ["غير متاح حاليًا"] : [])];
  }
  if (p.butcherDetails?.units.length) return p.butcherDetails.units.map(unit =>
    `${unit.label}   ${unit.priceMode === "cashier" ? "حسب سعر البيع" : amount(unit.price) + " " + currency}`);
  if (p.priceMode === "cashier") return ["السعر يحدد عند البيع"];
  if (p.priceRange) return [`${amount(p.priceRange.min)} – ${amount(p.priceRange.max)} ${currency}`];
  const values = awj ? [...new Set([p.price, ...(p.priceOptions ?? [])])].sort((a, b) => a - b) : p.priceOptions?.length ? p.priceOptions : [p.price];
  if (awj && values.length === 2) return [`صغير ${amount(values[0])}   /   كبير ${amount(values[1])}`];
  return [values.map(amount).join(" / ") + " " + currency];
}

export async function downloadMenuPdf(menu: StandaloneMenu, theme: Identity, progress: (value: string) => void) {
  const products = isCommerceBusinessCategory(menu.businessCategory) ? menu.products : menu.products.filter(p => p.available);
  if (!products.length) throw new Error("Empty public catalog");
  const groups = new Map(menu.categories.map(c => [c.id, { name: c.name, items: [] as StandaloneMenuProduct[] }]));
  for (const p of products) {
    const key = p.categoryId || p.category || "";
    if (!groups.has(key)) groups.set(key, { name: p.category || "أصناف أخرى", items: [] });
    groups.get(key)!.items.push(p);
  }
  const sections = [...groups.values()].filter(g => g.items.length);
  const entries = sections.flatMap(group => group.items.map(product => ({ section: group.name, product })));
  const perPage = entries.length <= 12 ? entries.length : Math.ceil(entries.length / 2);
  const pageCount = Math.ceil(entries.length / perPage);
  const columns = Math.min(perPage, Math.max(2, Math.ceil(Math.sqrt(perPage * 0.82))));
  const gap = 3;
  const margin = 9;
  // Small menus fit A4. Very large catalogs grow as two zoomable sheets instead of losing items.
  const width = Math.max(210, columns * 34 + (columns - 1) * gap + margin * 2);
  const cardWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
  const photoHeight = Math.min(52, cardWidth * 0.54);
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  pdf.setLanguage("ar");
  pdf.setProperties({ title: `منيو ${menu.name}`, author: menu.name });
  const [, logo, hero] = await Promise.all([
    embedFonts(pdf), imageData(theme.logo, 380, 190, "logo"), imageData(theme.hero, 420, 240),
  ]);
  const accent = rgb(theme.accent);
  const stock = mix(rgb(theme.paper), paperWhite, 0.85);
  const dark = mix(accent, ink, 0.65);
  const tint = mix(accent, paperWhite, 0.86);
  const font = (size: number, bold = false) => pdf.setFont("Tajawal", bold ? "bold" : "normal").setFontSize(size);
  function label(value: string | string[], x: number, y: number, size: number, bold = false, color: RGB = ink) {
    font(size, bold).setTextColor(...color).text(value, x, y, { align: "right", lineHeightFactor: 1.2 });
  }
  function lines(text: string, size: number, bold = false, area = cardWidth - 4): string[] {
    return font(size, bold).splitTextToSize(text, area);
  }
  function rect(x: number, y: number, w: number, h: number, fill: RGB) {
    pdf.setFillColor(...fill).rect(x, y, w, h, "F");
  }
  const cards = entries.map(({ section, product }) => {
    const name = lines(product.name, 11, true);
    const category = lines(section, 8.5);
    const rates = prices(product, menu).flatMap(rate => lines(rate, 9.5, true));
    const details = entries.length <= 12 && product.description ? lines(product.description, 9).slice(0, 2) : [];
    const image = product.images[0];
    const illustrated = image?.alt.includes("صورة توضيحية") || image?.url.startsWith("/menu-art/karam/") || product.description?.includes("صورة توضيحية");
    const height = photoHeight + 6 + category.length * 3.7 + name.length * 4.8 + details.length * 3.9 + rates.length * 4.1;
    return { section, category, name, rates, details, image, illustrated, height };
  });
  const pages = Array.from({ length: pageCount }, (_, index) => {
    const slice = cards.slice(index * perPage, (index + 1) * perPage);
    return Array.from({ length: Math.ceil(slice.length / columns) }, (_, row) => {
      const items = slice.slice(row * columns, (row + 1) * columns);
      return { items, height: Math.max(...items.map(c => c.height)) };
    });
  });
  const titleLines = lines(menu.name, 20, true, width - 110);
  const headerHeight = Math.max(38, 17 + titleLines.length * 9);
  const gridStart = headerHeight + 5;
  const gridHeight = Math.max(...pages.map(rows => rows.reduce((sum, row) => sum + row.height + gap, 0)));
  const sheetHeight = Math.ceil(Math.max(width * 297 / 210, gridStart + gridHeight + 14));
  // The initial page is used only for font metrics. Both output pages share the measured dimensions.
  pdf.addPage([width, sheetHeight], "portrait");
  pdf.deletePage(1);
  const website = new URL("/menu/" + encodeURIComponent(menu.slug), "https://barndaksa.com");
  if (menu.branch) website.searchParams.set("branch", menu.branch.slug);
  const currency = menu.currencyLabel || menuCurrencyLabel(menu.currencyCode);
  const bookmarks = new Set<string>();
  let missing = 0, completed = 0;
  for (const [pageIndex, rows] of pages.entries()) {
    if (pageIndex) pdf.addPage([width, sheetHeight], "portrait");
    rect(0, 0, width, sheetHeight, stock);
    rect(0, 0, width, 2, accent);
    const right = width - margin;
    if (logo) pdf.addImage(logo, "PNG", right - 32, 6, 32, 16);
    if (hero) pdf.addImage(hero, "JPEG", margin, 5, 35, 20);
    label("قائمة الأصناف", logo ? right - 36 : right, 10, 10, false, dark);
    label(titleLines, logo ? right - 36 : right, 20, 20, true, dark);
    label([menu.branch?.name, "الأسعار · " + currency].filter(Boolean).join("   /   "), right, headerHeight - 4, 10);
    label(`${pageIndex + 1} / ${pageCount}`, margin + 17, headerHeight - 4, 10, true);
    rect(margin, headerHeight, width - 2 * margin, 0.5, accent);
    let y = gridStart;
    const extra = Math.min(6, Math.max(0, (sheetHeight - gridStart - 14 - gridHeight) / rows.length));
    for (const row of rows) {
      const rowHeight = row.height + extra;
      // Limit simultaneous image decode even on large, wide sheets.
      for (let start = 0; start < row.items.length; start += 4) {
        const batch = row.items.slice(start, start + 4);
        const photos = await Promise.all(batch.map(card => imageData(card.image?.url, 440, Math.round(440 * photoHeight / cardWidth), "product")));
        batch.forEach((card, offset) => {
          const col = start + offset;
          const x = right - cardWidth - col * (cardWidth + gap);
          const edge = x + cardWidth - 2;
          const photo = photos[offset];
          if (card.image && !photo) missing++;
          if (!bookmarks.has(card.section)) {
            pdf.outline.add(null, card.section, { pageNumber: pageIndex + 1 });
            bookmarks.add(card.section);
          }
          rect(x, y, cardWidth, rowHeight, paperWhite);
          if (photo) pdf.addImage(photo, "JPEG", x, y, cardWidth, photoHeight);
          else {
            rect(x, y, cardWidth, photoHeight, tint);
            if (logo) pdf.addImage(logo, "PNG", x + cardWidth * 0.25, y + (photoHeight - cardWidth * 0.25) / 2, cardWidth * 0.5, cardWidth * 0.25);
          }
          if (photo && card.illustrated) {
            rect(x + 1, y + photoHeight - 5, 19, 4.5, paperWhite);
            label("صورة توضيحية", x + 19, y + photoHeight - 1.6, 7);
          }
          let baseline = y + photoHeight + 3.9;
          label(card.category, edge, baseline, 8.5, false, dark);
          baseline += card.category.length * 3.7 + 0.8;
          label(card.name, edge, baseline, 11, true);
          baseline += card.name.length * 4.8;
          if (card.details.length) {
            label(card.details, edge, baseline, 9);
            baseline += card.details.length * 3.9;
          }
          label(card.rates, edge, baseline + 0.5, 9.5, true, dark);
        });
      }
      completed += row.items.length;
      progress(`تجهيز ${numbers.format(completed)} من ${numbers.format(products.length)}`);
      y += rowHeight + gap;
    }
    rect(margin, sheetHeight - 11, width - 2 * margin, 0.35, tint);
    label("فتح المنيو الإلكتروني", right, sheetHeight - 5, 10, true, dark);
    pdf.link(right - 42, sheetHeight - 11, 42, 10, { url: website.href });
  }
  const name = ["منيو", menu.name, menu.branch?.name].filter(Boolean).join(" - ").replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim();
  pdf.save(name + ".pdf");
  return missing;
}
