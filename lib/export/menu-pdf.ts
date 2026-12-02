import { jsPDF } from "jspdf";
import { formatAccountAmount, menuCurrencyLabel } from "@/lib/currency/account-currency";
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
const margin = 13;
const cardWidth = 89;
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
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true, putOnlyUsedFonts: true });
  pdf.setLanguage("ar");
  pdf.setProperties({ title: `منيو ${menu.name}`, author: menu.name });
  const firstPhoto = products.find(p => p.images.length)?.images[0]?.url;
  const [, logo, cover] = await Promise.all([
    embedFonts(pdf), imageData(theme.logo, 380, 190, "logo"),
    imageData(theme.hero || firstPhoto, 1200, 760),
  ]);
  const accent = rgb(theme.accent);
  const stock = mix(rgb(theme.paper), paperWhite, 0.83);
  const dark = mix(accent, ink, 0.66);
  const tint = mix(accent, paperWhite, 0.88);
  const setFont = (size: number, bold = false) => pdf.setFont("Tajawal", bold ? "bold" : "normal").setFontSize(size);
  function label(value: string | string[], x: number, y: number, size: number, bold = false, color: RGB = ink) {
    setFont(size, bold).setTextColor(...color).text(value, x, y, { align: "right", lineHeightFactor: 1.26 });
  }
  function lines(value: string, width: number, size: number, bold = false): string[] {
    setFont(size, bold);
    return pdf.splitTextToSize(value, width);
  }
  function rect(x: number, y: number, w: number, h: number, fill: RGB) {
    pdf.setFillColor(...fill).rect(x, y, w, h, "F");
  }
  const title = menu.name;
  const branch = menu.branch?.name;
  rect(0, 0, 210, 297, stock);
  rect(0, 0, 210, 4, accent);
  if (logo) pdf.addImage(logo, "PNG", 146, 11, 51, 25.5);
  label("قائمة الأصناف", logo ? 58 : 197, 28, 14, true, dark);
  if (cover) pdf.addImage(cover, "JPEG", 0, 45, 210, 133);
  else { rect(0, 45, 210, 133, tint); if (logo) pdf.addImage(logo, "PNG", 65, 87, 80, 40); }
  rect(184, 191, 13, 2, accent);
  const titleLines = lines(title, 180, 32, true);
  label(titleLines, 197, 212, 32, true, dark);
  if (branch) label(branch, 197, Math.min(250, 218 + titleLines.length * 13), 16);
  rect(margin, 259, 184, 0.45, tint);
  label("الأصناف", 197, 271, 12);
  label(numbers.format(products.length), 174, 272, 19, true, dark);
  label("الأقسام", 132, 271, 12);
  label(numbers.format(sections.length), 109, 272, 19, true, dark);
  const currency = menu.currencyLabel || menuCurrencyLabel(menu.currencyCode);
  const website = new URL("/menu/" + encodeURIComponent(menu.slug), "https://barndaksa.com");
  if (menu.branch) website.searchParams.set("branch", menu.branch.slug);
  // A shared PDF should lead back to the permanent public menu, including its selected branch.
  label("فتح المنيو الإلكتروني", 197, 285, 11, false, dark);
  pdf.link(143, 277, 54, 13, { url: website.href });

  let missing = 0, completed = 0;
  for (const group of sections) {
    let y = 0;
    const startPage = () => {
      pdf.addPage();
      rect(0, 0, 210, 297, stock);
      rect(0, 0, 210, 3, accent);
      label(title, 197, 17, 12, true, dark);
      if (logo) pdf.addImage(logo, "PNG", 13, 7, 28, 14);
      label(group.name, 197, 36, 24, true, dark);
      label(`الأسعار · ${currency}`, 197, 46, 11);
      rect(margin, 51, 184, 0.5, accent);
      label([title, branch].filter(Boolean).join("  /  "), 197, 288, 10);
      label(numbers.format(pdf.getNumberOfPages()), 23, 288, 12, true, dark);
      y = 57;
    };
    startPage();
    pdf.outline.add(null, group.name, { pageNumber: pdf.getNumberOfPages() });
    for (let i = 0; i < group.items.length; i += 2) {
      const row = group.items.slice(i, i + 2);
      const cards = await Promise.all(row.map(async p => {
        const src = p.images[0];
        const image = await imageData(src?.url, 660, 402, "product");
        if (src && !image) missing++;
        const name = lines(p.name, cardWidth - 8, 16, true);
        const details = p.description ? lines(p.description, cardWidth - 8, 11).slice(0, 2) : [];
        const rates = prices(p, menu).flatMap(price => lines(price, cardWidth - 8, 12, true));
        const illustrated = src?.alt.includes("صورة توضيحية") || src?.url.startsWith("/menu-art/karam/") || p.description?.includes("صورة توضيحية");
        return { image, name, details, rates, illustrated };
      }));
      const heights = cards.map(c => 55 + c.name.length * 7.2 + c.details.length * 5 + c.rates.length * 5.5 + 13);
      const height = Math.max(...heights);
      if (y > 57 && y + height > 277) startPage();
      cards.forEach((c, index) => {
        const x = index === 0 ? 108 : margin, right = x + cardWidth - 4;
        rect(x, y, cardWidth, height, paperWhite);
        if (c.image) pdf.addImage(c.image, "JPEG", x, y, cardWidth, 54.2);
        else {
          rect(x, y, cardWidth, 54.2, tint);
          if (logo) pdf.addImage(logo, "PNG", x + 26, y + 12, 37, 18.5);
          else label(title, right, y + 24, 12, true, dark);
        }
        if (c.illustrated && c.image) { rect(x + 1, y + 47, 23, 6, paperWhite); label("صورة توضيحية", x + 23, y + 51.5, 8); }
        let baseline = y + 62;
        label(c.name, right, baseline, 16, true);
        baseline += c.name.length * 7.2;
        if (c.details.length) label(c.details, right, baseline, 11);
        label(c.rates, right, baseline + c.details.length * 5 + 2, 12, true, dark);
      });
      completed += row.length;
      progress(`تجهيز ${numbers.format(completed)} من ${numbers.format(products.length)}`);
      y += height + 5;
    }
  }
  const name = ["منيو", title, branch].filter(Boolean).join(" - ").replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim();
  pdf.save(name + ".pdf");
  return missing;
}
