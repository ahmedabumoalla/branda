"use server";

import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/data/cafes";
import { getLoyaltyBrandAppearance } from "@/lib/data/loyalty-identity";

/** The brand's own card colours for the welcome image, read only when the image is drawn (user's design 2026-12-08). */
export async function getWelcomeCardColors(cafeId: string, slug: string) {
  await requirePlatformAdmin();
  const id = z.uuid().parse(cafeId);
  const { colors } = await getLoyaltyBrandAppearance(id, z.string().min(1).max(120).parse(slug));
  return colors;
}
