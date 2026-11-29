import "server-only";
import sharp from "sharp";
import { clearUniformLogoBackground } from "./logo-transparency";
import { readableBrandForeground } from "@/lib/loyalty/approved-design";

export type LogoPalette = { primary: string; secondary: string; text: string };

export async function prepareLoyaltyLogo(input: Uint8Array) {
  if (!input.byteLength || input.byteLength > 10 * 1024 * 1024) throw new Error("اختر صورة شعار لا تتجاوز 10 ميجابايت");
  // Decode locally and publish only raster pixels, never the uploaded SVG/document.
  const source = Buffer.from(input).toString("utf8");
  if (/<svg\b/i.test(source) && /<!DOCTYPE|<!ENTITY|href\s*=\s*["'](?!#)|url\s*\(\s*["']?\s*(?:https?:|file:|\/\/|data:)|<image\b|<script\b|<foreignObject\b/i.test(source)) {
    throw new Error("احفظ الشعار كصورة SVG مستقلة دون روابط خارجية أو ارفعه بصيغة PNG");
  }
  try {
    // Print-size artwork (6000 px and more) is common: read its size first so the owner gets a clear answer.
    const dimensions = await sharp(input, { limitInputPixels: false, pages: 1 }).metadata();
    if ((dimensions.width ?? 0) * (dimensions.height ?? 0) > MAX_LOGO_PIXELS) throw new LogoMessage("أبعاد الصورة كبيرة جدًا صغّر أطول ضلع إلى 4000 بكسل أو أقل ثم ارفعها");
    // A very detailed logo is tried at smaller sizes before it is refused.
    for (const size of [640, 512, 400]) {
      const prepared = await renderLogo(input, size);
      if (prepared) return prepared;
    }
    throw new LogoMessage("تفاصيل الشعار كثيرة جدًا ارفع نسخة أبسط أو بألوان أقل");
  } catch (error) {
    if (error instanceof LogoMessage) throw error;
    throw new Error("تعذر تجهيز الشعار استخدم صورة PNG أو JPG أو WebP أو SVG أو GIF أو TIFF أو AVIF واضحة");
  }
}

// Design exports of 8192 px a side are common, so the ceiling sits above them.
const MAX_LOGO_PIXELS = 120_000_000;
/** A failure whose text is written for the owner and may be shown as is. */
class LogoMessage extends Error {}

async function renderLogo(input: Uint8Array, size: number) {
  {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_LOGO_PIXELS, pages: 1 }).rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixels = new Uint8ClampedArray(data);
    const backdrop = [pixels[0], pixels[1], pixels[2]];
    const backgroundRemoved = clearUniformLogoBackground(pixels, info.width, info.height);
    const bins = new Map<string, { count: number; r: number; g: number; b: number }>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 32) continue;
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      const key = [r, g, b].map(n => Math.round(n / 24)).join(":");
      const bin = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bin.count++; bin.r += r; bin.g += g; bin.b += b; bins.set(key, bin);
    }
    const colors = [...bins.values()].sort((a, b) => b.count - a.count).map(bin => ({ count: bin.count, rgb: [bin.r, bin.g, bin.b].map(n => Math.round(n / bin.count)) }));
    if (!colors.length) throw new Error("empty_logo");
    const chromatic = colors.filter(c => Math.max(...c.rgb) - Math.min(...c.rgb) > 40 && c.count > info.width * info.height * .002);
    const main = chromatic[0] ?? colors[0];
    const hex = (rgb: number[]) => `#${rgb.map(n => n.toString(16).padStart(2, "0")).join("")}`;
    // A colored backdrop is part of the identity even after making the logo transparent.
    // Keep the actual hue; choose readable ink instead of washing dark brands to white.
    const coloredBackdrop = backgroundRemoved && Math.max(...backdrop) - Math.min(...backdrop) > 8;
    const primary = hex(coloredBackdrop ? backdrop : main.rgb);
    const secondary = hex(main.rgb);
    const palette: LogoPalette = { primary, secondary, text: readableBrandForeground(primary) };
    const bytes = await sharp(Buffer.from(pixels), { raw: { width: info.width, height: info.height, channels: 4 } }).webp({ lossless: true }).toBuffer();
    if (bytes.length > 350_000) return null;
    return { dataUrl: `data:image/webp;base64,${bytes.toString("base64")}`, palette, backgroundRemoved, width: info.width, height: info.height };
  }
}
