import type { WalletMember } from "./types";

/**
 * DHAM's own wallet card (user's word of 2026-12-02, on the owner's request with their poster and their cup): the
 * banner is the desert scene of the brand's poster and every stamp is the brand's paper cup. The scene and the
 * word on the cup come from the pictures the owner sent (`dham-assets.ts`). Balances, the reward and each
 * customer's code stay native wallet fields: this is decoration only.
 *
 * The owner's correction after seeing it on a phone the same day: a stamp that is not earned yet is the same cup
 * with its name, clear but switched off, and an earned stamp is the cup lit up. Never an empty outline.
 */
export const DHAM_WALLET_SLUG = "brand-1d87fe69a6b2";
export const DHAM_WALLET_VERSION = "dham-desert-20261202-v3";
/**
 * The card's body is the sunset sky at the top edge of its banner, with the brown of the brand's logo for the
 * writing (user's word of 2026-12-02: «خله برتقالي»). Set here because an account with an automatic logo takes
 * its card colours from the logo's palette, which made this card brown.
 */
export const DHAM_WALLET_COLORS = { background: "#f7a368", foreground: "#4a2413", accent: "#8a3f1b" };
/** The line beside the logo, as the brand writes it under its name. */
export const DHAM_WALLET_TAGLINE = "COFFEE & MORE";
/** Up to this many stamps the cups are drawn; a longer card falls back to the platform's own artwork. */
export const DHAM_MAX_STAMPS = 10;
export const isDhamWallet = (slug: string) => slug === DHAM_WALLET_SLUG;

type Slot = { x: number; y: number; width: number };
/** All the cups need to know about a card: how many stamps it takes and how many are earned. */
export type DhamProgress = { program: Pick<WalletMember["program"], "purchasesRequired">; card: Pick<WalletMember["card"], "stampsInCycle"> };

/** Where each cup stands on the 375 by 144 banner, first stamp first. Right to left, as the card is read. */
export function dhamCupSlots(required: number): Slot[] {
  const count = Math.max(1, Math.min(DHAM_MAX_STAMPS, Math.trunc(required) || 1));
  if (count <= 6) {
    // The open desert on the right of the scene: one or two rows beside the truck.
    const rows = count <= 2 ? 1 : 2, columns = Math.ceil(count / rows);
    const width = columns <= 2 ? 36 : 30, height = width * 1.35, gapX = 12, gapY = 10;
    const top = (144 - (rows * height + (rows - 1) * gapY)) / 2;
    const right = 375 - (columns <= 2 ? 26 : 16);
    return Array.from({ length: count }, (_, index) => {
      const row = Math.floor(index / columns), column = index % columns;
      return { x: right - width - column * (width + gapX), y: top + row * (height + gapY), width };
    });
  }
  // A longer card: one row across the sky, above the truck.
  const gap = 8, width = Math.min(26, (347 - (count - 1) * gap) / count);
  const rowWidth = count * width + (count - 1) * gap;
  return Array.from({ length: count }, (_, index) => ({ x: (375 + rowWidth) / 2 - width - index * (width + gap), y: 8, width }));
}

/** The cups alone on a clear background, to be laid over the scene. `word` is the DHAM word as a data URI. */
export function dhamCupsSvg(member: DhamProgress, word: string, scale: 1 | 2 | 3): string {
  const required = Math.max(1, Math.min(DHAM_MAX_STAMPS, Math.trunc(member.program.purchasesRequired) || 1));
  const earned = Math.max(0, Math.min(required, Math.trunc(member.card.stampsInCycle) || 0));
  const cups = dhamCupSlots(required).map((slot, index) => {
    const filled = index < earned;
    const k = slot.width / 40;
    const body = "M4.2 6.2H35.8L31.6 49.2H8.4Z";
    const base = "M8.1 46.2H31.9L31.4 51.4Q31.3 52.6 30 52.6H10Q8.7 52.6 8.6 51.4Z";
    const name = `<image x="9.2" y="21.2" width="21.6" height="4.75" preserveAspectRatio="xMidYMid meet" href="${word}"`;
    return `<g data-stamp="${index + 1}" data-earned="${filled}" transform="translate(${slot.x.toFixed(2)} ${slot.y.toFixed(2)}) scale(${k.toFixed(4)})">${filled
      // Lit: a warm light behind the cup and the paper at its full brightness.
      ? `<ellipse cx="20" cy="27" rx="31" ry="36" fill="url(#light)"/>
         <ellipse cx="20" cy="52.6" rx="13.5" ry="1.9" fill="#3d1a08" opacity=".32"/>
         <path d="${body}" fill="url(#paper)"/>
         <path d="${base}" fill="#fffaec"/>
         <rect x="1.2" y="1" width="37.6" height="6" rx="3" fill="#fffdf3" stroke="#e6d9b4" stroke-width=".5"/>
         ${name}/>`
      // Switched off: the same cup and its name, darker and a little see-through, with no light around it.
      : `<g opacity=".78">
           <path d="${body}" fill="url(#paperOff)"/>
           <path d="${base}" fill="#a58f6c"/>
           <rect x="1.2" y="1" width="37.6" height="6" rx="3" fill="#ab9572" stroke="#7d6646" stroke-width=".5"/>
           ${name} opacity=".72"/>
         </g>`}</g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${375 * scale}" height="${144 * scale}" viewBox="0 0 375 144">
    <defs>
      <linearGradient id="paper" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#eadfbe"/><stop offset=".3" stop-color="#fdf7e2"/><stop offset=".7" stop-color="#f6edd2"/><stop offset="1" stop-color="#e3d6b1"/></linearGradient>
      <linearGradient id="paperOff" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#8c7758"/><stop offset=".3" stop-color="#a8936f"/><stop offset=".7" stop-color="#9c8764"/><stop offset="1" stop-color="#836e50"/></linearGradient>
      <radialGradient id="light"><stop offset="0" stop-color="#fff6cf" stop-opacity=".95"/><stop offset=".45" stop-color="#ffe9a8" stop-opacity=".5"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient>
    </defs>
    ${cups}
  </svg>`;
}
