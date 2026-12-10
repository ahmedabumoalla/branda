'use server';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { actionResult } from '@/lib/platform/action-result';
import { getBrandFinanceContext } from '@/lib/data/brand-finance';
import { createAdminClient } from '@/lib/supabase/admin';
import { INVENTORY_IMAGE_BUCKET, isInventoryImagePath } from '@/lib/finance/inventory-catalog';
import { sanitizeInventoryImage } from '@/lib/finance/inventory-image';

/** A product as «صور المنتجات» and «ملصقات الباركود» show it; the photo is a short signed link */
export type AldeemDesignProduct = { id: string; name: string; sku: string; barcode: string; imagePath: string | null; imageUrl: string | null; unit: string; price: number; tax: number; revision: number };
export type AldeemDesignProducts = { rows: AldeemDesignProduct[]; total: number; inclusive: boolean; canUpdate: boolean };

async function context() {
  const ctx = await getBrandFinanceContext('khayal-aldeem');
  if (ctx.cafe.slug !== 'khayal-aldeem') throw new Error('هذه المساحة متاحة لفريق حساب الديم');
  return ctx;
}
function fail(error: { message?: string; code?: string } | null) {
  if (!error) return;
  if (error.code === '40001') throw new Error('تغير المنتج أعد تحميل الصفحة');
  throw new Error(error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 300 ? error.message : 'تعذر إكمال العملية');
}
async function sign(rows: Omit<AldeemDesignProduct, 'imageUrl'>[], cafeId: string): Promise<AldeemDesignProduct[]> {
  const paths = rows.map(row => row.imagePath).filter((path): path is string => isInventoryImagePath(path, cafeId));
  const signed = paths.length ? await createAdminClient().storage.from(INVENTORY_IMAGE_BUCKET).createSignedUrls(paths, 900).catch(() => null) : null;
  const links = new Map((signed?.data ?? []).filter(item => item.path && item.signedUrl).map(item => [item.path as string, item.signedUrl]));
  return rows.map(row => ({ ...row, imageUrl: row.imagePath ? links.get(row.imagePath) ?? null : null }));
}

/** The products with their code, barcode, sale price and photo, sixty at a time; the database checks the page's view tick */
export async function readAldeemDesignProductsAction(query: string, offset: number) {
  return actionResult(async () => {
    const q = z.string().trim().max(120).parse(query), from = z.number().int().min(0).max(100000).parse(offset);
    const ctx = await context();
    const result = await ctx.client.rpc('aldeem_design_products', { p_cafe: ctx.cafe.id, p_query: q, p_offset: from });
    fail(result.error);
    const data = result.data as Omit<AldeemDesignProducts, 'rows'> & { rows: Omit<AldeemDesignProduct, 'imageUrl'>[] };
    return { ...data, rows: await sign(data.rows.map(row => ({ ...row, price: Number(row.price) || 0, tax: Number(row.tax) || 0 })), ctx.cafe.id) } satisfies AldeemDesignProducts;
  }, 'تعذر تحميل المنتجات');
}

/** Sets a new photo for a product, or removes it: the photo is cleaned and stored privately, then the database checks the
 *  «صور المنتجات: تعديل» tick and the product's revision; a refused change removes the stored file again */
export async function setAldeemProductImageAction(form: FormData) {
  return actionResult(async () => {
    const item = z.uuid().parse(form.get('item')), revision = z.coerce.number().int().min(0).parse(form.get('revision'));
    const file = form.get('file');
    const ctx = await context();
    let path: string | null = null;
    const storage = createAdminClient().storage.from(INVENTORY_IMAGE_BUCKET);
    if (file instanceof File && file.size > 0) {
      const bytes = await sanitizeInventoryImage(new Uint8Array(await file.arrayBuffer()));
      path = `${ctx.cafe.id}/${randomUUID()}.webp`;
      const { error } = await storage.upload(path, bytes, { contentType: 'image/webp', upsert: false });
      if (error) throw new Error('تعذر رفع الصورة حاول مجددًا');
    } else if (form.get('remove') !== '1') throw new Error('اختر صورة للمنتج');
    const result = await ctx.client.rpc('aldeem_design_image_set', { p_cafe: ctx.cafe.id, p_item: item, p_path: path, p_revision: revision });
    if (result.error) { if (path) await storage.remove([path]).catch(() => undefined); fail(result.error); }
    const saved = result.data as { id: string; revision: number; imagePath: string | null };
    const [signed] = path ? await sign([{ id: item, name: '', sku: '', barcode: '', imagePath: path, unit: '', price: 0, tax: 0, revision: saved.revision }], ctx.cafe.id) : [null];
    return { revision: saved.revision, imagePath: saved.imagePath, imageUrl: signed?.imageUrl ?? null };
  }, 'تعذر حفظ صورة المنتج');
}
