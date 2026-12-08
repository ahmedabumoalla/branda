"use client";

import { useState } from "react";
import { ImageDown } from "lucide-react";
import QRCode from "qrcode-generator";
import { getWelcomeCardColors } from "@/app/actions/admin-welcome-image";
import s from "./brand-details.module.css";

type Format = { id: "post" | "story"; width: number; height: number; label: string };
const FORMATS: Format[] = [
  { id: "post", width: 1080, height: 1350, label: "منشور انستقرام" },
  { id: "story", width: 1080, height: 1920, label: "ستوري وتيك توك" },
];
type CardColors = { background: string; foreground: string; accent: string };
const SAMPLE_COLORS: CardColors = { background: "#733a27", foreground: "#ffffff", accent: "#e6c48a" };

const FONT = "BrandaWelcome";
const SITE = "https://barndaksa.com";
// The user's design of 2026-12-08, drawn at 1080×1920: backdrop, phone and Branda band come from the template image
const TEMPLATE = "/brand/welcome/story-bg.webp", BUBBLE = "/brand/welcome/bubble.webp", BUBBLE_AT = { x: 712, y: 1076 };
const SCREEN = { x: 311, y: 907, right: 756, bottom: 1697, radius: 65 };
const LOGO_BOX = { cx: 540, cy: 530, width: 420, height: 220 };

let fontsReady: Promise<void> | null = null;
function loadFonts() {
  fontsReady ??= (async () => {
    const faces = [new FontFace(FONT, "url(/fonts/tajawal-bold.ttf)", { weight: "700" }), new FontFace(FONT, "url(/fonts/tajawal-regular.ttf)", { weight: "400" })];
    for (const face of await Promise.all(faces.map(face => face.load()))) document.fonts.add(face);
  })().catch(() => { fontsReady = null; });
  return fontsReady;
}

function loadImage(src: string, crossOrigin = false) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image"));
    image.src = src;
  });
}

/** Seeded random so the same brand always gets the same card number. */
function seeded(text: string) {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

function rgb(hex: string) {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] ?? "733a27";
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16));
}
const luminance = (hex: string) => { const [r, g, b] = rgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
const mix = (hex: string, toward: number, amount: number) => `rgb(${rgb(hex).map(c => Math.round(c + (toward - c) * amount)).join(",")})`;

/** How the logo looks: mostly light marks, or a filled square that carries its own backdrop. */
function logoLook(image: HTMLImageElement) {
  const probe = document.createElement("canvas"); probe.width = 96; probe.height = 96;
  const ctx = probe.getContext("2d", { willReadFrequently: true })!;
  const scale = Math.min(96 / image.naturalWidth, 96 / image.naturalHeight);
  ctx.drawImage(image, 0, 0, image.naturalWidth * scale, image.naturalHeight * scale);
  const { data } = ctx.getImageData(0, 0, 96, 96);
  let sum = 0, count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; count++;
  }
  const filled = count > Math.floor(image.naturalWidth * scale) * Math.floor(image.naturalHeight * scale) * 0.9;
  return { light: count > 0 && !filled && sum / count > 170, filled };
}

function fitText(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number) {
  let current = size;
  do { ctx.font = `${weight} ${current}px ${FONT}, Tahoma, sans-serif`; current -= 1; } while (ctx.measureText(text).width > maxWidth && current > 10);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: [number, number, number, number]) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}

/** Draws an image inside a box, keeping its proportions; a filled square logo gets rounded corners. */
function drawLogo(ctx: CanvasRenderingContext2D, logo: HTMLImageElement, cx: number, cy: number, maxW: number, maxH: number, filled: boolean, radius: number) {
  const scale = Math.min(maxW / logo.naturalWidth, maxH / logo.naturalHeight);
  const w = logo.naturalWidth * scale, h = logo.naturalHeight * scale;
  ctx.save();
  if (filled) { roundRect(ctx, cx - w / 2, cy - h / 2, w, h, [radius, radius, radius, radius]); ctx.clip(); }
  ctx.drawImage(logo, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
  return { w, h };
}

/** A coffee cup line icon, as on the stamps of the design. */
function cup(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string) {
  ctx.save(); ctx.translate(cx, cy); ctx.scale(size, size);
  ctx.strokeStyle = color; ctx.lineWidth = 0.075; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(-0.4, -0.06); ctx.lineTo(0.26, -0.06); ctx.lineTo(0.2, 0.26); ctx.quadraticCurveTo(0.18, 0.34, 0.1, 0.34); ctx.lineTo(-0.24, 0.34); ctx.quadraticCurveTo(-0.32, 0.34, -0.34, 0.26); ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.arc(0.3, 0.1, 0.1, -Math.PI / 2, Math.PI / 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-0.5, 0.45); ctx.lineTo(0.4, 0.45); ctx.stroke();
  for (const x of [-0.22, -0.07, 0.08]) { ctx.beginPath(); ctx.moveTo(x, -0.18); ctx.quadraticCurveTo(x - 0.06, -0.26, x, -0.33); ctx.quadraticCurveTo(x + 0.06, -0.4, x, -0.48); ctx.stroke(); }
  ctx.restore();
}

/** The brand's loyalty card on the phone screen, in the brand's own colours. */
function drawCard(ctx: CanvasRenderingContext2D, colors: CardColors, name: string, slug: string, logo: HTMLImageElement | null) {
  const { x, y, right, bottom, radius } = SCREEN, w = right - x;
  const bg = colors.background, fg = colors.foreground, darkCard = luminance(bg) < 0.55;
  ctx.save();
  roundRect(ctx, x - 1, y - 1, w + 2, bottom - y + 2, [radius, radius, 0, 0]); ctx.clip();
  ctx.fillStyle = mix(bg, 255, 0.93); ctx.fillRect(x - 1, y - 1, w + 2, bottom - y + 2);
  // Top panel: title, stamps count and the brand's line
  ctx.fillStyle = bg; roundRect(ctx, x - 1, y - 1, w + 2, 1166 - y, [0, 0, 46, 46]); ctx.fill();
  ctx.textBaseline = "middle"; ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.fillStyle = fg;
  ctx.font = `700 22px ${FONT}, Tahoma, sans-serif`; ctx.fillText("بطاقة الولاء", 730, 1006);
  ctx.font = `400 18px ${FONT}, Tahoma, sans-serif`; ctx.globalAlpha = 0.9; ctx.fillText("الأختام", 729, 1043);
  ctx.direction = "ltr"; ctx.fillText("1/5", 729, 1068); ctx.globalAlpha = 1; ctx.direction = "rtl";
  ctx.textAlign = "center"; fitText(ctx, `استمتع بمكافأتك القادمة مع ${name}`, 400, 17, 380); ctx.fillText(`استمتع بمكافأتك القادمة مع ${name}`, 533, 1112);
  if (logo) {
    const look = logoLook(logo);
    const needsPlate = !look.filled && (darkCard ? !look.light : look.light);
    if (needsPlate) { ctx.fillStyle = darkCard ? "#ffffff" : bg; roundRect(ctx, 340, 982, 92, 56, [14, 14, 14, 14]); ctx.fill(); }
    drawLogo(ctx, logo, 386, 1010, needsPlate ? 78 : 92, needsPlate ? 44 : 56, look.filled, 10);
  } else {
    ctx.textAlign = "left"; fitText(ctx, name, 700, 20, 150); ctx.fillText(name, 342, 1010); ctx.textAlign = "center";
  }
  // Five stamps, the first one earned
  [688, 611, 534, 458, 381].forEach((cx, index) => {
    const cy = 1228, r = 30;
    if (index === 0) {
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      cup(ctx, cx, cy, 34, fg);
      ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(cx + 21, cy - 22, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = bg; ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(cx + 17.5, cy - 22); ctx.lineTo(cx + 20.5, cy - 19); ctx.lineTo(cx + 25, cy - 25); ctx.stroke();
    } else {
      ctx.strokeStyle = bg; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.arc(cx, cy, r - 1, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      cup(ctx, cx, cy, 34, bg);
    }
  });
  // Bottom panel: name, rewards, QR and card number
  ctx.fillStyle = bg; roundRect(ctx, x - 1, 1283, w + 2, bottom - 1283 + 2, [46, 46, 0, 0]); ctx.fill();
  ctx.fillStyle = fg; ctx.textAlign = "right";
  ctx.font = `700 17px ${FONT}, Tahoma, sans-serif`; ctx.fillText("الاسم", 729, 1322); ctx.fillText("المكافآت المتاحة", 462, 1322);
  ctx.font = `400 17px ${FONT}, Tahoma, sans-serif`; ctx.fillText("عميل مميز", 729, 1352); ctx.fillText("🎁 1 مكافأة متاحة", 462, 1352);
  const qr = QRCode(0, "M"); qr.addData(`${SITE}/loyalty/${slug}`); qr.make();
  const count = qr.getModuleCount(), size = 128, cell = size / count, qx = 537 - size / 2, qy = 1408;
  ctx.fillStyle = fg;
  for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) if (qr.isDark(row, col)) ctx.fillRect(qx + col * cell, qy + row * cell, cell + 0.4, cell + 0.4);
  const random = seeded(slug || name);
  ctx.textAlign = "center"; ctx.direction = "ltr"; ctx.font = `400 15px ${FONT}, Tahoma, sans-serif`; ctx.globalAlpha = 0.9;
  ctx.fillText(String(100000 + Math.floor(random() * 899999)), 537, 1556); ctx.globalAlpha = 1; ctx.direction = "rtl";
  ctx.restore();
  // Camera island back on top of the card
  ctx.fillStyle = "#050505"; roundRect(ctx, 458, 920, 151, 44, [22, 22, 22, 22]); ctx.fill();
  ctx.fillStyle = "#1b1f3a"; ctx.beginPath(); ctx.arc(588, 942, 6, 0, Math.PI * 2); ctx.fill();
}

async function drawStory(name: string, slug: string, logoUrl: string | null | undefined, colors: CardColors) {
  await loadFonts();
  const canvas = document.createElement("canvas"); canvas.width = 1080; canvas.height = 1920;
  const ctx = canvas.getContext("2d")!;
  const [template, bubble] = await Promise.all([loadImage(TEMPLATE), loadImage(BUBBLE)]);
  ctx.drawImage(template, 0, 0, 1080, 1920);
  let logo: HTMLImageElement | null = null;
  if (logoUrl) logo = await loadImage(logoUrl, true).catch(() => null);
  if (!logo && slug) logo = await loadImage(`/api/wallet/brand/${encodeURIComponent(slug)}/logo`).catch(() => null);
  let look = { light: false, filled: false };
  try { if (logo) look = logoLook(logo); } catch { logo = null; }
  // The brand's logo where the sample brand stood
  const { cx, cy, width, height } = LOGO_BOX;
  if (logo) {
    if (look.light && luminance(colors.background) < 0.5) {
      // A light logo would vanish on the white backdrop: drawn in the brand's own card colour, as in the design
      const tinted = document.createElement("canvas"); tinted.width = logo.naturalWidth; tinted.height = logo.naturalHeight;
      const tctx = tinted.getContext("2d")!;
      tctx.drawImage(logo, 0, 0); tctx.globalCompositeOperation = "source-in"; tctx.fillStyle = colors.background; tctx.fillRect(0, 0, tinted.width, tinted.height);
      const scale = Math.min(width / tinted.width, height / tinted.height), w = tinted.width * scale, h = tinted.height * scale;
      ctx.drawImage(tinted, cx - w / 2, cy - h / 2, w, h);
    } else if (look.light) {
      const plateW = width * 0.9, plateH = height;
      ctx.save(); ctx.shadowColor = "rgba(49,25,18,0.25)"; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
      ctx.fillStyle = colors.background; roundRect(ctx, cx - plateW / 2, cy - plateH / 2, plateW, plateH, [36, 36, 36, 36]); ctx.fill(); ctx.restore();
      drawLogo(ctx, logo, cx, cy, plateW - 70, plateH - 60, false, 0);
    } else {
      if (look.filled) { ctx.save(); ctx.shadowColor = "rgba(49,25,18,0.22)"; ctx.shadowBlur = 28; ctx.shadowOffsetY = 10; }
      drawLogo(ctx, logo, cx, cy, width, height, look.filled, 28);
      if (look.filled) ctx.restore();
    }
  } else {
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.direction = "rtl"; ctx.fillStyle = "#311912";
    fitText(ctx, name, 700, 110, width); ctx.fillText(name, cx, cy);
  }
  drawCard(ctx, colors, name, slug, logo);
  ctx.drawImage(bubble, BUBBLE_AT.x, BUBBLE_AT.y);
  return canvas;
}

async function drawWelcome(format: Format, name: string, slug: string, logoUrl: string | null | undefined, colors: CardColors) {
  const story = await drawStory(name, slug, logoUrl, colors);
  let canvas = story;
  if (format.id === "post") {
    // Same design scaled to the post height, the backdrop columns stretched to the sides
    canvas = document.createElement("canvas"); canvas.width = format.width; canvas.height = format.height;
    const ctx = canvas.getContext("2d")!;
    const w = Math.round(1080 * format.height / 1920), left = Math.floor((format.width - w) / 2);
    ctx.drawImage(story, 60, 0, 1, 1920, 0, 0, left + 2, format.height);
    ctx.drawImage(story, 60, 0, 1, 1920, left + w - 2, 0, format.width - left - w + 2, format.height);
    ctx.drawImage(story, left, 0, w, format.height);
  }
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("blob")), "image/png"));
}

export function BrandWelcomeImage({ cafeId, name, slug, logoUrl }: { cafeId: string; name: string; slug: string; logoUrl?: string | null }) {
  const [busy, setBusy] = useState<Format["id"] | null>(null);
  const [error, setError] = useState("");
  async function download(format: Format) {
    if (busy) return;
    setBusy(format.id); setError("");
    try {
      const colors = await getWelcomeCardColors(cafeId, slug).catch(() => SAMPLE_COLORS);
      const blob = await drawWelcome(format, name, slug, logoUrl, colors);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href; link.download = `ترحيب ${name} - ${format.label}.png`; link.click();
      setTimeout(() => URL.revokeObjectURL(href), 2000);
    } catch {
      setError("تعذر تجهيز صورة الترحيب حاول مرة أخرى");
    } finally { setBusy(null); }
  }
  return <section className={s.welcomeImage} aria-label="صورة الترحيب">
    <div><h3>صورة الترحيب</h3><p>بتصميم برندة وشعار العلامة وبطاقتها جاهزة للنشر في حساباتنا</p></div>
    <div className={s.welcomeImageActions}>{FORMATS.map(format => <button key={format.id} type="button" className={s.welcomeImageButton} disabled={Boolean(busy)} aria-busy={busy === format.id} onClick={() => void download(format)}>
      <ImageDown aria-hidden="true" />{busy === format.id ? "جار التجهيز" : format.label}
    </button>)}</div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
