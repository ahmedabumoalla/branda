import sharp from "sharp";
import { DHAM_MAX_STAMPS, dhamCupsSvg, isDhamWallet } from "@/lib/wallet/dham-design";
import { dhamScene, dhamWordUri } from "@/lib/wallet/dham-assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ slug: string }> };

/**
 * The banner of a brand's own wallet card for the card shown on the web, so the page and the wallet carry the
 * same picture (user's word of 2026-12-02 for DHAM: «خل التصميم اللي هنا نفسها»). It holds no customer data: only
 * how many stamps the card needs and how many are earned. The address carries the design's version, so a browser
 * may keep the picture.
 */
export async function GET(request: Request, context: Context) {
  const { slug } = await context.params;
  if (!isDhamWallet(slug)) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const whole = (name: string) => { const value = Number(query.get(name)); return Number.isInteger(value) ? value : NaN; };
  const required = whole("required"), earned = whole("earned");
  if (!(required >= 1 && required <= DHAM_MAX_STAMPS) || !(earned >= 0 && earned <= required)) return new Response(null, { status: 404 });
  try {
    const cups = dhamCupsSvg({ program: { purchasesRequired: required }, card: { stampsInCycle: earned } }, dhamWordUri(), 3);
    const image = await sharp(await dhamScene(3)).composite([{ input: Buffer.from(cups) }]).webp({ quality: 86 }).toBuffer();
    return new Response(new Uint8Array(image), { headers: { "content-type": "image/webp", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" } });
  } catch { return new Response(null, { status: 503, headers: { "cache-control": "no-store" } }); }
}
