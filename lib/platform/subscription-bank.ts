export type BankTransferDetails = { beneficiary: string; bankName: string; iban: string; accountNumber: string };
export type CurrentSubscription = { id: string; planId: string; planName?: string; status: string; startedAt: string | null; expiresAt: string | null; awaitingOwnerDelivery?: boolean };
export type SubscriptionUpgradeCredit = {
  subscriptionId: string; planName: string; paidAmount: number; totalDays: number;
  usedDays: number; remainingDays: number; creditAmount: number;
};
export type BankSubscriptionRequest = {
  id: string; planId: string; planName: string; amount: number; durationMonths: number;
  status: string; receiptChannel: "upload" | "whatsapp"; receiptStoragePath?: string;
  createdAt: string; adminResponse?: string; paymentMethod?: string;
  couponCode?: string; annualDiscountAmount?: number; couponDiscountAmount?: number; baseAmount?: number;
  upgradeCreditAmount?: number; upgradeCredits?: SubscriptionUpgradeCredit[]; extendedDays?: number;
  /** Set when the request is one of several plans paid together in one card payment */
  checkoutGroup?: string;
};

export function subscriptionWhatsappUrl(customerName: string, planName: string, requestId?: string) {
  const message = `مرحبًا أرغب بالاشتراك في باقة ${planName} اسم العميل: ${customerName}${requestId ? ` رقم الطلب: ${requestId} أرجو مساعدتي في إكمال الدفع` : " أرجو مساعدتي في إكمال الاشتراك"}`;
  return `https://wa.me/966508333556?text=${encodeURIComponent(message)}`;
}
