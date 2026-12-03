"use server";

import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { RecordTrail, TrailKind } from "@/lib/aldeem/trail";

/** One record's full story; the database decides who may see it */
export async function readRecordTrailAction(kind: TrailKind, id: string, offset = 0) {
  return actionResult(async () => {
    const parsedKind = z.enum(["finance_document", "inventory_document", "transfer", "item"]).parse(kind);
    const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
    if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
    const { data, error } = await client.rpc("aldeem_record_trail", {
      p_cafe: cafe.id, p_kind: parsedKind, p_id: z.uuid().parse(id), p_filter: { offset: z.number().int().min(0).max(100000).parse(offset) },
    });
    if (error) throw new Error(error.message);
    return data as RecordTrail;
  }, "تعذر فتح سجل الحركات");
}
