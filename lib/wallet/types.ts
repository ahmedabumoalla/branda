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
