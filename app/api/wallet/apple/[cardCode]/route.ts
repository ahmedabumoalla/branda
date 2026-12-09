import { walletInLanguage } from "@/lib/wallet/language";
import { after, NextResponse } from "next/server";
import { welcomeAfterWalletDownload } from "@/lib/wallet/welcome";
import { getAuthorizedWalletMember } from "@/lib/data/loyalty-experience";
import { couponWalletMember } from "@/lib/data/coupon-wallet";
import { getWalletReadiness, issueApplePass } from "@/lib/wallet";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Props = {
  params: Promise<{ cardCode: string }>;
};

export async function GET(request: Request, { params }: Props) {
  const { cardCode } = await params;
  const requested = new URL(request.url).searchParams.get("lang");

  try {
    // A coupon card link authorizes its own card for customers without a membership session (2026-12-06)
    const member = await getAuthorizedWalletMember(cardCode) ?? await couponWalletMember(cardCode, new URL(request.url).searchParams.get("coupon"));
    if (!member) return NextResponse.json({ message: requested === "tr" ? "Bu karta erişmek için üyeliğinizi açın" : requested === "en" ? "Open your membership to access this card" : "البطاقة غير متاحة ادخل إلى عضويتك أولًا" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    const display = requested ?? member.displayLanguage;
    if (!getWalletReadiness().apple || !member.program.appleWalletEnabled) return NextResponse.json({ message: display === "tr" ? "Bu cüzdan şu anda kullanılamıyor" : display === "en" ? "This wallet is currently unavailable" : "حفظ البطاقة في أبل لم يُفعّل بعد" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
    const pass = await issueApplePass(await walletInLanguage(member, requested));
    after(() => welcomeAfterWalletDownload(member.card.id));
    return new Response(new Uint8Array(pass), { headers: { "Content-Type": "application/vnd.apple.pkpass", "Content-Disposition": 'attachment; filename="loyalty.pkpass"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch { return NextResponse.json({ message: requested === "tr" ? "Kart oluşturulamadı. Lütfen daha sonra tekrar deneyin" : requested === "en" ? "Unable to issue the card. Please try again later" : "تعذر إصدار البطاقة الآن حاول لاحقًا" }, { status: 503, headers: { "Cache-Control": "private, no-store" } }); }
}
