export type LoyaltyCustomerBalance = {
  mode: "stamps" | "points";
  stampsCollected: number;
  stampsInCycle: number;
  rewardsRedeemed: number;
  availableStampRewards: number;
  pointsEarned: number;
  pointsSpent: number;
  pointsBalance: number;
  affordablePointRewards: number | null;
};
export type LoyaltyCustomerRow = { id: string; name: string; joinedAt: string; loyalty: LoyaltyCustomerBalance | null };
export type LoyaltyCustomerPage = { rows: LoyaltyCustomerRow[]; total: number; page: number; pageSize: number };
export type CustomerDirectoryCard = { id: string; number: number | null; branch: string | null; status: "active" | "suspended" };
export type LoyaltyHistoryKind = "stamp" | "void" | "redeem" | "reward_earned" | "reward_redeemed" | "points_added" | "points_spent";
export type LoyaltyHistoryEntry = { at: string; kind: LoyaltyHistoryKind; amount: number | null; after: number | null; voided: boolean; title: string | null; card: number | null };
export type LoyaltyCustomerDetail = { id: string; name: string; phone: string | null; phoneCountryName?: string; cards?: CustomerDirectoryCard[]; canSuspendCards?: boolean; canSendPrivateNotice?: boolean; birthdayEnabled?: boolean; birthDate?: string | null; loyalty: LoyaltyCustomerBalance | null; history?: LoyaltyHistoryEntry[] | null };
export type LoyaltyCustomerResult<T> = { ok: true; data: T } | { ok: false; message: string };
