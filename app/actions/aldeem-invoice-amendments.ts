"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import { invalidateFinanceViews } from "@/lib/performance/finance-route-invalidation";
import type { AmendmentApprovers, AmendmentLine, AmendmentMe, AmendmentRequest } from "@/lib/aldeem/invoice-amendments";

// Editing a confirmed Aldeem sales invoice and adding a buyer VAT number after it (aldeem_invoice_amendments): the database
// checks the «تعديل» tick for a request and the owner's named approvers for approval on every call
async function rpc(op: string, input: Record<string, unknown> = {}) {
  const { cafe, client } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("غير متاح لهذا الحساب");
  const { data, error } = await client.rpc("aldeem_invoice_amendments", { p_cafe: cafe.id, p_op: op, p_input: input });
  if (error) throw new Error(/[؀-ۿ]/.test(error.message) && error.message.length < 300 ? error.message : error.code === "42501" ? "هذا الإجراء ليس ضمن صلاحياتك" : "تعذر تنفيذ العملية أعد المحاولة");
  return data;
}
const uuid = z.uuid();
const reason = z.string().trim().min(3, "اكتب السبب بثلاثة أحرف على الأقل").max(300);

export async function readAmendmentMe() {
  return actionResult(async () => await rpc("me") as AmendmentMe, "تعذر قراءة صلاحيات التعديل");
}
export async function readAmendments(filter: { documentId?: string; status?: string } = {}) {
  return actionResult(async () => await rpc("list", {
    documentId: filter.documentId ? uuid.parse(filter.documentId) : "",
    status: z.enum(["", "pending", "approved", "rejected", "cancelled"]).parse(filter.status ?? ""),
  }) as AmendmentRequest[], "تعذر تحميل طلبات التعديل");
}
export async function readAmendmentLines(documentId: string) {
  return actionResult(async () => await rpc("lines", { documentId: uuid.parse(documentId) }) as AmendmentLine[], "تعذر تحميل بنود الفاتورة");
}
const buyer = z.object({ vat: z.string().trim().regex(/^3[0-9]{13}3$/, "الرقم الضريبي 15 رقمًا يبدأ وينتهي بالرقم 3"), name: z.string().trim().min(2).max(150), address: z.string().trim().min(3).max(400) });
const request = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("buyer"), documentId: uuid, requestId: uuid, reason, buyer }),
  z.object({ kind: z.literal("lines"), documentId: uuid, requestId: uuid, reason, lines: z.array(z.object({ lineId: uuid, quantity: z.number().min(0).max(100000) })).min(1).max(100) }),
]);
export async function submitAmendment(input: unknown) {
  return actionResult(async () => {
    const parsed = request.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "راجع بيانات طلب التعديل");
    return await rpc("request", parsed.data) as AmendmentRequest;
  }, "تعذر حفظ طلب التعديل");
}
export async function reviewAmendment(id: string, decision: "approve" | "reject" | "cancel", note = "") {
  return actionResult(async () => {
    const op = z.enum(["approve", "reject", "cancel"]).parse(decision);
    const row = await rpc(op, { id: uuid.parse(id), ...(op === "reject" ? { reason: reason.parse(note) } : {}) }) as AmendmentRequest;
    if (op === "approve") invalidateFinanceViews("khayal-aldeem");
    return row;
  }, "تعذرت مراجعة الطلب");
}
export async function readAmendmentApprovers() {
  return actionResult(async () => await rpc("approvers") as AmendmentApprovers, "تعذر تحميل مسؤولي الاعتماد");
}
export async function setAmendmentApprover(userId: string, on: boolean) {
  return actionResult(async () => { await rpc("set_approver", { userId: uuid.parse(userId), on: z.boolean().parse(on) }); return true; }, "تعذر حفظ مسؤول الاعتماد");
}
