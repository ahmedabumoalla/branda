"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";

/** Aldeem customers saved by the «إدارة العملاء» create or update tick (migration 20261203280000_aldeem_customer_save) */
export async function saveAldeemCustomerAction(payload: unknown, requestId: string) {
  return actionResult(async () => {
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const parsed = z.record(z.string().max(80), z.unknown()).parse(payload);
    const { data, error } = await client.rpc("aldeem_customer_save", { p_payload: parsed, p_request: z.uuid().parse(requestId) });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message) && error.message.length < 200 ? error.message : "تعذر حفظ العميل");
    return data as Record<string, unknown>;
  }, "تعذر حفظ العميل");
}

export type AldeemCustomerDirectoryRow = import("@/lib/finance/brand-finance").FinanceParty & { archived: boolean; archivedAt: string | null; deletable: boolean | null };
export type AldeemCustomerDirectory = { rows: AldeemCustomerDirectoryRow[]; total: number; archivedTotal: number };

/** The «إدارة العملاء» register: active or archived customers a page at a time (migration 20261210130000) */
export async function readAldeemCustomerDirectory(input: { query: string; archived: boolean; offset?: number; limit?: number }) {
  return actionResult(async () => {
    const parsed = z.object({ query: z.string().trim().max(100), archived: z.boolean(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(500).default(20) }).parse(input);
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const { data, error } = await client.rpc("aldeem_customer_directory", { p_query: parsed.query, p_archived: parsed.archived, p_offset: parsed.offset, p_limit: parsed.limit });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message) && error.message.length < 200 ? error.message : "تعذر عرض العملاء أعد المحاولة");
    return data as AldeemCustomerDirectory;
  }, "تعذر عرض العملاء أعد المحاولة");
}

/** Archive, restore or delete a customer: «تعديل» archives and restores, «حذف» deletes one with no history; the database checks both */
export async function manageAldeemCustomer(action: "archive" | "restore" | "delete", id: string) {
  return actionResult(async () => {
    const op = z.enum(["archive", "restore", "delete"]).parse(action);
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const { data, error } = await client.rpc("aldeem_customer_manage", { p_action: op, p_id: z.uuid().parse(id) });
    if (error) throw new Error(/[؀-ۿ]/.test(error.message) && error.message.length < 200 ? error.message : "تعذر تنفيذ الطلب أعد المحاولة");
    return data as { id: string; action: string };
  }, "تعذر تنفيذ الطلب أعد المحاولة");
}
