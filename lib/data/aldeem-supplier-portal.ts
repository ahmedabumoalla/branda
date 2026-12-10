import "server-only";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { purchaseTotals, type PurchaseInput } from "@/lib/erp/purchases";
import type { SupplierPortal, SupplierPortalDocument, SupplierPortalOrderDetail, SupplierPortalState, SupplierPortalStatementLine } from "@/lib/aldeem/supplier-portal";

// The supplier's own page and its sign-in. The database resolves the supplier from the session on every read
// (aldeem_supplier_portal) and checks suppliers.update for every change to a sign-in (aldeem_supplier_portal_admin).
// Nothing here sends a message: the owner hands the email and password to the supplier himself

const SLUG = "khayal-aldeem";
const uuid = z.uuid();
const emailSchema = z.string().trim().toLowerCase().email("أدخل بريدًا إلكترونيًا صحيحًا").max(160);
const passwordSchema = z.string().min(8, "كلمة المرور 8 خانات على الأقل").max(72);

function failure(error: { message?: string } | null, fallback: string) {
  if (!error) return;
  if (error.message && /[؀-ۿ]/.test(error.message) && error.message.length < 200) throw new Error(error.message);
  throw new Error(fallback);
}

type Totals = Pick<PurchaseInput, "lines" | "discount" | "discountType" | "shipping" | "adjustment" | "taxInclusive" | "exchangeRate">;
type RawTotals = { taxInclusive: boolean; exchangeRate: number; discount: number; discountType: "amount" | "percent"; shipping: number; adjustment: number;
  lines: { quantity: number; price: number; discount: number; discountType: "amount" | "percent"; taxRate: number }[] };
/** An order not yet posted carries no stored total: it is computed the way the purchase screen computes it */
function orderTotals(raw: RawTotals) {
  const input = { ...raw, lines: raw.lines.map(line => ({ ...line, id: "", itemId: "", description: "", unit: "", costCenterId: null })) } as unknown as Totals;
  return raw.lines.length ? purchaseTotals(input) : null;
}

/** The signed-in supplier's page, or null when this session is no active supplier of Aldeem */
export async function readSupplierPortal(): Promise<SupplierPortal | null> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data, error } = await supabase.rpc("aldeem_supplier_portal", { p_part: "summary" });
  if (error || !data) return null;
  const portal = data as Omit<SupplierPortal, "orders"> & { orders: (Omit<SupplierPortal["orders"][number], "total"> & { total: number | null; totals: RawTotals })[] };
  return { ...portal, orders: portal.orders.map(({ totals, total, ...order }) => ({ ...order, total: total ?? orderTotals(totals)?.sarTotal ?? 0 })) };
}

export async function readSupplierStatement(): Promise<SupplierPortalStatementLine[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_supplier_portal", { p_part: "statement" });
  failure(error, "تعذر تحميل كشف الحساب");
  return (data ?? []) as SupplierPortalStatementLine[];
}

export async function readSupplierInvoice(id: string): Promise<SupplierPortalDocument> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_supplier_portal", { p_part: "invoice", p_id: uuid.parse(id) });
  failure(error, "تعذر فتح المستند");
  return data as SupplierPortalDocument;
}

export async function readSupplierOrder(id: string): Promise<SupplierPortalOrderDetail> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aldeem_supplier_portal", { p_part: "order", p_id: uuid.parse(id) });
  failure(error, "تعذر فتح أمر الشراء");
  const order = data as Omit<SupplierPortalOrderDetail, "lines" | "total"> & { total: number | null; totals: RawTotals; lines: Omit<SupplierPortalOrderDetail["lines"][number], "total">[] };
  const computed = orderTotals(order.totals);
  const { totals: _totals, ...rest } = order;
  void _totals;
  return { ...rest, total: order.total ?? computed?.sarTotal ?? 0, lines: order.lines.map((line, index) => ({ ...line, total: computed?.rows[index]?.total ?? 0 })) };
}

/** The supplier signs in with the email and password the owner gave; only an active supplier of Aldeem stays signed in */
export async function signInSupplierWithPassword(emailInput: string, passwordInput: string) {
  const email = emailSchema.safeParse(emailInput);
  if (!email.success || typeof passwordInput !== "string" || !passwordInput || passwordInput.length > 72) return { ok: false as const, message: "تحقق من البريد وكلمة المرور" };
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.data, password: passwordInput });
  if (error || !data.user) return { ok: false as const, message: "البريد أو كلمة المرور غير صحيحة" };
  const check = await supabase.rpc("aldeem_supplier_portal", { p_part: "summary" });
  if (check.error || !check.data) {
    await supabase.auth.signOut();
    return { ok: false as const, message: "دخولك غير مفعل في الديم راجع فريق المشتريات" };
  }
  return { ok: true as const, redirectTo: "/aldeem/supplier" };
}

export async function signOutSupplier() {
  const supabase = await createClient();
  await supabase.auth.signOut();
}

// ── The supplier record: who may change a sign-in is decided by the database (suppliers.update) ──
async function connection() {
  const { client, cafe } = await getBrandFinanceContext(SLUG);
  if (cafe.slug !== SLUG) throw new Error("لا تملك صلاحية هذا الحساب");
  return { client, cafe: cafe.id };
}
type AdminAnswer = SupplierPortalState & { userId?: string | null };
async function portalAdmin(action: "read" | "check" | "grant" | "revoke", supplier: string, user?: string, email?: string): Promise<AdminAnswer> {
  const { client } = await connection();
  const { data, error } = await client.rpc("aldeem_supplier_portal_admin", { p_action: action, p_supplier: supplier, p_user: user ?? null, p_email: email ?? null });
  failure(error, action === "read" ? "تعذر قراءة دخول المورد" : "تعذر حفظ دخول المورد");
  return data as AdminAnswer;
}
const publicState = ({ enabled, email, updatedAt, supplierActive }: AdminAnswer): SupplierPortalState => ({ enabled, email, updatedAt, supplierActive });

export async function readSupplierPortalState(supplierId: string) {
  return publicState(await portalAdmin("read", uuid.parse(supplierId)));
}

/** Sets the supplier's email and password: its existing portal account keeps its identity, otherwise one is created as
 *  this supplier's portal account only. email_confirm is set so nothing is sent to the supplier */
export async function setSupplierPortalLogin(supplierId: string, emailInput: string, passwordInput: string) {
  const supplier = uuid.parse(supplierId);
  const email = emailSchema.parse(emailInput);
  const password = passwordSchema.parse(passwordInput);
  const { cafe } = await connection();
  // Checked first by the database: suppliers.update, the supplier of this account, and the account already linked
  const current = await portalAdmin("check", supplier);
  if (!current.supplierActive) throw new Error("المورد موقوف فعّله أولًا");
  const admin = createAdminClient();
  const metadata = { aldeem_supplier: supplier, finance_cafe_id: cafe };

  if (current.userId) {
    const found = await admin.auth.admin.getUserById(current.userId);
    const user = found.data.user;
    if (user) {
      if (user.app_metadata?.aldeem_supplier !== supplier || user.app_metadata?.finance_cafe_id !== cafe) throw new Error("حساب الدخول المرتبط ليس من حسابات موردي الديم");
      const updated = await admin.auth.admin.updateUserById(user.id, { email, password, email_confirm: true });
      if (updated.error) throw new Error(updated.error.code === "email_exists" ? "البريد مستخدم لحساب آخر في برندة" : "تعذر حفظ بيانات الدخول حاول مجددًا");
      return publicState(await portalAdmin("grant", supplier, user.id, email));
    }
  }

  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: metadata });
  if (created.error || !created.data.user) {
    throw new Error(created.error?.code === "email_exists" || created.error?.code === "user_already_exists" ? "البريد مستخدم لحساب آخر في برندة" : "تعذر إنشاء حساب دخول المورد حاول مجددًا");
  }
  try {
    return publicState(await portalAdmin("grant", supplier, created.data.user.id, email));
  } catch (error) {
    await admin.auth.admin.deleteUser(created.data.user.id).catch(() => undefined);
    throw error;
  }
}

export async function revokeSupplierPortal(supplierId: string) {
  return publicState(await portalAdmin("revoke", uuid.parse(supplierId)));
}
