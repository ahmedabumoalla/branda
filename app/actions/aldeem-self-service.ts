"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { actionResult } from "@/lib/platform/action-result";
import type { AldeemSelfFile } from "@/lib/aldeem/self-service";

// «بياناتي»: the employee's own file, attendance, requests, payslips and advances. The database finds the employee from
// the session alone (migration 20261210122000_aldeem_employee_self_service), so nothing here names another employee

const dbMessage = (error: { message?: string } | null, fallback: string) => {
  if (!error) return;
  throw new Error(error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 300 ? error.message : fallback);
};

export async function readAldeemSelfFileAction(month?: string | null) {
  return actionResult(async () => {
    const parsed = month ? z.iso.date().parse(month) : null;
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aldeem_employee_self_file", { p_month: parsed });
    dbMessage(error, "تعذر تحميل بياناتك");
    return data as AldeemSelfFile;
  }, "تعذر تحميل بياناتك حاول مجددًا");
}

const requestSchema = z.object({
  type: z.enum(["leave", "half_leave", "delay", "early"]),
  leaveTypeId: z.uuid().nullable(),
  from: z.iso.date(),
  to: z.iso.date(),
  minutes: z.number().int().min(0).max(720),
  description: z.string().trim().max(2000),
}).refine(value => value.to >= value.from, { message: "تاريخ النهاية يجب أن يكون بعد البداية" })
  .refine(value => !["leave", "half_leave"].includes(value.type) || !!value.leaveTypeId, { message: "اختر نوع الإجازة" })
  .refine(value => ["leave", "half_leave"].includes(value.type) || value.minutes > 0, { message: "حدد عدد الدقائق" });

export async function requestAldeemSelfLeaveAction(input: unknown) {
  return actionResult(async () => {
    const data = requestSchema.parse(input);
    const supabase = await createClient();
    const { data: result, error } = await supabase.rpc("aldeem_employee_self_leave", { p_action: "request", p_data: data });
    dbMessage(error, "تعذر إرسال الطلب");
    return result as { id: string; status: string };
  }, "تعذر إرسال الطلب حاول مجددًا");
}

export async function cancelAldeemSelfLeaveAction(id: string, revision: number) {
  return actionResult(async () => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aldeem_employee_self_leave", { p_action: "cancel", p_data: { id: z.uuid().parse(id), revision: z.number().int().positive().parse(revision) } });
    dbMessage(error, "تعذر سحب الطلب");
    return data as { id: string; status: string };
  }, "تعذر سحب الطلب حاول مجددًا");
}

export async function decideAldeemSelfLeaveAction(id: string, revision: number, decision: "approve" | "reject", note: string) {
  return actionResult(async () => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aldeem_employee_self_leave", { p_action: z.enum(["approve", "reject"]).parse(decision), p_data: { id: z.uuid().parse(id), revision: z.number().int().positive().parse(revision), note: z.string().trim().max(2000).parse(note) } });
    dbMessage(error, decision === "approve" ? "تعذر اعتماد الطلب" : "تعذر رفض الطلب");
    return data as { id: string; status: string };
  }, "تعذر حفظ قرارك حاول مجددًا");
}

// «سلفي»: the employee asks for an advance; HR completes the paying treasury and approves or rejects it
// (migration 20261210150100_aldeem_self_advance_branch_manager)
const advanceSchema = z.object({
  amount: z.number().positive().max(50000),
  installmentAmount: z.number().positive(),
  startsOn: z.iso.date(),
  note: z.string().trim().min(1, "اكتب سبب طلب السلفة").max(1000),
}).refine(value => value.installmentAmount <= value.amount, { message: "القسط الشهري لا يتجاوز مبلغ السلفة" });

export async function requestAldeemSelfAdvanceAction(input: unknown) {
  return actionResult(async () => {
    const parsed = advanceSchema.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues.find(issue => /[؀-ۿ]/.test(issue.message))?.message ?? "راجع مبلغ السلفة والقسط وتاريخ أول قسط");
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aldeem_employee_self_advance", { p_action: "request", p_data: parsed.data });
    dbMessage(error, "تعذر إرسال طلب السلفة");
    return data as { id: string; status: string };
  }, "تعذر إرسال طلب السلفة حاول مجددًا");
}

export async function cancelAldeemSelfAdvanceAction(id: string, revision: number) {
  return actionResult(async () => {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("aldeem_employee_self_advance", { p_action: "cancel", p_data: { id: z.uuid().parse(id), revision: z.number().int().positive().parse(revision) } });
    dbMessage(error, "تعذر سحب طلب السلفة");
    return data as { id: string; status: string };
  }, "تعذر سحب طلب السلفة حاول مجددًا");
}
