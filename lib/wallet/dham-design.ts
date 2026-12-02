import type { WalletMember } from "./types";

/**
 * DHAM's own wallet card (user's word of 2026-12-02, on the owner's request with their poster and their cup): the
 * banner is the desert scene of the brand's poster and every stamp is the brand's paper cup. The scene and the
 * word on the cup come from the pictures the owner sent (`dham-assets.ts`). Balances, the reward and each
 * customer's code stay native wallet fields: this is decoration only.
 */
export const DHAM_WALLET_SLUG = "brand-1d87fe69a6b2";
export const DHAM_WALLET_VERSION = "dham-desert-20261202-v1";
/** The line beside the logo, as the brand writes it under its name. */
export const DHAM_WALLET_TAGLINE = "COFFEE & MORE";
/** Up to this many stamps the cups are drawn; a longer card falls back to the platform's own artwork. */
export const DHAM_MAX_STAMPS = 10;
export const isDhamWallet = (slug: string) => slug === DHAM_WALLET_SLUG;

type Slot = { x: number; y: number; width: number };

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
export function dhamCupsSvg(member: WalletMember, word: string, scale: 1 | 2 | 3): string {
  const required = Math.max(1, Math.min(DHAM_MAX_STAMPS, Math.trunc(member.program.purchasesRequired) || 1));
  const earned = Math.max(0, Math.min(required, Math.trunc(member.card.stampsInCycle) || 0));
  const cups = dhamCupSlots(required).map((slot, index) => {
    const filled = index < earned;
    const k = slot.width / 40;
    const body = "M4.2 6.2H35.8L31.6 49.2H8.4Z";
    return `<g data-stamp="${index + 1}" data-earned="${filled}" transform="translate(${slot.x.toFixed(2)} ${slot.y.toFixed(2)}) scale(${k.toFixed(4)})">${filled
      ? `<ellipse cx="20" cy="52.6" rx="13.5" ry="1.9" fill="#3d1a08" opacity=".32"/>
         <path d="${body}" fill="url(#paper)"/>
         <path d="M8.1 46.2H31.9L31.4 51.4Q31.3 52.6 30 52.6H10Q8.7 52.6 8.6 51.4Z" fill="#fbf6e6"/>
         <rect x="1.2" y="1" width="37.6" height="6" rx="3" fill="#fdf9ec" stroke="#d9cba6" stroke-width=".5"/>
         <image x="9.2" y="21.2" width="21.6" height="4.75" preserveAspectRatio="xMidYMid meet" href="${word}"/>`
      : `<path d="${body}" fill="#fff6e0" fill-opacity=".2" stroke="#fff3d6" stroke-opacity=".85" stroke-width="1.1" stroke-dasharray="2.6 2.4"/>
         <rect x="1.2" y="1" width="37.6" height="6" rx="3" fill="#fff6e0" fill-opacity=".2" stroke="#fff3d6" stroke-opacity=".85" stroke-width="1.1"/>`}</g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${375 * scale}" height="${144 * scale}" viewBox="0 0 375 144">
    <defs><linearGradient id="paper" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#e2d6b4"/><stop offset=".3" stop-color="#f6eed6"/><stop offset=".7" stop-color="#efe5c8"/><stop offset="1" stop-color="#dccfa9"/></linearGradient></defs>
    ${cups}
  </svg>`;
}
