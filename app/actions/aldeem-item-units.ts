"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { actionResult } from "@/lib/platform/action-result";
import type { AldeemItemUnits } from "@/lib/aldeem/item-units";
import { erpFileSchema, type ErpFile } from "@/lib/erp/files";

// The database checks every tick (inventory-products view, create, update, delete); these actions only shape the calls
async function connection() {
  const { client, cafe } = await getBrandFinanceContext("khayal-aldeem");
  if (cafe.slug !== "khayal-aldeem") throw new Error("لا تملك صلاحية هذا الحساب");
  return { client, cafe: cafe.id };
}
function refresh() {
  revalidatePath("/dashboard/system/inventory", "layout");
  revalidatePath("/finance/khayal-aldeem/system/inventory", "layout");
}

const unitRow = z.object({
  name: z.string().trim().min(1).max(100),
  barcode: z.string().trim().max(64).regex(/^[0-9A-Za-z-]*$/, "الباركود أرقام وحروف إنجليزية فقط").optional().default(""),
  price: z.number().min(0).max(1_000_000).nullable().optional(),
});

export async function readAldeemItemUnitsAction(item: string) {
  return actionResult(async () => {
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_item_units_read", { p_cafe: cafe, p_item: z.uuid().parse(item) });
    if (error) throw new Error(error.message);
    return data as AldeemItemUnits;
  }, "تعذر قراءة وحدات الصنف");
}

/** The item card's units and attachments in one call: server actions run one after another on the page, so the
 *  attachments no longer wait behind a separate request of their own. The attachments list keeps its own refusal */
export async function readAldeemItemSheetAction(item: string) {
  return actionResult(async () => {
    const { client, cafe } = await connection();
    const id = z.uuid().parse(item);
    const [units, files] = await Promise.all([
      client.rpc("aldeem_item_units_read", { p_cafe: cafe, p_item: id }),
      client.rpc("erp_file", { p_cafe_id: cafe, p_action: "list", p_type: "inventory_item", p_record_id: id }),
    ]);
    if (units.error) throw new Error(units.error.message);
    const parsed = files.error ? null : z.array(erpFileSchema).safeParse(files.data);
    return { units: units.data as AldeemItemUnits, files: parsed?.success ? parsed.data as ErpFile[] : null };
  }, "تعذر قراءة وحدات الصنف");
}

export async function saveAldeemItemUnitsAction(item: string, units: unknown) {
  return actionResult(async () => {
    const rows = z.array(unitRow).max(30).parse(units).map(row => ({ name: row.name, barcode: row.barcode, price: row.price ?? null }));
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_item_units_save", { p_cafe: cafe, p_item: z.uuid().parse(item), p_units: rows });
    if (error) throw new Error(error.message);
    refresh();
    return data as AldeemItemUnits;
  }, "تعذر حفظ وحدات الصنف");
}

export async function archiveAldeemItemAction(item: string, archive: boolean) {
  return actionResult(async () => {
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_item_archive", { p_cafe: cafe, p_item: z.uuid().parse(item), p_archive: z.boolean().parse(archive) });
    if (error) throw new Error(error.message);
    refresh();
    return data as { id: string; status: "active" | "inactive" };
  }, archive ? "تعذر أرشفة الصنف" : "تعذر استعادة الصنف");
}

export async function deleteAldeemItemAction(item: string) {
  return actionResult(async () => {
    const { client, cafe } = await connection();
    const { data, error } = await client.rpc("aldeem_item_delete", { p_cafe: cafe, p_item: z.uuid().parse(item) });
    if (error) throw new Error(error.message);
    refresh();
    return data as { id: string; deleted: true };
  }, "تعذر حذف الصنف");
}
