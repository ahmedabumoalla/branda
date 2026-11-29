import "server-only";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import qrcode from "qrcode-generator";
import { jsPDF } from "jspdf";

/** A5 at about 213 dpi: sharp enough for print, small enough for WhatsApp. */
const W = 1240;
const H = 1754;
// Fixed public files listed in FIXED_PUBLIC_FILES and the "/*" tracing include of next.config.ts
const FONT_BOLD = path.join(process.cwd(), "public/fonts/tajawal-bold.ttf");
const FONT_REGULAR = path.join(process.cwd(), "public/fonts/tajawal-regular.ttf");

type Palette = { primary: string; secondary: string; text: string };

function hex(value: string, fallback: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function shade(color: string, amount: number) {
  const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
  const mixed = channels.map(channel => Math.round(amount < 0 ? channel * (1 + amount) : channel + (255 - channel) * amount));
  return "#" + mixed.map(channel => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, "0")).join("");
}

function escapeMarkup(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function text(value: string, size: number, color: string, width: number, bold = true) {
  const rendered = await sharp({
    text: {
      text: `<span foreground="${color}">${escapeMarkup(value)}</span>`,
      font: `Tajawal ${bold ? "Bold" : "Regular"} ${size}`,
      fontfile: bold ? FONT_BOLD : FONT_REGULAR,
      width, align: "centre", rgba: true, dpi: 72, wrap: "word",
    },
  }).png().toBuffer();
  const meta = await sharp(rendered).metadata();
  return { input: rendered, width: meta.width ?? width, height: meta.height ?? size };
}

function qrSvg(url: string, size: number, dark: string) {
  const code = qrcode(0, "M");
  code.addData(url);
  code.make();
  const count = code.getModuleCount();
  const cell = size / count;
  let rects = "";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) rects += `<rect x="${(col * cell).toFixed(2)}" y="${(row * cell).toFixed(2)}" width="${(cell + 0.4).toFixed(2)}" height="${(cell + 0.4).toFixed(2)}"/>`;
    }
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><g fill="${dark}">${rects}</g></svg>`);
}

export type PrintSheetTexts = { headline: string; scan: string; promise: string; footer: string };

/** The loyalty sheet's own wording. Other sheets (the menu link) pass theirs. */
const LOYALTY_TEXTS: PrintSheetTexts = {
  headline: "بطاقة ولائك صارت في جوالك",
  scan: "امسح الباركود وأضف بطاقتك لمحفظة أبل أو قوقل",
  promise: "كل زيارة تقرّبك من مكافأتك",
  footer: "بطاقة الولاء من برندة",
};

/**
 * The printable loyalty barcode sheet a new brand receives: its logo, name and colours,
 * a QR code to the enrollment page, and no mention of the reward (the owner can change it).
 * With `texts` the same sheet carries another link, such as the brand's menu.
 */
export async function renderLoyaltyPrintSheet(input: { brandName: string; logo: Uint8Array | null; palette: Palette | null; enrollUrl: string; texts?: PrintSheetTexts }) {
  const texts = input.texts ?? LOYALTY_TEXTS;
  const base = hex(input.palette?.primary ?? "", "#2a1712");
  const dark = luminance(base) < 0.35;
  const second = hex(input.palette?.secondary ?? "", "#2a1712");
  const bg = dark ? base : luminance(second) < 0.2 ? second : shade(base, -0.72);
  const ink = "#FFF4E2";
  const gold = dark && luminance(hex(input.palette?.secondary ?? "", "#E8BF77")) > 0.3 ? hex(input.palette?.secondary ?? "", "#E8BF77") : "#E8BF77";
  const glow = shade(bg, 0.18);

  const rays = Array.from({ length: 28 }, (_, index) => {
    const angle = (index / 28) * Math.PI * 2;
    const x = 620 + Math.cos(angle) * 1400, y = 330 + Math.sin(angle) * 1400;
    return `<line x1="620" y1="330" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${gold}" stroke-opacity="0.06" stroke-width="18"/>`;
  }).join("");
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <radialGradient id="g" cx="50%" cy="27%" r="80%"><stop offset="0" stop-color="${glow}"/><stop offset="0.55" stop-color="${bg}"/><stop offset="1" stop-color="${shade(bg, -0.45)}"/></radialGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>
    ${rays}
    <rect x="44" y="44" width="${W - 88}" height="${H - 88}" rx="46" fill="none" stroke="${gold}" stroke-opacity="0.55" stroke-width="3"/>
    <rect x="64" y="64" width="${W - 128}" height="${H - 128}" rx="34" fill="none" stroke="${gold}" stroke-opacity="0.22" stroke-width="2"/>
    <circle cx="620" cy="330" r="236" fill="none" stroke="${gold}" stroke-width="5"/>
    <circle cx="620" cy="330" r="214" fill="#FFF8EE"/>
    <rect x="320" y="840" width="600" height="600" rx="42" fill="#FFFFFF"/>
    <rect x="320" y="840" width="600" height="600" rx="42" fill="none" stroke="${gold}" stroke-width="5"/>
  </svg>`);

  const layers: OverlayOptions[] = [];
  if (input.logo) {
    const logo = await sharp(input.logo).resize(300, 300, { fit: "inside" }).png().toBuffer();
    const meta = await sharp(logo).metadata();
    layers.push({ input: logo, left: Math.round(620 - (meta.width ?? 300) / 2), top: Math.round(330 - (meta.height ?? 300) / 2) });
  }
  const name = await text(input.brandName, 64, ink, 1040);
  layers.push({ input: name.input, left: Math.round((W - name.width) / 2), top: 600 });
  const headline = await text(texts.headline, 50, gold, 1040);
  layers.push({ input: headline.input, left: Math.round((W - headline.width) / 2), top: Math.min(600 + name.height + 22, 820 - headline.height) });
  layers.push({ input: qrSvg(input.enrollUrl, 520, "#1d120d"), left: 360, top: 880 });
  const scan = await text(texts.scan, 38, ink, 1100, false);
  layers.push({ input: scan.input, left: Math.round((W - scan.width) / 2), top: 1490 });
  const promise = await text(texts.promise, 44, gold, 980);
  layers.push({ input: promise.input, left: Math.round((W - promise.width) / 2), top: 1490 + scan.height + 16 });
  const footer = await text(texts.footer, 26, shade(ink, -0.35), 900, false);
  layers.push({ input: footer.input, left: Math.round((W - footer.width) / 2), top: H - 128 });

  const png = await sharp(background).composite(layers).png({ compressionLevel: 9 }).toBuffer();
  const pdf = new jsPDF({ unit: "mm", format: "a5", orientation: "portrait", compress: true });
  pdf.addImage(`data:image/png;base64,${png.toString("base64")}`, "PNG", 0, 0, 148, 210);
  return { png, pdf: Buffer.from(pdf.output("arraybuffer")) };
}
