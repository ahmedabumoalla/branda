import "server-only";
import { pointsCreditTerms, pointsCreditValue } from "@/lib/loyalty/points-program";
import { createHmac, timingSafeEqual } from "node:crypto";
import sharp from "sharp";
import { PKPass, PassType } from "passkit-generator";
import { createBarndaksaQrPayload } from "@/lib/loyalty/secure-qr-payload";
import { describePointsRewards, nextPointsReward, POINTS_MAP_VERSION } from "@/lib/loyalty/reward-path";
import { stampMilestoneCopy } from "@/lib/loyalty/stamp-milestone-display";
import { appleConfig } from "./config";
import { WALLET_ART_VERSION, walletStampArtwork } from "./art";
import { walletColors, walletAppleLocations } from "./payload";
import type { WalletMember } from "./types";
import { walletBrandLogo } from "./logo";
import { createWalletArtifactCache, walletArtifactKey } from "./artifact-cache";
import { isMqas77Wallet, MQAS77_WALLET_VERSION, MQAS77_WALLET_NAME } from "./mqas77-design";
import { mqas77Emblem } from "./mqas77-assets";
import { TRIPLE_C_CARD_VERSION, TRIPLE_C_SLUG } from "@/lib/loyalty/triple-c-card";
import { DHAM_WALLET_TAGLINE, DHAM_WALLET_VERSION, isDhamWallet } from "./dham-design";
import { APPLE_ICON_SIZE, APPLE_ICON_VERSION, appleIconBackground } from "./apple-icon";
import { readingTextReader } from "@/lib/i18n/norwegian-server";
export { walletBrandLogo, walletStampLogo } from "./logo";

export { walletStampArtwork } from "./art";

const cachedBrandImage = createWalletArtifactCache(8 * 1024 * 1024, 192, 300_000);

export function appleAuthToken(serial: string) {
  const { secret, passTypeIdentifier } = appleConfig();
  return createHmac("sha256", secret).update(`${passTypeIdentifier}:${serial}`).digest("hex");
}

export function verifyAppleAuth(request: Request, passType: string, serial: string) {
  try {
    if (passType !== appleConfig().passTypeIdentifier || !/^[A-Za-z0-9_-]{1,128}$/.test(serial)) return false;
    const header = request.headers.get("authorization");
    if (!header?.startsWith("ApplePass ")) return false;
    const supplied = header.slice(10);
    const expected = appleAuthToken(serial);
    return supplied.length === expected.length && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  } catch { return false; }
}


function rgb(hex: string) {
  return `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
}

export async function issueApplePass(member: WalletMember, options: { standaloneSample?: boolean } = {}) {
  if (!member.program.enabled || !member.program.appleWalletEnabled) throw new Error("wallet_disabled");
  const config = appleConfig();
  const colors = walletColors(member);
  const mqas77 = (isMqas77Wallet(member.cafeSlug) && !member.program.autoLogo);
  const asset = mqas77 ? await mqas77Emblem() : await walletBrandLogo(member);
  const iconBackground = mqas77 ? colors.background : await appleIconBackground(asset, colors.background, colors.foreground);
  const assetKey = walletArtifactKey(asset);
  const image = sharp(asset, { limitInputPixels: 16_000_000 });
  const assets: Record<string, Buffer> = {};
  await Promise.all(([1, 2, 3] as const).map(async scale => {
    const suffix = scale === 1 ? "" : `@${scale}x`;
    const [icon, logo, strip] = await Promise.all([
      cachedBrandImage(`${assetKey}:${iconBackground}:${scale}:${APPLE_ICON_VERSION}`, () => image.clone().trim().resize(APPLE_ICON_SIZE * scale, APPLE_ICON_SIZE * scale, { fit: "contain", background: iconBackground }).flatten({ background: iconBackground }).png().toBuffer()),
      // Preserve the uploaded brand colors and transparent background.
      cachedBrandImage(`${assetKey}:${scale}:logo:original-colors-v1`, async () => {
        if (mqas77) return image.clone().resize(40 * scale, 40 * scale, { fit: "contain", background: "#00000000" }).png().toBuffer();
        return image.clone().trim().resize(136 * scale, 40 * scale, { fit: "inside" }).png().toBuffer();
      }),
      walletStampArtwork(member, scale, true),
    ]);
    assets[`icon${suffix}.png`] = icon;
    assets[`logo${suffix}.png`] = logo;
    assets[`strip${suffix}.png`] = strip;
  }));
  const pass = new PKPass(assets, { wwdr: config.wwdr, signerCert: config.signerCert, signerKey: config.signerKey, signerKeyPassphrase: config.signerKeyPassphrase }, {
    formatVersion: 1, passTypeIdentifier: config.passTypeIdentifier, teamIdentifier: config.teamIdentifier,
    serialNumber: member.card.cardCode, organizationName: member.cafeName, description: `${member.cafeName} - ${member.program.cardTitle}`,
    backgroundColor: rgb(colors.background), foregroundColor: rgb(colors.foreground), labelColor: rgb(colors.foreground), sharingProhibited: true, suppressStripShine: true,
    // DHAM's logo already reads DHAM: the line beside it is the brand's own second line.
    logoText: member.cafeSlug === TRIPLE_C_SLUG && !member.branchId ? "TRIPLE C" : mqas77 ? MQAS77_WALLET_NAME : isDhamWallet(member.cafeSlug) ? DHAM_WALLET_TAGLINE : member.cafeName,
    ...(mqas77 ? { labelColor: rgb("#fff4df") } : {}),
    userInfo: { artworkVersion: member.program.pointsProgram?.mode === "points" ? POINTS_MAP_VERSION : member.cafeSlug === TRIPLE_C_SLUG && !member.branchId ? TRIPLE_C_CARD_VERSION : mqas77 ? MQAS77_WALLET_VERSION : isDhamWallet(member.cafeSlug) ? DHAM_WALLET_VERSION : `${WALLET_ART_VERSION}:apple-burgundy-v1`, iconVersion: APPLE_ICON_VERSION },
    ...(options.standaloneSample ? {} : { webServiceURL: `${config.baseUrl}/api/wallet/apple`, authenticationToken: appleAuthToken(member.card.cardCode) }),
  });
  const style = new PassType("storeCard");
  pass.types.push(style);
  const en = member.language === "en";
  const programLanguage = member.reading === "tr" ? "tr" : member.language;
  const points = member.program.pointsProgram;
  if (points?.mode === "points") {
    const balance = member.card.availableLoyaltyPoints ?? 0;
    style.headerFields.push({ key: "points", label: en ? "Points balance" : "رصيد النقاط", value: balance, changeMessage: en ? "Your points balance is now %@" : "رصيد نقاطك الآن %@" });
    if (points.credit) {
      style.secondaryFields.push({ key: "creditValue", label: en ? "Balance value" : "قيمة الرصيد", value: pointsCreditValue(points.credit, balance, programLanguage, member.currency) });
      style.backFields.push({ key: "creditTerms", label: en ? "Invoice discount" : "خصم من الفاتورة", value: pointsCreditTerms(points.credit, programLanguage, member.currency) });
    } else {
      const next = nextPointsReward(points.milestones, balance);
      const affordable = points.milestones.findLast(tier => tier.points <= balance);
      if (affordable) {
        style.secondaryFields.push({ key: "availableReward", label: en ? "Ready to redeem" : "متاحة للاستبدال", value: affordable.reward });
        style.auxiliaryFields.push({ key: "redemptionCost", label: en ? "Redemption cost" : "تكلفة الاستبدال", value: en ? `${affordable.points} points` : `${affordable.points} نقطة` });
      }
      if (next) style.secondaryFields.push({ key: "nextReward", label: en ? "Next reward" : "المكافأة القادمة", value: next.reward });
      if (next) style.auxiliaryFields.push({ key: "pointsRemaining", label: en ? "Points to go" : "نقاط متبقية", value: next.points - balance });
      style.backFields.push({ key: "rewardPath", label: en ? "Reward milestones" : "مسار المكافآت", value: describePointsRewards(points.milestones, balance, member.language) });
    }
    if (member.card.availableRewards > 0) style.backFields.push({ key: "vouchers", label: en ? "Available reward vouchers" : "قسائم المكافآت المتاحة", value: member.card.availableRewards });
  } else {
    style.headerFields.push({ key: "stamps", label: member.program.stampLabel, value: `${member.card.stampsInCycle} / ${member.program.purchasesRequired}`, changeMessage: en ? "Your stamp balance is now %@" : "رصيد الأختام الآن %@" });
    const remaining = { key: "remaining", label: en ? "Stamps to reward" : "أختام للمكافأة", value: Math.max(0, member.program.purchasesRequired - member.card.stampsInCycle) };
    const rewards = { key: "rewards", label: en ? "Available rewards" : "مكافآت جاهزة", value: member.card.availableRewards, changeMessage: en ? "Available rewards: %@" : "مكافآتك المتاحة %@" };
    if (member.coupons) {
      // A coupon card shows its coupons large under the stamp row, where the eye goes, with their expiry beside them;
      // the stamps move to the row below (user's word of 2026-12-06: the corner counter was cut off and hard to read)
      const coupons = member.coupons;
      const until = new Date(coupons.expiresAt).toLocaleDateString(member.reading ?? (en ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn"), { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Riyadh" });
      style.secondaryFields.push({ key: "couponsLeft", label: en ? "Coupons left" : "الكوبونات المتبقية", value: en ? `${coupons.available} of ${coupons.total}` : `${coupons.available} من ${coupons.total}`, changeMessage: en ? "Coupons left: %@" : "كوبوناتك المتبقية %@" });
      style.secondaryFields.push({ key: "couponsUntil", label: en ? "Valid until" : "صالحة حتى", value: until });
      style.auxiliaryFields.push(remaining, rewards);
    } else {
      style.secondaryFields.push(mqas77 ? rewards : remaining);
      style.auxiliaryFields.push(mqas77 ? remaining : rewards);
    }
    const milestone = stampMilestoneCopy(member.program.stampMilestone, member.card.issuedStampMilestone, programLanguage);
    if (milestone) style.auxiliaryFields.push({ key: "stampMilestone", label: milestone.label, value: milestone.status });
    style.backFields.push({ key: "reward", label: en ? "Your reward" : "مكافأتك", value: member.program.rewardName });
  }
  if (member.experience.frontOffer) style.backFields.push({ key: "frontOffer", label: en ? "Current offer" : "العرض الحالي", value: member.experience.frontOffer });
  style.backFields.push({ key: "terms", label: en ? "Terms" : "الشروط", value: member.program.terms });
  if (points?.mode !== "points") style.backFields.push({ key: "validity", label: en ? "Reward validity" : "صلاحية المكافأة", value: en ? `${member.experience.rewardValidityDays} days from issue` : `${member.experience.rewardValidityDays} يوماً من إصدار المكافأة` });
  style.backFields.push({ key: "offer", label: member.cafeName, value: [member.experience.offerTitle, member.experience.offerBody, member.privateNotice].filter(Boolean).join("\n"), changeMessage: "%@" });
  // Live prepaid coupons lead the pass while they last, with the link to the meals they buy (2026-12-06)
  if (member.coupons) {
    const origin = (process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://barndaksa.com").replace(/\/+$/, "");
    // A points card has no stamp row: its coupons stay in the header
    if (points?.mode === "points") style.headerFields.unshift({ key: "coupons", label: en ? "Coupons" : "الكوبونات", value: `${member.coupons.available} / ${member.coupons.total}`, changeMessage: en ? "Coupons left: %@" : "كوبوناتك المتاحة %@" });
    style.backFields.unshift({ key: "couponPackage", label: member.coupons.packageName, value: `${en ? "Your package and orders" : "باقتك واطلب منها"}
${origin}/loyalty-card/${encodeURIComponent(member.card.cardCode)}?coupon=${member.coupons.token}` });
    // The owner's or cashier's answer to an order from the card reaches the lock screen (user's word of 2026-12-06).
    // Its time keeps two answers for the same meal apart, so each one is told
    const reply = member.coupons.reply;
    if (reply) {
      const time = new Date(reply.at).toLocaleTimeString(en ? "en-GB" : "ar-SA-u-nu-latn", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" });
      const value = reply.status === "confirmed"
        ? en ? `Your order «${reply.itemName}» is accepted ✅ · ${time}` : `تم قبول طلبك «${reply.itemName}» ✅ · ${time}`
        : en ? `Sorry, we couldn't prepare «${reply.itemName}» this time · ${time}` : `نعتذر ما قدرنا نجهز طلبك «${reply.itemName}» هالمرة · ${time}`;
      style.backFields.unshift({ key: "couponReply", label: en ? "Your order" : "طلبك", value, changeMessage: "%@" });
    }
  }
  // A pass in a reading language (Norwegian, Dutch...) reads its English wording in it (user's word of 2026-12-06)
  const norwegianText = member.norwegian ? await readingTextReader(member.reading ?? "nb") : null;
  if (norwegianText) for (const fields of [style.headerFields, style.primaryFields, style.secondaryFields, style.auxiliaryFields, style.backFields]) {
    for (const field of fields) {
      if (typeof field.label === "string" && field.key !== "offer" && field.key !== "couponPackage") field.label = norwegianText(field.label) ?? field.label;
      if (typeof field.value === "string" && field.key !== "offer") field.value = norwegianText(field.value) ?? field.value;
      if (typeof field.changeMessage === "string") field.changeMessage = norwegianText(field.changeMessage) ?? field.changeMessage;
    }
  }
  pass.setBarcodes({ format: "PKBarcodeFormatQR", message: createBarndaksaQrPayload("loyalty-card", member.card.cardCode), messageEncoding: "iso-8859-1", altText: member.card.displayNumber || member.card.cardCode });
  // setLocations replaces the array; pass all branch locations in one call
  pass.setLocations(...walletAppleLocations(member));
  return pass.getAsBuffer();
}

export { pushAppleDevice } from "./apple-push";
