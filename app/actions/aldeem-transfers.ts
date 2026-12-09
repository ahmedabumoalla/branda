"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { ReorderAlert, TransferAction, TransferCatalogItem, TransferDetail, TransferOptions, TransferRow } from "@/lib/aldeem/transfers";

// The database decides every permission (page tick + warehouse right); these actions only shape the calls
async function connection() {
  const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
  return { client, cafe: cafe.id };
}
async function read<T>(mode: string, id: string | null = null, filter: Record<string, unknown> = {}) {
  const { client, cafe } = await connection();
  const { data, error } = await client.rpc("aldeem_transfer_read", { p_cafe: cafe, p_mode: mode, p_id: id, p_filter: filter });
  if (error) throw new Error(error.message);
  return data as T;
}

export async function readTransferOptionsAction() {
  return actionResult(() => read<TransferOptions>("options"), "تعذر تحميل المستودعات");
}
export async function readTransferCatalogAction(warehouse: string) {
  return actionResult(() => read<TransferCatalogItem[]>("catalog", z.uuid().parse(warehouse)), "تعذر تحميل أصناف المستودع");
}
export async function readTransfersAction(status: string, scope: "all" | "workshop" = "all", offset = 0) {
  return actionResult(() => read<TransferRow[]>("list", null, {
    status: z.enum(["", "requested", "approved", "dispatched", "received", "rejected", "cancelled"]).parse(status),
    scope: z.enum(["all", "workshop"]).parse(scope) === "workshop" ? "workshop" : "",
    // Only the report export pages past the newest 300; the list never sends it
    ...(z.number().int().min(0).max(1000000).parse(offset) ? { offset } : {}),
  }), "تعذر تحميل أوامر التحويل");
}
export async function readTransferAction(id: string) {
  return actionResult(() => read<TransferDetail>("detail", z.uuid().parse(id)), "تعذر فتح أمر التحويل");
}
export async function readReorderAlertsAction() {
  return actionResult(() => read<ReorderAlert[]>("alerts"), "تعذر تحميل تنبيهات إعادة الطلب");
}

const quantity = z.number().positive().max(1_000_000, "الكمية بحد أقصى مليون").refine(value => Math.round(value * 1000) === value * 1000, "ثلاث خانات عشرية كحد أقصى");
const lineSchema = z.object({ item: z.uuid(), quantity: quantity.or(z.literal(0)) });
const payloadSchema = z.object({
  id: z.uuid().optional(), revision: z.number().int().positive().optional(),
  kind: z.enum(["transfer", "request"]).optional(), source: z.uuid().optional(), target: z.uuid().optional(),
  note: z.string().max(1000).optional(), reason: z.string().max(500).optional(),
  lines: z.array(lineSchema).max(200, "الأمر بحد أقصى 200 صنف").optional(),
}).strict();

export async function writeTransferAction(request: string, action: TransferAction, payload: unknown) {
  return actionResult(async () => {
    const parsedAction = z.enum(["create", "approve", "reject", "dispatch", "receive", "cancel"]).parse(action);
    const parsed = payloadSchema.parse(payload);
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_transfer_write", { p_cafe: cafe, p_request: z.uuid().parse(request), p_action: parsedAction, p: parsed });
    if (error) throw new Error(error.message);
    return data as string;
  }, "تعذر حفظ أمر التحويل");
}
