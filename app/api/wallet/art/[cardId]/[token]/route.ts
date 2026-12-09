import { englishLoyaltyCopy } from "@/lib/loyalty/localize-public-copy";
import { isReadingLanguage, translateCode } from "@/lib/i18n/reading-languages";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadWalletMemberByCode } from "@/lib/data/loyalty-experience";
import { verifyWalletArtToken } from "@/lib/wallet/art";
import { walletStampArtwork } from "@/lib/wallet/apple";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cardId: string; token: string }> };
export async function GET(request: Request, context: Context) {
  const { cardId, token } = await context.params;
  const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (!verifyWalletArtToken(cardId, token)) return new Response(null, { status: 404, headers });
  try {
    const { data, error } = await createAdminClient().from("loyalty_cards").select("card_code").eq("id", cardId).maybeSingle();
    if (error) throw new Error("wallet_art_unavailable");
    const member = data ? await loadWalletMemberByCode(data.card_code) : null;
    if (!member?.program.googleWalletEnabled) return new Response(null, { status: 404, headers });
    const points = member.program.pointsProgram;
    let artworkMember = member;
    const language = new URL(request.url).searchParams.get("lang");
    const reading = isReadingLanguage(language) ? language : undefined;
    if (language === "en" || reading) {
      const visible = points?.mode === "points" && !points.credit ? points.milestones : [];
      const frontOffer = member.experience.frontOffer;
      const translate = await englishLoyaltyCopy([...visible.map(tier => tier.reward), frontOffer ?? ""], reading ? translateCode(reading) : "en");
      artworkMember = { ...member, language: "en", reading, experience: { ...member.experience, frontOffer: frontOffer && translate(frontOffer) },
        program: points?.mode === "points" ? { ...member.program, pointsProgram: { ...points, milestones: visible.map(tier => ({ ...tier, reward: translate(tier.reward) })) } } : member.program };
    }
    const image = await walletStampArtwork(artworkMember);
    return new Response(new Uint8Array(image), { headers: { ...headers, "content-type": "image/png" } });
  } catch { return new Response(null, { status: 503, headers }); }
}
