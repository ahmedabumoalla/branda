import type { ReadingLanguage } from "@/lib/i18n/reading-languages";
import type { LoyaltyBrandCard, LoyaltyCardProgram } from "@/lib/data/loyalty-cards";
import type { WalletBranchLocation } from "./branch-locations";
import type { WalletLink } from "@/lib/loyalty/wallet-links";
import type { AccountCurrency } from "@/lib/currency/account-currency";

export type WalletMember = {
  language?: "ar" | "en";
  card: LoyaltyBrandCard;
  program: LoyaltyCardProgram;
  cafeSlug: string;
  cafeName: string;
  cafeNameEn?: string;
  /** The brand's first language, used when a pass is asked for without one */
  defaultLanguage?: "ar" | "en";
  /** The brand's first language including Norwegian, which reads the English pass (user's word of 2026-12-06) */
  displayLanguage?: "ar" | "en" | ReadingLanguage;
  /** This pass is shown in a reading language (Norwegian, Dutch...): built in English and read into it */
  norwegian?: boolean;
  /** Which reading language, when norwegian is true */
  reading?: ReadingLanguage;
  /** Live prepaid coupons on this card: while they last they lead the pass (2026-12-06) */
  coupons?: { available: number; total: number; packageName: string; expiresAt: string; token: string;
    /** The latest answer to an order from the card, for two days: the pass changes and the lock screen tells the customer */
    reply?: { id: string; status: "confirmed" | "rejected"; itemName: string; at: string } | null } | null;
  /** The currency of the brand's registered country; absent means the Saudi riyal */
  currency?: AccountCurrency;
  logoUrl: string | null;
  branchId?: string;
  bannerUrl?: string | null;
  /** undefined keeps the legacy single location; [] explicitly clears locations */
  branchLocations?: WalletBranchLocation[];
  privateNotice?: string;
  walletLinks?: WalletLink[];
  experience: {
    rewardValidityDays: number;
    nearbyMessage: string;
    latitude: number | null;
    longitude: number | null;
    frontOffer?: string;
    offerTitle?: string;
    offerBody?: string;
  };
};

export type WalletDeliveryResult = {
  apple: { status: "accepted" | "skipped" | "failed"; count: number; pending?: boolean; awaitingDevice?: boolean; retryAfterSeconds?: number };
  google: { status: "accepted" | "skipped" | "failed"; count: number; pending?: boolean; retryAfterSeconds?: number };
};
