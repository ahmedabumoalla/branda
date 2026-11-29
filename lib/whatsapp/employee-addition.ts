import "server-only";
import { sendGreenApiCustomerMessage } from "@/lib/whatsapp/green-api";
import { selectNotificationSender } from "@/lib/whatsapp/notification-sender";

const accessInstructions = {
  cashier: "ادخل برقم جوالك واطلب رمز التحقق عبر واتساب\nhttps://barndaksa.com/cashier/login",
  sales: "ادخل برقم جوالك وكلمة مرورك أو اطلب رمز التحقق عبر واتساب\nhttps://barndaksa.com/cashier/login?type=sales",
  finance: "ادخل برقم جوالك وكلمة المرور التي حددها لك المسؤول\nhttps://barndaksa.com/cashier/login?type=sales",
  dashboard: "ادخل برقم جوالك وكلمة المرور التي حددها لك المسؤول\nhttps://barndaksa.com/login",
  member: "",
};

export async function notifyEmployeeAddition(input: {
  phone: string; name: string; brandName: string; access: keyof typeof accessInstructions;
}): Promise<"queued" | "unavailable" | "unconfirmed"> {
  try {
    const sender = await selectNotificationSender();
    if (!sender) return "unavailable";
    const clean = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
    const message = [
      `مرحبًا ${clean(input.name)}`,
      `تمت إضافتك إلى فريق ${clean(input.brandName)} على منصة برندة`,
      accessInstructions[input.access],
      "إذا احتجت مساعدة رد علينا هنا",
    ].filter(Boolean).join("\n");
    const result = await sendGreenApiCustomerMessage(sender, { phone: input.phone.replace(/^\+/, ""), message });
    return result.status === "queued" ? "queued" : "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
