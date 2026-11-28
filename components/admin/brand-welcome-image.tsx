"use client";

import { useState } from "react";
import { ImageDown } from "lucide-react";
import s from "./brand-details.module.css";

type Format = { id: "post" | "story"; width: number; height: number; label: string };
const FORMATS: Format[] = [
  { id: "post", width: 1080, height: 1350, label: "منشور انستقرام" },
  { id: "story", width: 1080, height: 1920, label: "ستوري وتيك توك" },
];

const GOLD = "#f0c568", GOLD_DEEP = "#d9a33f", CREAM = "#fcf8f3", ESPRESSO = "#311912";
const FONT = "BrandaWelcome";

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

/** Seeded random so the same brand always gets the same sparkle layout. */
function seeded(text: string) {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

/** Average brightness of the visible logo, to choose a plate it stands out on. */
function logoIsLight(image: HTMLImageElement) {
  const probe = document.createElement("canvas"); probe.width = 96; probe.height = 96;
  const ctx = probe.getContext("2d", { willReadFrequently: true })!;
  const scale = Math.min(96 / image.naturalWidth, 96 / image.naturalHeight);
  ctx.drawImage(image, 0, 0, image.naturalWidth * scale, image.naturalHeight * scale);
  const { data } = ctx.getImageData(0, 0, 96, 96);
  let sum = 0, count = 0, opaque = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    opaque++;
    sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; count++;
  }
  // A logo on its own filled square keeps its own backdrop: a cream plate suits it
  if (!count || opaque > 96 * 96 * 0.9) return false;
  return sum / count > 170;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, maxWidth: number) {
  let current = size;
  do { ctx.font = `${weight} ${current}px ${FONT}, Tahoma, sans-serif`; current -= 2; } while (ctx.measureText(text).width > maxWidth && current > 28);
}

async function drawWelcome(format: Format, name: string, slug: string, logoUrl?: string | null) {
  await loadFonts();
  const { width: W, height: H } = format;
  const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const random = seeded(slug || name);
  const story = format.id === "story";
  const cy = story ? 820 : 560, R = story ? 270 : 220;

  // Deep espresso and wine, lit from the medallion
  const bg = ctx.createRadialGradient(W / 2, cy, 40, W / 2, cy, H * 0.9);
  bg.addColorStop(0, "#7a2a1c"); bg.addColorStop(0.42, "#3d140d"); bg.addColorStop(1, "#120604");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // Gold rays behind the medallion
  ctx.save(); ctx.translate(W / 2, cy); ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 24; i++) {
    const angle = (i / 24) * Math.PI * 2 + random() * 0.05, spread = 0.035 + random() * 0.03, len = H * (0.55 + random() * 0.35);
    const ray = ctx.createLinearGradient(0, 0, Math.cos(angle) * len, Math.sin(angle) * len);
    ray.addColorStop(0, "rgba(240,197,104,0.17)"); ray.addColorStop(1, "rgba(240,197,104,0)");
    ctx.fillStyle = ray; ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.arc(0, 0, len, angle - spread, angle + spread); ctx.closePath(); ctx.fill();
  }
  ctx.restore();

  // Glow, then floating embers
  const glow = ctx.createRadialGradient(W / 2, cy, R * 0.6, W / 2, cy, R * 2.3);
  glow.addColorStop(0, "rgba(240,197,104,0.45)"); glow.addColorStop(1, "rgba(240,197,104,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 90; i++) {
    const x = random() * W, y = random() * H, r = 1 + random() * (random() > 0.85 ? 5 : 2.4), a = 0.25 + random() * 0.6;
    const ember = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
    ember.addColorStop(0, `rgba(255,214,140,${a})`); ember.addColorStop(1, "rgba(255,214,140,0)");
    ctx.fillStyle = ember; ctx.beginPath(); ctx.arc(x, y, r * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.direction = "rtl";

  // Eyebrow with gold rules
  const eyebrowY = story ? 330 : 150;
  ctx.font = `700 40px ${FONT}, Tahoma, sans-serif`; ctx.fillStyle = GOLD;
  const eyebrow = "عضو جديد في عائلة برندة";
  ctx.fillText(eyebrow, W / 2, eyebrowY);
  const ew = ctx.measureText(eyebrow).width / 2 + 34;
  for (const side of [-1, 1]) {
    const line = ctx.createLinearGradient(W / 2 + side * ew, 0, W / 2 + side * (ew + 150), 0);
    line.addColorStop(0, "rgba(240,197,104,0.9)"); line.addColorStop(1, "rgba(240,197,104,0)");
    ctx.fillStyle = line; ctx.fillRect(Math.min(W / 2 + side * ew, W / 2 + side * (ew + 150)), eyebrowY - 1.5, 150, 3);
  }

  // Medallion with the brand's logo
  let logo: HTMLImageElement | null = null;
  if (logoUrl) logo = await loadImage(logoUrl, true).catch(() => null);
  if (!logo && slug) logo = await loadImage(`/api/wallet/brand/${encodeURIComponent(slug)}/logo`).catch(() => null);
  let light = false;
  try { light = logo ? logoIsLight(logo) : false; } catch { logo = null; }
  ctx.save(); ctx.shadowColor = "rgba(240,197,104,0.55)"; ctx.shadowBlur = 80;
  const plate = ctx.createRadialGradient(W / 2, cy - R * 0.3, R * 0.1, W / 2, cy, R);
  if (light) { plate.addColorStop(0, "#4a281d"); plate.addColorStop(1, ESPRESSO); } else { plate.addColorStop(0, "#ffffff"); plate.addColorStop(1, "#f2e7d9"); }
  ctx.fillStyle = plate; ctx.beginPath(); ctx.arc(W / 2, cy, R, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  const ring = ctx.createLinearGradient(W / 2 - R, cy - R, W / 2 + R, cy + R);
  ring.addColorStop(0, "#fff0c4"); ring.addColorStop(0.45, GOLD_DEEP); ring.addColorStop(0.7, "#fbe3a1"); ring.addColorStop(1, "#a8761f");
  ctx.strokeStyle = ring; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(W / 2, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "rgba(240,197,104,0.55)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(W / 2, cy, R + 26, 0, Math.PI * 2); ctx.stroke();
  for (let i = 0; i < 4; i++) { const angle = i * Math.PI / 2 - Math.PI / 2, x = W / 2 + Math.cos(angle) * (R + 26), y = cy + Math.sin(angle) * (R + 26); ctx.fillStyle = GOLD; ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 9, y); ctx.lineTo(x, y + 9); ctx.lineTo(x - 9, y); ctx.closePath(); ctx.fill(); }
  if (logo) {
    const box = R * 1.32, scale = Math.min(box / logo.naturalWidth, box / logo.naturalHeight);
    const lw = logo.naturalWidth * scale, lh = logo.naturalHeight * scale;
    ctx.save(); ctx.beginPath(); ctx.arc(W / 2, cy, R - 8, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(logo, W / 2 - lw / 2, cy - lh / 2, lw, lh); ctx.restore();
  } else {
    fitText(ctx, name, 700, 110, R * 1.5); ctx.fillStyle = ESPRESSO; ctx.fillText(name, W / 2, cy + 6);
  }

  // Brand name, the welcome line and the promise
  const nameY = cy + R + (story ? 150 : 105);
  fitText(ctx, name, 700, 88, W - 140);
  ctx.fillStyle = CREAM; ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 24; ctx.fillText(name, W / 2, nameY); ctx.shadowBlur = 0;
  const headline = "حيّاكم الله بين أهلكم";
  ctx.font = `700 ${story ? 74 : 66}px ${FONT}, Tahoma, sans-serif`;
  const hw = ctx.measureText(headline).width / 2;
  const goldText = ctx.createLinearGradient(W / 2 - hw, 0, W / 2 + hw, 0);
  goldText.addColorStop(0, "#fbe3a1"); goldText.addColorStop(0.5, GOLD_DEEP); goldText.addColorStop(1, "#fff0c4");
  ctx.fillStyle = goldText; ctx.fillText(headline, W / 2, nameY + (story ? 120 : 96));
  ctx.font = `400 ${story ? 42 : 38}px ${FONT}, Tahoma, sans-serif`; ctx.fillStyle = "rgba(252,248,243,0.82)";
  ctx.fillText("من اليوم وفاء عملائكم له مكان يحفظه", W / 2, nameY + (story ? 210 : 172));

  // Branda signature
  const branda = await loadImage("/brand/branda-logo-dark.png").catch(() => null);
  const footY = H - (story ? 260 : 140);
  ctx.fillStyle = "rgba(240,197,104,0.45)"; ctx.fillRect(W / 2 - 120, footY - (story ? 70 : 78), 240, 2);
  if (branda) { const bw = story ? 230 : 200, bh = bw * branda.naturalHeight / branda.naturalWidth; ctx.drawImage(branda, W / 2 - bw / 2, footY - bh / 2 + 10, bw, bh); }
  ctx.font = `400 28px ${FONT}, Tahoma, sans-serif`; ctx.fillStyle = "rgba(252,248,243,0.6)"; ctx.direction = "ltr";
  ctx.fillText("barndaksa.com", W / 2, footY + (story ? 95 : 84));

  return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("blob")), "image/png"));
}

export function BrandWelcomeImage({ name, slug, logoUrl }: { name: string; slug: string; logoUrl?: string | null }) {
  const [busy, setBusy] = useState<Format["id"] | null>(null);
  const [error, setError] = useState("");
  async function download(format: Format) {
    if (busy) return;
    setBusy(format.id); setError("");
    try {
      const blob = await drawWelcome(format, name, slug, logoUrl);
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href; link.download = `ترحيب ${name} - ${format.label}.png`; link.click();
      setTimeout(() => URL.revokeObjectURL(href), 2000);
    } catch {
      setError("تعذر تجهيز صورة الترحيب حاول مرة أخرى");
    } finally { setBusy(null); }
  }
  return <section className={s.welcomeImage} aria-label="صورة الترحيب">
    <div><h3>صورة الترحيب</h3><p>بهوية برندة وشعار العلامة جاهزة للنشر في حساباتنا</p></div>
    <div className={s.welcomeImageActions}>{FORMATS.map(format => <button key={format.id} type="button" className={s.textButton} disabled={Boolean(busy)} aria-busy={busy === format.id} onClick={() => void download(format)}>
      <ImageDown aria-hidden="true" />{busy === format.id ? "جار التجهيز" : format.label}
    </button>)}</div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
