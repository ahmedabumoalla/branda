import { loyaltyLanguage } from "@/lib/loyalty/customer-language";
import { englishLoyaltyCopy, localizePublicProgram, publicProgramCopy } from "@/lib/loyalty/localize-public-copy";
import type { WalletMember } from "./types";

export async function walletInLanguage(member: WalletMember, requested: unknown): Promise<WalletMember> {
  // A Norwegian brand's pass is Norwegian unless English or Arabic was asked for: built in English, read in Norwegian
  const norwegian = member.displayLanguage === "nb" && requested !== "en" && requested !== "ar";
  const language = norwegian ? "en" : loyaltyLanguage(requested, member.defaultLanguage);
  if (language === "ar") return { ...member, language, norwegian: false };

  const name = member.cafeNameEn?.trim() || member.cafeName;
  const { nearbyMessage, offerTitle, offerBody } = member.experience;
  const translate = await englishLoyaltyCopy([
    name, ...publicProgramCopy(member.program), nearbyMessage, offerTitle ?? "", offerBody ?? "",
    ...(member.branchLocations ?? []).flatMap(location => [location.nearbyMessage ?? "", location.branchName ?? ""]),
  ], norwegian ? "no" : "en");
  return {
    ...member, language, norwegian, cafeName: translate(name),
    program: localizePublicProgram(member.program, translate),
    experience: { ...member.experience, nearbyMessage: translate(nearbyMessage),
      offerTitle: offerTitle && translate(offerTitle), offerBody: offerBody && translate(offerBody) },
    branchLocations: member.branchLocations?.map(location => ({ ...location,
      nearbyMessage: location.nearbyMessage && translate(location.nearbyMessage),
      branchName: location.branchName && translate(location.branchName) })),
  };
}
