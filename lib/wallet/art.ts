import "server-only";
import { STAMP_LOGO_VERSION, stampPaths } from "@/lib/loyalty/stamp-style";
import { brandStampStyle } from "@/lib/loyalty/brand-stamp-artwork";
import { walletStampLogoTint } from "./logo";
import { createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { walletBaseUrl } from "./config";
import { walletColors } from "./payload";
import type { WalletMember } from "./types";
import { createWalletArtifactCache, walletArtifactKey } from "./artifact-cache";
import { isMqas77Wallet, MQAS77_WALLET_VERSION, mqas77StampSvg } from "./mqas77-design";
import { mqas77Emblem } from "./mqas77-assets";
import { DHAM_MAX_STAMPS, DHAM_WALLET_VERSION, dhamCupsSvg, isDhamWallet } from "./dham-design";
import { dhamScene, dhamWordUri } from "./dham-assets";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { TRIPLE_C_CARD_VERSION, TRIPLE_C_SLUG, tripleCStampStrip } from "@/lib/loyalty/triple-c-card";
import { walletArtworkLabel, walletPointsSvg } from "./points-art";
import { POINTS_MAP_VERSION } from "@/lib/loyalty/reward-path";

const cachedArtwork = createWalletArtifactCache(12 * 1024 * 1024, 256, 300_000);

export const WALLET_ART_VERSION = "2026-11-08-uniform-stamps-v3";

export function walletArtToken(cardId: string) {
  const secret = process.env.WALLET_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("wallet_not_configured");
  return createHmac("sha256", secret).update(`wallet-stamp-art:v1:${cardId}`).digest("hex");
}

export function verifyWalletArtToken(cardId: string, token: string) {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(cardId) || !/^[a-f0-9]{64}$/i.test(token)) return false;
    return timingSafeEqual(Buffer.from(token), Buffer.from(walletArtToken(cardId)));
  } catch { return false; }
}

export function walletArtUrl(member: WalletMember) {
  const appearance = walletArtifactKey(JSON.stringify([walletColors(member), member.program.purchasesRequired, member.logoUrl, member.cafeName, member.bannerUrl, ...(member.experience?.frontOffer ? [member.experience.frontOffer] : []), ...((isMqas77Wallet(member.cafeSlug) && !member.program.autoLogo) ? [MQAS77_WALLET_VERSION] : [])]));
  const points = member.program.pointsProgram;
  const pointsVersion = points?.mode === "points" ? ":" + walletArtifactKey(JSON.stringify([POINTS_MAP_VERSION, member.card.availableLoyaltyPoints, points.credit ?? points.milestones])) : "";
  const selected = brandStampStyle(member.cafeSlug, member.program.stampStyle);
  // A logo stamp carries its rendition version so wallets fetch the improved artwork.
  const style = member.cafeSlug === TRIPLE_C_SLUG && !member.branchId ? TRIPLE_C_CARD_VERSION : isDhamWallet(member.cafeSlug) ? DHAM_WALLET_VERSION : selected === "brand" ? `brand:${STAMP_LOGO_VERSION}` : selected;
  const language = member.reading ?? member.language;
  const hasText = points?.mode === "points" || member.experience?.frontOffer;
  const locale = hasText && language && language !== "ar" ? `&lang=${language}` : "";
  return `${walletBaseUrl()}/api/wallet/art/${encodeURIComponent(member.card.id)}/${walletArtToken(member.card.id)}?v=${encodeURIComponent(`${WALLET_ART_VERSION}:${style}:${member.card.updatedAt}:${appearance}${pointsVersion}`)}${locale}`;
}

// All balances and reward names also remain accessible in the native pass fields.

/** brandLogo is one image for every slot, or one image per stamp colour. */
export function walletStampSvg(member: WalletMember, scale: 1 | 2 | 3 = 2, dark = false, brandLogo?: string | Record<string, string>) {
  const colors = walletColors(member);
  const required = Math.max(1, Math.min(100, Math.trunc(member.program.purchasesRequired) || 1));
  const earned = Math.max(0, Math.min(required, Math.trunc(member.card.stampsInCycle) || 0));
  const paper = dark ? colors.background : colors.foreground;
  const ink = dark ? colors.foreground : colors.background;
  const icon = (content: string, x: number, y: number, size: number, color: string) => `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${content}</g>`;
  const selected = brandStampStyle(member.cafeSlug, member.program.stampStyle);
  const stampIcon = `<path d="${stampPaths[selected === "brand" ? "ceramic" : selected]}"/>`;
  const logoFor = (color: string) => selected !== "brand" ? undefined : typeof brandLogo === "string" ? brandLogo : brandLogo?.[color];
  const stampAt = (x: number, y: number, size: number, color: string) => logoFor(color)
    ? `<image x="${x}" y="${y}" width="${size}" height="${size}" href="${logoFor(color)}"/>`
    : icon(stampIcon, x, y, size, color);
  let stamps: string;

  if (required > 30) {
    // Large programs use an honest proportional progress ring rather than
    // silently truncating their stamp target or rendering unreadably tiny icons.
    const circumference = 2 * Math.PI * 43;
    stamps = `<circle cx="187.5" cy="72" r="43" fill="none" stroke="${ink}" stroke-opacity=".14" stroke-width="4"/><circle cx="187.5" cy="72" r="43" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${circumference * earned / required} ${circumference}" transform="rotate(-90 187.5 72)"/>${stampAt(165.5, 50, 44, ink)}`;
  } else {
    const columns = required <= 5 ? required : required <= 10 ? Math.ceil(required / 2) : Math.min(10, Math.ceil(required / 3));
    const rows = Math.ceil(required / columns);
    const cell = Math.min(54, (331 - (columns - 1) * 10) / columns, (120 - (rows - 1) * 10) / rows);
    const top = (144 - (cell * rows + (rows - 1) * 10)) / 2;
    stamps = Array.from({ length: required }, (_, index) => {
      const row = Math.floor(index / columns);
      const rowCount = Math.min(columns, required - row * columns);
      const rowWidth = rowCount * cell + (rowCount - 1) * 10;
      const x = (375 + rowWidth) / 2 - cell - (index % columns) * (cell + 10);
      const y = top + row * (cell + 10);
      const filled = index < earned;
      const glyph = Math.min(29, cell * .6);
      const frame = `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="${Math.min(14, cell * .25)}" fill="${filled ? ink : paper}" stroke="${ink}" stroke-width="1"${filled ? "" : ' stroke-dasharray="2 3"'}/>`;
      const check = filled && cell >= 40 ? `<path d="m${x + cell - 13} ${y + 9} 2 2 4-4" fill="none" stroke="${paper}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>` : "";
      const stamp = stampAt(x + (cell - glyph) / 2, y + (cell - glyph) / 2, glyph, filled ? paper : ink);
      return frame + stamp + check;
    }).join("");
  }

  return `<svg width="${375 * scale}" height="${144 * scale}" viewBox="0 0 375 144" xmlns="http://www.w3.org/2000/svg"><rect width="375" height="144" fill="${paper}"/>${stamps}</svg>`;
}

async function baseStampArtwork(member: WalletMember, scale: 1 | 2 | 3 = 2, dark = false) {
  const points = member.program.pointsProgram;
  if (points?.mode === "points") {
    const { background, foreground, accent } = walletColors(member);
    const balance = member.card.availableLoyaltyPoints ?? 0;
    const key = walletArtifactKey(JSON.stringify([POINTS_MAP_VERSION, member.reading ?? member.language ?? "ar", member.currency, points.credit ?? points.milestones, balance, background, foreground, accent, scale, dark]));
    return cachedArtwork(key, async () => {
      const svg = await walletPointsSvg(points.milestones, balance, background, foreground, accent, scale, member.language, points.credit, member.currency, member.reading);
      return sharp(Buffer.from(svg)).png().toBuffer();
    });
  }
  if (member.bannerUrl && /^data:image\/webp;base64,[a-zA-Z0-9+/=]+$/.test(member.bannerUrl) && member.bannerUrl.length <= 500_000) {
    return cachedArtwork(walletArtifactKey(member.bannerUrl + scale), () => sharp(Buffer.from(member.bannerUrl!.split(",")[1], "base64"), { limitInputPixels: 16_000_000 }).resize(375 * scale, 144 * scale, { fit: "cover" }).png().toBuffer());
  }
  if (member.cafeSlug === TRIPLE_C_SLUG && !member.branchId) {
    const overlay = tripleCStampStrip(member.program.purchasesRequired, member.card.stampsInCycle, scale);
    return cachedArtwork(walletArtifactKey(TRIPLE_C_CARD_VERSION + overlay), async () => {
      const scene = await readFile(path.join(process.cwd(), "assets", "wallet", "triple-c-strip.webp"));
      return sharp(scene).resize(375 * scale, 144 * scale).composite([{ input: Buffer.from(overlay) }]).png().toBuffer();
    });
  }
  // DHAM's own card: the brand's desert scene with its paper cup as every stamp.
  if (isDhamWallet(member.cafeSlug) && member.program.purchasesRequired <= DHAM_MAX_STAMPS) {
    const cups = dhamCupsSvg(member, dhamWordUri(), scale);
    return cachedArtwork(walletArtifactKey(DHAM_WALLET_VERSION + cups), async () => sharp(await dhamScene(scale)).composite([{ input: Buffer.from(cups) }]).png().toBuffer());
  }
  if ((isMqas77Wallet(member.cafeSlug) && !member.program.autoLogo) && member.program.purchasesRequired <= 10) {
    const emblem = `data:image/png;base64,${(await mqas77Emblem()).toString("base64")}`;
    const artwork = mqas77StampSvg(member, emblem, scale, dark);
    return cachedArtwork(walletArtifactKey(artwork), () => sharp(Buffer.from(artwork)).png().toBuffer());
  }
  // Each slot colour gets its own tinted stencil, so the logo contrasts in filled and empty stamps alike.
  const colors = walletColors(member);
  const tints = brandStampStyle(member.cafeSlug, member.program.stampStyle) === "brand" && member.logoUrl ? [colors.background, colors.foreground] : [];
  const logo = tints.length ? Object.fromEntries(await Promise.all(tints.map(async (color) =>
    [color, `data:image/png;base64,${(await walletStampLogoTint(member, color)).toString("base64")}`] as const))) : undefined;
  const svg = walletStampSvg(member, scale, dark, logo);
  return cachedArtwork(walletArtifactKey(svg), () => sharp(Buffer.from(svg)).png().toBuffer());
}

export async function walletStampArtwork(member: WalletMember, scale: 1 | 2 | 3 = 2, dark = false) {
  const base = await baseStampArtwork(member, scale, dark);
  const offer = member.experience?.frontOffer;
  if (!offer || !/[\p{L}\p{N}\p{P}\p{S}]/u.test(offer)) return base;

  const colors = walletColors(member);
  const paper = dark || member.program.pointsProgram?.mode === "points" ? colors.background : colors.foreground;
  const key = walletArtifactKey(JSON.stringify(["front-offer-v1", walletArtifactKey(base), offer, paper, scale]));
  return cachedArtwork(key, async () => {
    const caption = await walletArtworkLabel(offer, 18, "#ffffff", 345, 187.5, 118);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${375 * scale}" height="${144 * scale}" viewBox="0 0 375 144">
      <rect width="375" height="144" fill="${paper}"/>
      <image width="375" height="110" preserveAspectRatio="xMidYMid meet" xlink:href="data:image/png;base64,${base.toString("base64")}"/>
      <rect y="110" width="375" height="34" fill="#231f20"/>${caption}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
  });
}
