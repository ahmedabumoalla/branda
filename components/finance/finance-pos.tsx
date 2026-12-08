"use client";

import { useFinanceInvoiceMessages } from "./use-finance-invoice-messages";
import { FinanceInvoiceMessageStatus } from "./finance-invoice-message-status";

import Link from "next/link";
import { isHospitalStore } from "@/lib/commerce/hospital-profile";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Banknote, CreditCard, Check, Eye, Clock3, ImageIcon, LogOut, Minus, Plus, ReceiptText, RefreshCw, Search, ShoppingBag, Trash2 } from "lucide-react";
import { logoutFinanceAction } from "@/app/actions/finance-access";
import { readActiveDiscountAction } from "@/app/actions/brand-discounts";
import { isAldeemCafe } from "@/lib/platform/aldeem";
import { FinancePosPoints, usePosPoints } from "./finance-pos-points";
import { FinancePosLocaleProvider, FinancePosModal as Modal, PosNumeric as Numeric, useFinancePosLocale } from "./finance-pos-locale";
import { HospitalOrdersToolbar } from "./hospital-orders-toolbar";
import { FinancePosLoyaltyReader } from "./finance-pos-loyalty-reader";
import type { FinanceDocument, FinanceProduct, FinanceSnapshot } from "@/lib/finance/brand-finance";
import { getPrimaryFinanceAccount, previewFinanceTotals } from "@/lib/finance/brand-finance";
import { canEmployeeAction, canFinance, canFinanceOperation } from "@/lib/finance/permissions";
import { financePosPaymentAccountIssue } from "@/lib/finance/pos-payment-account";
import { getProductStockQuantity } from "@/lib/finance/pos-offline";
import { butcherStockFactor, financeCartKey, financeProductSelection, financeSelectedCartLines, isButcherFinance, validCashierUnitPrice, validHospitalCashierUnitPrice, type FinanceCartLine } from "@/lib/finance/pos-product-selection";
import { FinanceOperationForm, type FinanceForm } from "./finance-operation-form";
import { Empty, Field, financeDocumentStatus } from "./finance-ui";
import { FinanceReceiptDialog } from "./finance-receipt-dialog";
import { createFinanceReceiptPreview } from "@/lib/finance/receipt-preview";
import { FinancePosFullscreen } from "./finance-pos-fullscreen";
import { loadPosPurchases } from "./pos-purchase-cache";
import { FinancePosActions } from "./finance-pos-actions";
import { FinancePosShiftReport } from "./finance-pos-shift-report";
import shiftStyles from "./finance-pos-shift-controls.module.css";
import { FinancePosCustomerField, FinancePosPager, financePosCustomerNotice, usePosCustomer } from "./finance-pos-customer";
import { usePosFinance } from "./use-pos-finance";
import { FinancePosOfflineStatus } from "./finance-pos-offline-status";
import { useFinancePrinter } from "./use-finance-printer";
import styles from "./finance.module.css";
import checkoutStyles from "./finance-pos-checkout.module.css";
import butcherStyles from "./finance-pos-butcher.module.css";
import { FinanceTouchNumberInput } from "./finance-touch-number-input";

type CartLine = FinanceCartLine;
const quoteOnlyLabel = "بانتظار اعتماد السعر";
type FinancePOSProps = { initialSnapshot: FinanceSnapshot; slug?: string; dashboardHref?: "/dashboard/finance"; offlineEntry?: boolean };
export function FinancePOS(props: FinancePOSProps) {
  return <CashierSession key={`${props.initialSnapshot.cafe.id}:${props.initialSnapshot.userId}`} {...props} />;
}
function CashierSession(props: FinancePOSProps) {
  const state = usePosFinance(props.initialSnapshot, props.slug, props.offlineEntry);
  return <FinancePosLocaleProvider snapshot={state.snapshot} allowFrench={isHospitalStore(props.initialSnapshot.cafe.slug)}><StandardFinancePOS state={state} {...props} /></FinancePosLocaleProvider>;
}
export function financeCartLines(cart: CartLine[], products: FinanceProduct[], butcher = false) {
  return financeSelectedCartLines(cart, products, butcher);
}
export function financeDiscount(subtotal: number, value: number, kind: "amount" | "percent") {
  return Math.round((kind === "percent" ? subtotal * value / 100 : value) * 100) / 100;
}

function CartProductImage({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  return <span className={styles.cartProductImage} aria-hidden="true">
    {src && !failed
      ? <Image src={src} alt="" width={44} height={44} unoptimized loading="lazy" onError={() => setFailed(true)} />
      : <ImageIcon size={20} />}
  </span>;
}

export function PosProductImage({ product }: { product: FinanceProduct }) {
  // Asset-path keys preserve loaded images when short-lived access tokens rotate.
  const [primarySrc] = useState(product.imageUrl);
  const [fallback, setFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = fallback ? product.imageFallbackUrl : primarySrc;
  if (!src || failed) return <span className={styles.productPlaceholder}><ImageIcon size={30} aria-hidden="true" /></span>;
  return <Image className={styles.productImage} src={src} alt="" width={360} height={300} unoptimized loading="lazy" decoding="async"
    onError={() => { if (!fallback && product.imageFallbackUrl && product.imageFallbackUrl !== src) setFallback(true); else setFailed(true); }} />;
}

function StandardFinancePOS({ state, initialSnapshot, slug, dashboardHref, offlineEntry = false }: FinancePOSProps & { state: ReturnType<typeof usePosFinance> }) {
  const { t, language, dir, setLanguage, productName, categoryName, displayName, money, number, date } = useFinancePosLocale();
  const hospital = isHospitalStore(initialSnapshot.cafe.slug);
  const router = useRouter();
  const printer = useFinancePrinter(initialSnapshot.cafe.id, initialSnapshot.cafe.businessCategory);
  const { snapshot: data, pending, stale, error, message } = state;
  const butcher = isButcherFinance(data);
  const allows = (operation: string) => canFinanceOperation(data.role, operation, data.employeePermissions) && (operation !== "sale" || canEmployeeAction(data.role, data.employeePermissions, "pos.create", true));
  const canReadSales = canEmployeeAction(data.role, data.employeePermissions, "sales.read", true);
  const canReadLoyalty = canEmployeeAction(data.role, data.employeePermissions, "loyalty.read", true);
  // A stock item the owner chose to show in the menu is sold as itself: one linked component carrying the product's own name.
  // Recipe products, such as a coffee linked to its cup, never show a balance because the balance belongs to the component.
  const soldFromStock = (product: FinanceProduct) => { const components = product.stock_components ?? []; return components.length === 1 && data.items.find(item => item.id === components[0].item_id)?.name.trim() === product.name.trim(); };
  const customer = usePosCustomer(slug ?? data.cafe.slug, data.cafe.phoneCountry);
  // User request 2026-11-15: Aldeem customers earn points on every branch and spend them as a discount at any branch
  const points = usePosPoints(slug ?? data.cafe.slug, butcher ? null : customer.normalized, isAldeemCafe(data.cafe) && !offlineEntry, state.offline.connected);
  const [pagerRefreshKey, setPagerRefreshKey] = useState(0);
  const [customerNotice, setCustomerNotice] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cashierPriceProductId, setCashierPriceProductId] = useState<string | null>(null);
  const [cashierPrice, setCashierPrice] = useState("");
  const [unitProductId, setUnitProductId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState("");
  const [unitQuantity, setUnitQuantity] = useState("");
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [cashierUnitPrice, setCashierUnitPrice] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [discountValue, setDiscountValue] = useState(0);
  const [discountKind, setDiscountKind] = useState<"amount" | "percent">("amount");
  // «الخصومات»: a brand discount on every menu product starts each sale as a percentage discount
  const [autoPercent, setAutoPercent] = useState(0);
  useEffect(() => {
    let alive = true;
    readActiveDiscountAction(data.cafe.slug).then(result => {
      if (!alive || !result.ok || result.data?.scope !== "all") return;
      setAutoPercent(result.data.percent); setDiscountKind("percent"); setDiscountValue(result.data.percent);
    }).catch(() => { /* Offline or unavailable: the sale starts without a discount as before */ });
    return () => { alive = false; };
  }, [data.cafe.slug]);
  function resetDiscount() { setDiscountValue(autoPercent); if (autoPercent) setDiscountKind("percent"); }
  const [paymentKind, setPaymentKind] = useState<"cash" | "pos" | "bank">("cash");
  const [warehouseId, setWarehouseId] = useState(data.warehouses.find((warehouse) => warehouse.active)?.id ?? "");
  const [note, setNote] = useState("");
  const [localError, setLocalError] = useState("");
  const [form, setForm] = useState<FinanceForm | null>(null);
  const [openingShift, setOpeningShift] = useState(false);
  const openingShiftLock = useRef(false);
  const [operationBusy, setOperationBusy] = useState(false);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [printQueue, setPrintQueue] = useState<string[]>([]);
  const [receiptPreview, setReceiptPreview] = useState<FinanceDocument | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [closedReceipt, setClosedReceipt] = useState<{ id: string; report?: import("@/lib/finance/pos-shift-report").PosShiftReport } | null>(null);
  const [selectedDrawerId, setSelectedDrawerId] = useState("");
  const [closeTargetId, setCloseTargetId] = useState("");
  const drawerKey = `branda-pos-drawer:${data.cafe.id}`;
  const drawers = data.accounts.filter(account => account.active && account.kind === "cash" && account.is_cashier_drawer);
  const defaultDrawerId = getPrimaryFinanceAccount(drawers)?.id;
  const drawerId = drawers.find(item => item.id === selectedDrawerId)?.id ?? defaultDrawerId;
  const drawerShift = hospital ? data.mindDrawerShifts?.find(item => item.account_id === drawerId) : undefined;
  const ownShifts = data.shifts.filter(item => item.user_id === data.userId && item.status !== "closed");
  const shift = hospital ? (drawerShift?.status === "open" ? drawerShift : undefined) : ownShifts.find(item => item.status === "open");
  const ownShift = shift && data.shifts.find(item => item.id === shift.id && item.user_id === data.userId);
  const earlierShifts = hospital ? data.shifts.filter(item => item.account_id === drawerId && item.status !== "closed" && item.id !== drawerShift?.id && (data.role === "owner" || item.user_id === data.userId)) : [];
  const closableShifts = drawerShift && drawerShift.status !== "closed" ? [drawerShift, ...earlierShifts] : earlierShifts;
  const closeTarget = closableShifts.find(item => item.id === closeTargetId) ?? closableShifts[0];
  function selectDrawer(id: string) {
    setSelectedDrawerId(id);
    setCloseTargetId("");
    try { sessionStorage.setItem(drawerKey, id); localStorage.setItem(drawerKey, id); } catch { /* This tab retains its selection without storage. */ }
  }
  useEffect(() => {
    if (!hospital || !defaultDrawerId) return;
    try {
      const remembered = sessionStorage.getItem(drawerKey) || localStorage.getItem(drawerKey);
      const id = data.accounts.some(row => row.active && row.is_cashier_drawer && row.id === remembered) ? remembered! : defaultDrawerId;
      sessionStorage.setItem(drawerKey, id);
      if (!localStorage.getItem(drawerKey)) localStorage.setItem(drawerKey, id);
      setSelectedDrawerId(id);
    } catch { /* Authorized drawers still come from the current snapshot. */ }
  }, [hospital, drawerKey, defaultDrawerId, data.accounts]);
  useEffect(() => {
    if (!ownShift || ownShift.supervisor_paused) return;
    const timer = setTimeout(() => { void loadPosPurchases(data.cafe.slug, data.userId, ownShift.id).catch(() => {}); }, 1200);
    return () => clearTimeout(timer);
  }, [data.cafe.slug, data.userId, ownShift]);
  const outgoing = hospital ? (drawerShift?.status === "handover" ? drawerShift : undefined) : ownShifts.find(item => item.status === "handover");
  const currentShiftNumber = (shift ?? outgoing)?.shift_number;
  const incoming = data.shifts.filter((item) => item.handover_to === data.userId && item.status === "handover");
  const disabled = pending || stale;
  const cartDisabled = stale || (pending && !openingShift);
  const lines = useMemo(() => financeCartLines(cart, data.products, butcher), [cart, data.products, butcher]);
  const unitProduct = data.products.find(product => product.id === unitProductId);
  const cashierPriceProduct = data.products.find(product => product.id === cashierPriceProductId && product.priceMode === "cashier");
  const cashierPriceValid = cashierPrice.trim() !== "" && validHospitalCashierUnitPrice(Number(cashierPrice));
  const selectedUnit = unitProduct?.butcherDetails?.units.find(unit => unit.id === selectedUnitId);
  const cashierPriced = selectedUnit?.priceMode === "cashier";
  const selectedPrice = cashierPriced ? Number(cashierUnitPrice) : selectedUnit?.price ?? 0;
  const unitPriceValid = !cashierPriced || (cashierUnitPrice.trim() !== "" && validCashierUnitPrice(selectedPrice));
  const selectedQuantity = Number(unitQuantity);
  const unitQuantityValid = Number.isFinite(selectedQuantity) && selectedQuantity > 0 && selectedQuantity <= 9999 && Math.abs(selectedQuantity * 1000 - Math.round(selectedQuantity * 1000)) < 0.000001;
  const unitStockCompatible = !unitProduct?.stockTracked || !selectedUnit || butcherStockFactor(unitProduct.butcherDetails!.units[0].id, selectedUnit.id) !== null;
  const cartCount = butcher ? (cart.length) + t(" صنف") : (cart.reduce((sum, line) => sum + line.quantity, 0)) + t(" قطعة");
  const subtotal = previewFinanceTotals(lines.map(line => ({ quantity: line.quantity, price: line.product.price })), 0, data.settings.vat_rate, data.settings.tax_inclusive).subtotal;
  const pricesChanged = lines.some(line => line.priceChanged);
  const validQuantityDraft = (raw: string) => raw.trim() !== "" && Number.isFinite(Number(raw)) && Number(raw) > 0 && Number(raw) <= 9999 && (!butcher || Math.abs(Number(raw) * 1000 - Math.round(Number(raw) * 1000)) < 0.000001);
  const unfinishedQuantity = cart.some(line => { const raw = quantityDrafts[financeCartKey(line)]; return raw !== undefined && !validQuantityDraft(raw); });
  const needsShift = !shift && !butcher;
  const checkoutBlocker = !allows("sale") ? t("لا تملك صلاحية إصدار المبيعات", "You do not have permission to issue sales")
    : needsShift && !allows("shift_open") ? t("لا تملك صلاحية بدء وردية", "You do not have permission to start a shift")
    : pending ? t("جار حفظ العملية انتظر حتى تكتمل")
    : stale ? error || t("لم يكتمل تجهيز الكاشير حدّث المزامنة قبل الدفع")
    : loggingOut ? t("جار تسجيل الخروج")
    : !cart.length ? t("أضف منتجًا إلى السلة لبدء الدفع")
    : unfinishedQuantity ? t("أكمل كمية الصنف أو احذفه من السلة قبل الدفع")
    : lines.length !== cart.length ? t("راجع أسعار الأصناف قبل متابعة الدفع", "Review item prices before continuing to payment")
    : lines.some(line => line.product.quoteOnly) ? t("يوجد صنف بانتظار اعتماد السعر احذفه من السلة أو اطلب تسعيره من المسؤول")
    : pricesChanged ? t("اعتمد السعر الجديد للأصناف المتغيرة قبل الدفع")
    : shift?.supervisor_paused ? t("الوردية موقوفة إداريًا تواصل مع المسؤول لاستئناف البيع")
    : needsShift && outgoing && !hospital ? t("الوردية بانتظار الاستلام أكمل تسليمها قبل بدء وردية جديدة")
    : needsShift && !hospital && data.initialized === false ? t("يجب تسجيل الأرصدة الافتتاحية من إدارة الوردية قبل بدء البيع")
    : needsShift && incoming.length > 1 && !hospital ? t("اختر الوردية المطلوب استلامها من إدارة الوردية أعلى الصفحة")
    : "";
  const checkoutHint = checkoutBlocker || (needsShift ? t("ابدأ الوردية لإكمال الدفع ستبقى أصناف السلة محفوظة أثناء هذه الخطوة") : "");
  const discount = Math.round((financeDiscount(subtotal, discountValue, discountKind) + points.value) * 100) / 100;
  const totals = previewFinanceTotals(lines.map((line) => ({ quantity: line.quantity, price: line.product.price })), discount, data.settings.vat_rate, data.settings.tax_inclusive);
  const categories = [...new Set(data.products.filter((product) => product.available).map((product) => product.category))].filter(Boolean);
  const availableProducts = data.products.filter(product => product.available);
  const products = data.products.filter((product) => product.available && (!category || product.category === category) && `${product.name} ${productName(product)}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const visibleProductIds = new Set(products.map(product => product.id));
  const printId = printQueue[0];
  const printDocument = printId ? data.documents.find((document) => document.id === printId || state.offline.sales.some((sale) => sale.id === printId && sale.document.id === document.id)) : undefined;
  const accounts = data.accounts.filter((account) => account.active && account.kind === paymentKind && (paymentKind !== "cash" || (shift ? account.id === shift.account_id : butcher && account.is_cashier_drawer && account.availableWithoutShift !== false && !data.shifts.some(row => row.account_id === account.id && row.status !== "closed"))));
  const paymentAccountId = getPrimaryFinanceAccount(accounts)?.id;
  const receipt = data.documents.find((document) => document.id === receiptId || state.offline.sales.some((sale) => sale.id === receiptId && sale.document.id === document.id));
  const history = data.documents.filter((document) => document.kind === "sale" && (data.canManage || ((butcher || hospital) && document.created_by === data.userId) || data.shifts.some((item) => item.id === document.shift_id && item.user_id === data.userId)));
  const invoiceMessages = useFinanceInvoiceMessages({ scope: `${data.cafe.id}:${data.userId}`, slug: data.cafe.slug, documentIds: butcher ? [] : history.filter(document => !document.sync_status || document.sync_status === "synced").map(document => document.id), visible: showHistory && !butcher });
  const open = (next: FinanceForm) => { if (openingShiftLock.current || !allows(next.operation)) return; state.clearFeedback(); setLocalError(""); setForm(next); };
  async function submitOperation(operation: FinanceForm["operation"], payload: Record<string, unknown>) {
    if (openingShiftLock.current || !allows(operation)) return false;
    const background = operation === "shift_open";
    const retryForm = form ? { ...form, values: { ...form.values, ...payload } } : null;
    if (background) {
      openingShiftLock.current = true;
      setOpeningShift(true);
      setForm(null);
    }
    try {
      const saved = await state.execute(operation, payload, hospital && operation === "shift_close"
        ? result => setClosedReceipt({ id: String(payload.shiftId), report: result.closingReport }) : undefined);
      if (saved) {
        setForm(null);
        if (hospital && operation === "shift_open" && typeof payload.accountId === "string") selectDrawer(payload.accountId);
        if (operation === "shift_close" && slug && !butcher && !hospital) await finishLogout();
        if (operation === "refund" && saved.status !== "pending") setReceiptId(saved.id);
      } else if (background) setForm(retryForm);
      return !!saved;
    } catch {
      setLocalError(t("تعذر تأكيد العملية أعد المحاولة بنفس البيانات"));
      if (background) setForm(retryForm);
      return false;
    } finally {
      if (background) { openingShiftLock.current = false; setOpeningShift(false); }
    }
  }
  async function finishLogout() {
    if (!slug || loggingOut) return;
    setLoggingOut(true);
    try {
      await state.offline.logout();
      await logoutFinanceAction();
      router.replace(data.role === "cashier" ? "/cashier/login?type=sales" : `/finance/${slug}/login`);
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : t("تعذر تسجيل الخروج حاول مرة أخرى"));
      setLoggingOut(false);
    }
  }
  function quantityAvailable(product: FinanceProduct) { return getProductStockQuantity(product, data.stock, warehouseId); }
  function setQuantity(productId: string, quantity: number, unitId?: string, acceptCurrentPrice = false, enteredPrice?: number, preserveDraft = false) {
    if (cartDisabled) return;
    const product = data.products.find((item) => item.id === productId);
    if (!product || !Number.isFinite(quantity) || quantity < 0 || quantity > 9999 || (butcher && Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001)) return;
    setLocalError("");
    const cashierPrice = butcher && enteredPrice !== undefined;
    const key = financeCartKey({ productId, unitId, cashierPrice, unitPrice: enteredPrice });
    if (!preserveDraft) setQuantityDrafts(current => { const next = { ...current }; delete next[key]; return next; });
    let price: number;
    try { price = financeProductSelection(product, unitId, butcher, butcher ? enteredPrice : product.priceMode === "cashier" ? cart.find(item => financeCartKey(item) === key)?.unitPrice : undefined).product.price; } catch { if (quantity !== 0) return; price = product.price; }
    setCart((current) => quantity === 0 ? current.filter((item) => financeCartKey(item) !== key) : current.some((item) => financeCartKey(item) === key) ? current.map((item) => financeCartKey(item) === key ? { ...item, quantity, ...((butcher || typeof item.unitPrice === "number") && acceptCurrentPrice ? { unitPrice: price } : {}) } : item) : [...current, { productId, quantity, ...(unitId ? { unitId } : {}), ...(butcher ? { unitPrice: price } : {}), ...(cashierPrice ? { cashierPrice: true } : {}) }]);
  }
  function editCartQuantity(line: CartLine, raw: string) {
    if (cartDisabled) return;
    setQuantityDrafts(current => ({ ...current, [financeCartKey(line)]: raw }));
    if (validQuantityDraft(raw)) setQuantity(line.productId, Number(raw), line.unitId, false, line.cashierPrice ? line.unitPrice : undefined, true);
  }
  function addProduct(product: FinanceProduct) {
    if (product.quoteOnly) { setLocalError(t("هذا المنتج بانتظار اعتماد سعره من إدارة المنتجات ويمكنك إرساله كطلب للمعمل")); return; }
    if (hospital && product.priceMode === "cashier" && !cart.some(line => line.productId === product.id)) {
      setCashierPriceProductId(product.id); setCashierPrice(""); setLocalError(""); return;
    }
    if (butcher && product.butcherDetails?.units.length) {
      setUnitProductId(product.id); setSelectedUnitId(product.butcherDetails.units[0].id); setUnitQuantity(""); setCashierUnitPrice(""); setLocalError("");
    } else setQuantity(product.id, (cart.find(line => line.productId === product.id)?.quantity ?? 0) + 1);
  }
  function saveCashierPrice() {
    if (cartDisabled || !cashierPriceProduct || !cashierPriceValid) return;
    const unitPrice = Number(cashierPrice);
    setCart(current => current.some(line => line.productId === cashierPriceProduct.id)
      ? current.map(line => line.productId === cashierPriceProduct.id ? { ...line, unitPrice } : line)
      : [...current, { productId: cashierPriceProduct.id, quantity: 1, unitPrice }]);
    setCashierPriceProductId(null); setCashierPrice(""); setLocalError("");
  }
  function addSelectedUnit() {
    if (!unitProduct || !selectedUnit || !unitQuantityValid || !unitPriceValid || !unitStockCompatible) return;
    const key = financeCartKey({ productId: unitProduct.id, unitId: selectedUnit.id, cashierPrice: cashierPriced, unitPrice: selectedPrice });
    const currentQuantity = cart.find(line => financeCartKey(line) === key)?.quantity ?? 0;
    const quantity = Math.round((currentQuantity + selectedQuantity) * 1000) / 1000;
    if (quantity > 9999) { setLocalError(t("الكمية الإجمالية لهذه الوحدة تتجاوز الحد المسموح")); return; }
    setQuantity(unitProduct.id, quantity, selectedUnit.id, true, cashierPriced ? selectedPrice : undefined); setUnitProductId(null);
  }
  useEffect(() => {
    if (!cart.length && !openingShift) return;
    const leave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [cart.length, openingShift]);
  function previewReceipt() {
    setLocalError("");
    try {
      setReceiptPreview(createFinanceReceiptPreview({ lines, settings: data.settings, receiptSeller: data.receiptSeller, discount, paymentKind, accountId: paymentAccountId, customerPhone: butcher ? null : customer.normalized, note, createdAt: new Date().toISOString() }));
      setShowCheckout(false);
    } catch (cause) { setLocalError(cause instanceof Error ? cause.message : t("تعذر تجهيز معاينة الإيصال")); }
  }
  function beginCheckout() {
    if (checkoutBlocker) return;
    setLocalError("");
    if (needsShift) {
      open(!hospital && incoming.length === 1
        ? { operation: "shift_accept", title: t("عد النقدية وتأكيد الاستلام"), values: { shiftId: incoming[0].id } }
        : { operation: "shift_open", title: t("بدء وردية لإكمال الدفع"), ...(hospital ? { values: { accountId: drawerId } } : {}) });
      return;
    }
    setShowCheckout(true);
  }
  async function checkout() {
    if (disabled) return;
    setLocalError("");
    if (unfinishedQuantity) { setLocalError(t("أكمل كمية الصنف أو احذفه من السلة قبل الدفع")); return; }
    if (pricesChanged) { setLocalError(t("تغيّر سعر أحد الأصناف اعتمد السعر الجديد في السلة قبل التحصيل")); return; }
    if (!shift && !butcher) { setLocalError(t("ابدأ وردية مالية قبل تسجيل المبيعات")); return; }
    if (shift?.supervisor_paused) { setLocalError(t("الوردية موقوفة إداريًا تواصل مع المسؤول لاستئناف البيع")); return; }
    if (!cart.length || lines.length !== cart.length || lines.some((line) => !line.product.available || !Number.isFinite(line.quantity) || line.quantity <= 0 || line.quantity > 9999)) { setLocalError(t("راجع أصناف السلة والكميات قبل التحصيل")); return; }
    if (!warehouseId) { setLocalError(t("اختر مستودع البيع")); return; }
    if (discount < 0 || discount > subtotal || (discountKind === "percent" && discountValue > 100)) { setLocalError(t("الخصم يجب ألا يتجاوز قيمة المبيعات")); return; }
    if (!paymentAccountId) {
      const issue = financePosPaymentAccountIssue({ accounts: data.accounts, shifts: data.shifts, userId: data.userId, paymentKind, butcher, selectedAccountId: paymentAccountId });
      setLocalError(issue ? t(issue.ar, issue.en) : t("تعذر تحديد حساب التحصيل من البيانات الحالية حدّث الأرصدة ثم أعد المحاولة", "The payment account could not be resolved Refresh balances and retry"));
      return;
    }
    const pointsProblem = points.issue(subtotal);
    if (pointsProblem) { setLocalError(t(pointsProblem)); return; }
    let customerPayload: Record<string, unknown>;
    try { customerPayload = butcher ? {} : customer.payload(); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : t("راجع رقم العميل قبل حفظ الفاتورة")); return; }
    const saved = await state.execute("sale", { lines: lines.map((line) => ({ productId: line.productId, quantity: line.quantity, expectedUnitPrice: line.product.price, ...(line.unitId ? { unitId: line.unitId } : {}), ...((line.unit?.priceMode === "cashier" || (!butcher && line.product.priceMode === "cashier")) ? { unitPrice: line.product.price } : {}) })), expectedTotal: totals.total, discount, accountId: paymentAccountId, ...customerPayload, ...(points.points > 0 ? { redeemPoints: points.points } : {}), warehouseId, ...(shift ? { shiftId: shift.id } : {}), note });
    if (saved) { setShowCheckout(false); setCart([]); setQuantityDrafts({}); resetDiscount(); setNote(""); points.reset(); customer.reset(); setCustomerNotice(financePosCustomerNotice(saved.customer, language)); setPagerRefreshKey((value) => value + 1); setPrintQueue((queue) => queue.includes(saved.id) ? queue : [...queue, saved.id]); searchRef.current?.focus(); }
  }

  return <div className={`${styles.page} ${styles.posPage}`} dir={dir} lang={language} data-finance-standard-pos>
    <div className={styles.posLayout}>
    <div className={styles.posMain} role="region" aria-label={t("المنتجات وأدوات الكاشير")}>
    <div className={styles.posControls}>
    <header className={`${styles.header} ${styles.posHeader} ${shiftStyles.header}`}>
      <div><p className={styles.eyebrow}><ReceiptText size={16} aria-hidden="true" />{t("برندة المالية · ")}{displayName(data.cafe.name)}</p><h1 className={styles.title}>{t("الكاشير المالي")}</h1>
        <div className={styles.posShiftMeta} aria-label={t("الوردية الحالية")}><Clock3 size={15} aria-hidden="true" /><span>{shift ? shift.supervisor_paused ? t("ورديتك موقوفة إداريًا") : hospital ? t("وردية الصندوق مفتوحة", "Drawer shift open") : t("ورديتك مفتوحة") : outgoing ? t("ورديتك بانتظار الاستلام") : butcher ? t("البيع متاح والوردية اختيارية") : t("ابدأ ورديتك")}</span>{!!currentShiftNumber && <bdi dir="ltr">#{currentShiftNumber}</bdi>}</div>
      </div>
      <div className={`${styles.posHeaderTools} ${shiftStyles.headerTools}`}>
      {hospital ? <select className={styles.secondary} data-pos-language-toggle value={language}
        aria-label={language === "fr" ? "Langue de la caisse" : t("لغة الكاشير", "Cashier language")}
        onChange={event => setLanguage(event.target.value === "fr" ? "fr" : event.target.value === "en" ? "en" : "ar")}>
        <option value="ar" lang="ar">العربية</option><option value="en" lang="en">English</option><option value="fr" lang="fr">Français</option>
      </select> : <button type="button" className={styles.secondary} data-pos-language-toggle onClick={() => setLanguage(language === "ar" ? "en" : "ar")} aria-label={language === "ar" ? "Switch cashier to English" : "تغيير لغة الكاشير إلى العربية"}>{language === "ar" ? "English" : "العربية"}</button>}
      {hospital && <><HospitalOrdersToolbar snapshot={data} shiftId={shift?.id ?? null} onRefresh={state.refresh} />{canReadLoyalty && <FinancePosLoyaltyReader key={`${data.cafe.id}:${data.userId}`} slug={data.cafe.slug} />}</>}
      <div className={shiftStyles.controls} aria-label={t("إدارة الوردية")}>
        {hospital && drawers.length > 0 && <label className={shiftStyles.selector}>{t("صندوق الكاشير", "Cashier drawer")}<select value={drawerId} disabled={disabled || loggingOut} onChange={event => selectDrawer(event.target.value)}>{drawers.map(item => <option key={item.id} value={item.id}>{language === "fr" ? t(item.name) : displayName(item.name)}</option>)}</select></label>}
        {hospital && closableShifts.length > 1 && <label className={shiftStyles.selector}>{t("الوردية المطلوب إقفالها", "Shift to close")}<select value={closeTarget?.id} disabled={disabled || loggingOut} onChange={event => setCloseTargetId(event.target.value)}>{closableShifts.map(item => <option key={item.id} value={item.id}>{item.shift_number ? `#${item.shift_number} · ` : ""}{date(item.opened_at)}</option>)}</select></label>}
        {allows("shift_open") && !shift && !outgoing && incoming.map(item => <button key={item.id} type="button" className={shiftStyles.start} disabled={disabled || loggingOut} title={t(data.accounts.find(account => account.id === item.account_id)?.name ?? t("صندوق الكاشير"))} onClick={() => open({ operation: "shift_accept", title: t("عد النقدية وتأكيد الاستلام"), values: { shiftId: item.id } })}><Plus size={16} aria-hidden="true" />{t("استلام وبدء وردية")}</button>)}
        {allows("shift_open") && (hospital || (!shift && !outgoing && !incoming.length)) && <button type="button" className={shiftStyles.start} disabled={disabled || loggingOut || (!hospital && data.initialized === false)} onClick={() => open({ operation: "shift_open", title: t("بدء وردية جديدة"), ...(hospital ? { values: { accountId: drawerId } } : {}) })}><Plus size={16} aria-hidden="true" />{t("بدء وردية جديدة")}</button>}
        {hospital && closeTarget && <button type="button" className={shiftStyles.end} disabled={disabled || loggingOut || !allows("shift_close")} onClick={() => { state.clearFeedback(); setLocalError(""); void submitOperation("shift_close", { shiftId: closeTarget.id, ...(data.role === "owner" && closeTarget.user_id !== data.userId ? { supervisorClose: true } : {}) }); }}><ReceiptText size={16} aria-hidden="true" />{t("إقفال الوردية وطباعة التقرير", "Close shift and print report")}{closeTarget.shift_number ? <bdi>#{closeTarget.shift_number}</bdi> : null}</button>}
        {!hospital && shift && <button type="button" className={shiftStyles.end} disabled={disabled || loggingOut || cart.length > 0 || !allows("shift_close")} title={cart.length ? t("احفظ السلة أو أفرغها قبل إنهاء الوردية") : t("عد النقدية وحدد جهة التسليم لإقفال الوردية")} onClick={() => open({ operation: "shift_close", title: slug && !butcher ? t("إنهاء الوردية وتسجيل الخروج") : t("إنهاء الوردية"), values: { shiftId: shift.id } })}><LogOut size={16} aria-hidden="true" />{t("إنهاء الوردية")}</button>}
        {slug && (hospital || !shift) && <button type="button" className={shiftStyles.exit} disabled={pending || loggingOut || (!hospital && !!outgoing) || cart.length > 0} onClick={finishLogout}><LogOut size={16} aria-hidden="true" />{t("خروج")}</button>}
      </div>
      {!butcher && !isHospitalStore(data.cafe.slug) && <FinancePosPager slug={slug ?? data.cafe.slug} refreshKey={pagerRefreshKey} />}
      {!offlineEntry && isAldeemCafe(data.cafe) && <Link className={styles.secondary} href={`/finance/${data.cafe.slug}/lab`}><Plus size={17} aria-hidden="true" />{t("طلب للمعمل")}</Link>}
      <FinancePosActions onPrepare={() => { if (ownShift && !ownShift.supervisor_paused && allows("shift_purchase")) void loadPosPurchases(data.cafe.slug, data.userId, ownShift.id).catch(() => {}); }} details={shift && <><span>{t(data.accounts.find((account) => account.id === shift.account_id)?.name ?? t("الصندوق"))}</span><span>{t("بداية الوردية ")}{date(shift.opened_at)}</span>{ownShift && <span>{t("نقدية متوقعة ")}<Numeric value={ownShift.expected_cash} money /></span>}</>}>
      <div className={styles.actions} aria-label={t("أدوات الكاشير والوردية")}>
        {ownShift && allows("supplier_payout") && (data.employeePermissions || data.posPermissions?.supplierPayout !== false) && <button type="button" className={styles.secondary} disabled={disabled || ownShift.supervisor_paused} onClick={() => open({ operation: "supplier_payout", title: t("سداد مورد من الصندوق"), values: { shiftId: ownShift.id } })}>{t("سداد الموردين")}</button>}
        {canReadSales && <button className={styles.secondary} onClick={() => setShowHistory(true)}>{t("سجل المبيعات")}</button>}
        {ownShift && allows("shift_purchase") && <button className={styles.secondary} disabled={disabled || ownShift.supervisor_paused} onClick={() => open({ operation: "shift_purchase", title: t("فاتورة مشتريات"), values: { shiftId: ownShift.id } })}>{t("فاتورة مشتريات")}</button>}
        {canFinance(data.role, "dashboard", data.employeePermissions) && <Link href={dashboardHref ?? (slug ? `/finance/${slug}` : "/dashboard/finance")} className={styles.secondary}><ArrowRight size={16} />{t("الإدارة المالية")}</Link>}
      </div>
      </FinancePosActions>
      <Link className={styles.secondary} href={`/finance/${data.cafe.slug}/approvals`}>{t("طلبات الموافقة", "Approval requests")}</Link>
      <FinancePosFullscreen />
      </div>
    </header>
      <div className={`${styles.toolbar} ${styles.posToolbar}`}><label className={styles.searchBox}><Search size={18} aria-hidden="true" /><input ref={searchRef} className={styles.search} placeholder={t("ابحث عن صنف")} aria-label={t("البحث عن صنف")} value={query} onChange={(event) => setQuery(event.target.value)} /></label><Field label={t("مستودع البيع")}><select value={warehouseId} disabled={disabled} onChange={(event) => setWarehouseId(event.target.value)}>{data.warehouses.filter((warehouse) => warehouse.active).map((warehouse) => <option value={warehouse.id} key={warehouse.id}>{t(warehouse.name)}</option>)}</select></Field></div>
        <div className={styles.categories} aria-label={t("فئات الأصناف")}><button className={styles.category} aria-pressed={!category} onClick={() => setCategory("")}>{t("جميع الأصناف")}</button>{categories.map((name) => <button key={name} className={styles.category} aria-pressed={category === name} onClick={() => setCategory(name)}>{categoryName(name)}</button>)}</div>
    </div>
    <div className={styles.posCatalog} role="region" aria-label={t("قائمة الأصناف القابلة للتمرير")} tabIndex={0}>
    {openingShift && <div className={styles.notice} role="status">{t("جار تأكيد بدء الوردية يمكنك تجهيز السلة أثناء الحفظ", "Confirming shift start You can prepare the cart while saving")}</div>}
    {!openingShift && message && <div className={styles.success} role="status"><Check size={16} style={{ display: "inline", marginInlineEnd: 7 }} aria-hidden="true" />{t(message)}</div>}
    {customerNotice && <div className={styles.notice} role="status">{t(customerNotice)}</div>}
    {(localError || error) && !form && <div className={styles.error} role="alert">{t(localError || error)}</div>}
    {stale && <div className={styles.notice}>{t("توقف تسجيل العمليات حتى تحديث الأرصدة العملية المحفوظة لا تحتاج إلى تكرار")}</div>}
    {!hospital && data.initialized === false && <div className={styles.shiftSetup}><div><strong>{t("الأرصدة الافتتاحية لم تسجل بعد")}</strong><p className={styles.muted}>{t("يُسجل مالك العلامة النقدية الموجودة وأرصدة الشبكة قبل بدء أول وردية")}</p></div>{data.canInitialize && <button type="button" className={styles.primary} disabled={disabled} onClick={() => open({ operation: "opening_balances", title: t("الأرصدة الافتتاحية") })}>{t("تسجيل الأرصدة الافتتاحية")}</button>}</div>}
      <section aria-label={t("منتجات المنيو")}>
        {!products.length && <div className={styles.panel}><Empty title={data.products.length ? t("لا توجد أصناف مطابقة") : t("المنيو خالٍ من الأصناف")}>{data.products.length ? t("جرّب اسمًا آخر أو اختر جميع الأصناف") : t("أضف منتجات العلامة وصورها وأسعارها من إدارة المنيو")}</Empty></div>}
        <div className={styles.products}>{availableProducts.map((product) => {
          const quantity = cart.filter((line) => line.productId === product.id).reduce((sum, line) => sum + line.quantity, 0);
          const stock = quantityAvailable(product);
          return <button type="button" key={product.id} className={styles.product} hidden={!visibleProductIds.has(product.id)} style={!visibleProductIds.has(product.id) ? { display: "none" } : undefined} disabled={cartDisabled || quantity >= 9999 || product.quoteOnly} aria-label={product.quoteOnly ? `${productName(product)}${t(" بانتظار اعتماد السعر")}` : (butcher ? product.butcherDetails?.units[0]?.priceMode === "cashier" : product.priceMode === "cashier") ? `${t("إضافة ")}${productName(product)}${t(" وتحديد السعر")}` : `${t("إضافة ")}${productName(product)}${t(" بسعر ")}${money(product.price)}`} onClick={() => addProduct(product)}>
            <PosProductImage key={product.imageFallbackUrl ?? product.imageUrl} product={product} />
            {quantity > 0 && <span className={styles.productQuantity}>{number(quantity)}</span>}<span className={styles.productBody}><span className={styles.productName}>{productName(product)}</span><span className={styles.productPrice}>{product.quoteOnly ? <span className={styles.muted}>{t(quoteOnlyLabel)}</span> : (butcher ? product.butcherDetails?.units[0]?.priceMode === "cashier" : product.priceMode === "cashier") ? <span className={styles.muted}>{t("تحدد السعر وقت البيع")}</span> : <>{/* The card price reads in Western digits in every POS language (user's word of 2026-12-08) */}<bdi dir="ltr" style={{ fontVariantNumeric: "tabular-nums" }}>{new Intl.NumberFormat(language === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: butcher ? 6 : 3 }).format(product.price)}</bdi><small> {t("ر س")}</small>{butcher && product.butcherDetails?.units[0] && <small> / {t(product.butcherDetails.units[0].label)}</small>}</>}</span>{product.stockTracked && (butcher || soldFromStock(product)) && <span className={stock <= 0 ? styles.negative : styles.muted}>{`${t("رصيد المخزون ")}${stock}`}</span>}</span>
          </button>;
        })}</div>
      </section>
    </div>
    </div>
      <aside className={`${styles.panel} ${styles.cart}`} aria-label={t("سلة المبيعات")}><div className={styles.panelHeader}><h2 className={styles.panelTitle}><ShoppingBag size={18} style={{ display: "inline", marginInlineEnd: 7 }} aria-hidden="true" />{t("طلب جديد")}</h2><span className={styles.badge}>{cartCount}</span></div>
        <div className={styles.cartBody} role="region" aria-label={t("الأصناف المختارة القابلة للتمرير")} tabIndex={0}>
        {!cart.length ? <Empty title={t("ابدأ بإضافة صنف")}>{t("اضغط على صورة الصنف لإضافته إلى السلة")}</Empty> : <div className={styles.cartLines}>{lines.map((line) => <div className={styles.cartLine} key={financeCartKey(line)}><div className={styles.cartLineDetails}><div className={styles.cartProductIdentity}><CartProductImage key={line.product.imageUrl ?? line.productId} src={line.product.imageUrl} /><div><strong>{productName(line.product)}</strong><small><Numeric value={line.product.price} money unitPrice={!!line.unitId} /> {t("للوحدة")}</small>{!butcher && line.product.priceMode === "cashier" && <button type="button" className={butcherStyles.acceptPrice} disabled={cartDisabled} onClick={() => { setCashierPriceProductId(line.productId); setCashierPrice(String(line.product.price)); }}>{t("تعديل السعر", "Edit price")}</button>}{line.priceChanged && <button type="button" className={butcherStyles.acceptPrice} disabled={cartDisabled} onClick={() => setQuantity(line.productId, line.quantity, line.unitId, true, line.cashierPrice ? line.unitPrice : undefined)}>{t("اعتماد السعر الجديد")}<Numeric value={line.currentUnitPrice} unitPrice /></button>}</div></div><div className={styles.quantity} style={{ marginTop: 10 }}><button type="button" disabled={cartDisabled} aria-label={`${t("تقليل كمية ")}${productName(line.product)}`} onClick={() => setQuantity(line.productId, Math.max(0, Math.round((line.quantity - 1) * 1000) / 1000), line.unitId, false, line.cashierPrice ? line.unitPrice : undefined)}><Minus size={14} /></button><FinanceTouchNumberInput min="0.001" max="9999" step={butcher ? "0.001" : "1"} disabled={cartDisabled} value={quantityDrafts[financeCartKey(line)] ?? String(line.quantity)} aria-label={`${t("كمية ")}${productName(line.product)}`} aria-invalid={quantityDrafts[financeCartKey(line)] !== undefined && !validQuantityDraft(quantityDrafts[financeCartKey(line)])} onValueChange={raw => editCartQuantity(line, raw)} /><button type="button" disabled={cartDisabled || line.quantity >= 9999} aria-label={`${t("زيادة كمية ")}${productName(line.product)}`} onClick={() => setQuantity(line.productId, Math.round((line.quantity + 1) * 1000) / 1000, line.unitId, false, line.cashierPrice ? line.unitPrice : undefined)}><Plus size={14} /></button></div></div><div><strong><Numeric value={line.product.price * line.quantity} money /></strong><button className={styles.iconButton} type="button" disabled={cartDisabled} aria-label={`${t("حذف ")}${productName(line.product)}`} onClick={() => setQuantity(line.productId, 0, line.unitId, false, line.cashierPrice ? line.unitPrice : undefined)}><Trash2 size={15} /></button></div></div>)}</div>}
        </div>
        <section className={checkoutStyles.dock} aria-label={t("ملخص الدفع الثابت")}>
          <div className={checkoutStyles.amountCard}><div className={checkoutStyles.amountCaption}><span>{t("الإجمالي المستحق")}</span><small>{cartCount}</small></div><div className={checkoutStyles.amount}><bdi dir="ltr">{new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(totals.total)}</bdi><small>{t("ر س")}</small></div></div>
          {checkoutHint && <p id="pos-checkout-hint" className={checkoutStyles.hint} role="status">{t(checkoutHint)}</p>}
          <button type="button" className={styles.primary} disabled={!!checkoutBlocker} aria-describedby={checkoutHint ? "pos-checkout-hint" : undefined} onClick={beginCheckout}>{needsShift && !checkoutBlocker ? t("بدء الوردية ومتابعة الدفع") : t("الدفع وإصدار الإيصال")}<ArrowRight size={18} aria-hidden="true" /></button>
          <div className={checkoutStyles.utilities}>
            <button type="button" className={styles.secondary} disabled={cartDisabled || !cart.length} onClick={() => { setCart([]); setQuantityDrafts({}); resetDiscount(); setLocalError(""); }}><Trash2 size={15} aria-hidden="true" />{t("إفراغ السلة")}</button>
            <div className={shiftStyles.syncTools}><button type="button" className={styles.iconButton} disabled={pending || state.offline.syncing || loggingOut} aria-label={t("تحديث ومزامنة الكاشير")} title={t("تحديث ومزامنة الكاشير")} onClick={state.refresh}><RefreshCw size={18} aria-hidden="true" /></button><FinancePosOfflineStatus state={state.offline} /></div>
          </div>
        </section>
      </aside>
    </div>
    <Modal open={!!cashierPriceProduct} title={cashierPriceProduct ? productName(cashierPriceProduct) : t("تحديد السعر", "Set price")} onClose={() => setCashierPriceProductId(null)} panelClassName={checkoutStyles.dialog} footer={<button type="button" className={styles.primary} disabled={cartDisabled || !cashierPriceValid} onClick={saveCashierPrice}>{t("اعتماد السعر", "Confirm price")}<Check size={18} aria-hidden="true" /></button>}>
      <Field label={t("سعر الوحدة بالريال", "Unit price in SAR")} hint={t("أدخل سعرًا أكبر من صفر بحد أقصى خانتين عشريتين", "Enter a price above zero with up to two decimal places")}><input type="number" inputMode="decimal" dir="ltr" min="0.01" max="100000" step="0.01" autoFocus value={cashierPrice} disabled={cartDisabled} aria-invalid={cashierPrice !== "" && !cashierPriceValid} onChange={event => setCashierPrice(event.target.value)} /></Field>
      {cashierPrice !== "" && !cashierPriceValid && <p role="alert" className={styles.error}>{t("السعر غير صالح", "Invalid price")}</p>}
    </Modal>
    <Modal open={!!unitProduct} title={unitProduct ? productName(unitProduct) : t("وحدة البيع")} onClose={() => setUnitProductId(null)} panelClassName={checkoutStyles.dialog} footer={<button type="button" className={styles.primary} disabled={cartDisabled || !selectedUnit || !unitQuantityValid || !unitPriceValid || !unitStockCompatible} onClick={addSelectedUnit}><Plus size={18} aria-hidden="true" />{t("إضافة إلى الطلب")}</button>}>
      <div className={butcherStyles.form}>
        {localError && <p className={styles.error} role="alert">{t(localError)}</p>}
        <fieldset className={butcherStyles.units}><legend>{t("اختر وحدة البيع")}</legend>{unitProduct?.butcherDetails?.units.map(unit => {
          const compatible = !unitProduct.stockTracked || butcherStockFactor(unitProduct.butcherDetails!.units[0].id, unit.id) !== null;
          return <button key={unit.id} type="button" className={butcherStyles.unit} aria-pressed={unit.id === selectedUnitId} disabled={!compatible || cartDisabled} title={!compatible ? t("هذه الوحدة تحتاج ربط مخزون متوافق") : undefined} onClick={() => { if (unit.id !== selectedUnitId) { setUnitQuantity(""); setCashierUnitPrice(""); } setSelectedUnitId(unit.id); }}><strong className={butcherStyles.unitName}><i className={butcherStyles.selectionMark} aria-hidden="true">{unit.id === selectedUnitId && <Check size={18} strokeWidth={3} />}</i>{t(unit.label)}</strong><span className={butcherStyles.unitPrice}>{unit.priceMode === "cashier" ? t("تحدد السعر وقت البيع") : <><bdi>{new Intl.NumberFormat(language === "fr" ? "fr-FR" : language === "ar" ? "ar-SA" : "en-SA", { maximumFractionDigits: 6 }).format(unit.price)}</bdi>{t("ر س")}</>}</span></button>;
        })}</fieldset>
        <div className={butcherStyles.quantity}><Field label={`${t("الكمية")}${selectedUnit ? ` بالـ${selectedUnit.label}` : ""}`}><FinanceTouchNumberInput min="0.001" max="9999" step="0.001" placeholder={t("أدخل الكمية")} aria-label={t("كمية وحدة البيع")} value={unitQuantity} disabled={cartDisabled} aria-invalid={unitQuantity !== "" && !unitQuantityValid} aria-describedby="butcher-quantity-hint" onValueChange={setUnitQuantity} /></Field><small id="butcher-quantity-hint" className={styles.muted}>{t("يمكن إدخال أجزاء الوحدة حتى ثلاث خانات عشرية")}</small></div>
        {unitQuantity !== "" && !unitQuantityValid && <p className={styles.error} role="alert">{t("أدخل كمية بين ٠٫٠٠١ و٩٩٩٩ بحد أقصى ثلاث خانات عشرية")}</p>}
        {cashierPriced && <div className={butcherStyles.quantity}><Field label={`${t("سعر ")}${selectedUnit.label}${t(" بالريال")}`}><FinanceTouchNumberInput min="0.000001" max="1000000" step="0.000001" placeholder={t("أدخل سعر البيع")} aria-label={t("سعر الوحدة بالريال")} value={cashierUnitPrice} disabled={cartDisabled} aria-invalid={cashierUnitPrice !== "" && !unitPriceValid} aria-describedby="butcher-price-hint" onValueChange={setCashierUnitPrice} /></Field><small id="butcher-price-hint" className={styles.muted}>{t("سعر الوحدة الواحدة وفق إعداد الضريبة المعتمد ويُحفظ في الفاتورة")}</small>{cashierUnitPrice !== "" && !unitPriceValid && <p className={styles.error} role="alert">{t("أدخل سعرًا أكبر من صفر بحد أقصى مليون ريال وست خانات عشرية")}</p>}</div>}
        <div className={butcherStyles.total}><span>{t("قيمة الصنف")}</span><Numeric value={unitQuantityValid && unitPriceValid && selectedUnit ? Math.round((selectedPrice * selectedQuantity + Number.EPSILON) * 100) / 100 : 0} money /></div>
      </div>
    </Modal>
    <Modal open={showCheckout} title={t("الدفع وإصدار الإيصال")} onClose={() => { if (!pending) setShowCheckout(false); }} panelClassName={checkoutStyles.dialog} footer={<div className={checkoutStyles.footer}>
      <div className={checkoutStyles.amountCard}><div className={checkoutStyles.amountCaption}><span>{t("الإجمالي المستحق")}</span><small>{cartCount}</small></div><div className={checkoutStyles.amount}><bdi dir="ltr">{new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(totals.total)}</bdi><small>{t("ر س")}</small></div></div>
      <div className={checkoutStyles.footerActions}>
        {checkoutHint && <p className={checkoutStyles.hint} role="status">{t(checkoutHint)}</p>}
        <button type="button" className={styles.primary} disabled={!!checkoutBlocker || needsShift} onClick={checkout}>{pending ? t("جار تسجيل العملية") : t("تأكيد الاستلام وإصدار إيصال")}<Check size={17} aria-hidden="true" /></button>
        <button type="button" className={styles.secondary} disabled={pending || !lines.length} onClick={previewReceipt}><Eye size={18} aria-hidden="true" />{t("معاينة الإيصال")}</button>
      </div>
    </div>}>
      {(localError || error) && <div className={styles.error} role="alert">{t(localError || error)}</div>}
      {pricesChanged && <div className={styles.notice} role="alert">{t("تغيّر سعر أحد الأصناف أغلق نافذة الدفع وراجع السعر الجديد في السلة قبل التحصيل")}</div>}
      {stale && <div className={styles.notice}>{t("توقف تسجيل العمليات حتى تحديث الأرصدة")}</div>}
        <div className={checkoutStyles.body}><section className={checkoutStyles.breakdown} aria-label={t("الخصم وتفاصيل المبلغ")}><h3 className={checkoutStyles.sectionTitle}>{t("الخصم وتفاصيل المبلغ")}</h3>{autoPercent > 0 && <p className={styles.muted}>{t("خصم عام")} <bdi dir="ltr">{autoPercent}%</bdi></p>}<div className={styles.fields}><Field label={t("الخصم")}><input type="number" min="0" max={discountKind === "percent" ? 100 : subtotal} step="0.01" value={discountValue} disabled={disabled} onChange={(event) => setDiscountValue(Number(event.target.value))} /></Field><Field label={t("نوع الخصم")}><select value={discountKind} disabled={disabled} onChange={(event) => setDiscountKind(event.target.value as "amount" | "percent")}><option value="amount">{t("مبلغ بالريال")}</option><option value="percent">{t("نسبة مئوية")}</option></select></Field></div><FinancePosPoints points={points} disabled={disabled} subtotal={subtotal} />
          <div className={styles.balanceLine}><span>{t("قبل الخصم")}</span><Numeric value={totals.subtotal} money /></div><div className={styles.balanceLine}><span>{t("الخصم")}</span><Numeric value={discount} money /></div><div className={styles.balanceLine}><span>{t("الضريبة ")}{data.settings.vat_rate}% {data.settings.tax_inclusive ? t("ضمن السعر") : ""}</span><Numeric value={totals.tax} money /></div></section><section className={checkoutStyles.payment} aria-label={t("الدفع وبيانات العميل")}>
          <div className={`${styles.form} ${styles.cartFields}`}><fieldset className={styles.paymentMethods} disabled={disabled}>
              <legend>{t("طريقة السداد")}</legend>
              <div className={styles.paymentChoices}>
                <button type="button" className={styles.paymentChoice} aria-pressed={paymentKind === "cash"} onClick={() => { if (paymentKind !== "cash") { setPaymentKind("cash"); } }}><Banknote size={27} aria-hidden="true" /><span>{t("كاش")}</span>{paymentKind === "cash" && <Check size={14} className={styles.paymentSelected} aria-hidden="true" />}</button>
                <button type="button" className={styles.paymentChoice} aria-pressed={paymentKind === "pos"} onClick={() => { if (paymentKind !== "pos") { setPaymentKind("pos"); } }}><CreditCard size={27} aria-hidden="true" /><span>{t("شبكة")}</span>{paymentKind === "pos" && <Check size={14} className={styles.paymentSelected} aria-hidden="true" />}</button>
              </div>
              <details className={styles.paymentOther}>
                <summary>{paymentKind === "bank" ? t("تحويل بنكي") : t("طرق سداد أخرى")}</summary>
                <div className={styles.paymentChoices}>
                  <button type="button" aria-pressed={paymentKind === "bank"} onClick={() => { if (paymentKind !== "bank") { setPaymentKind("bank"); } }}>{t("تحويل بنكي")}</button>
                </div>
              </details>
            </fieldset>
            {!butcher && <FinancePosCustomerField state={customer} disabled={disabled} />}
            <Field label={t("ملاحظة الطلب")}><input maxLength={500} value={note} disabled={disabled} onChange={(event) => setNote(event.target.value)} /></Field>
          </div>
          {paymentKind === "pos" && <p className={styles.notice} style={{ marginTop: 14 }}>{t("أكمل الدفع على جهاز الشبكة وتأكد من نجاحه قبل تسجيل البيع هنا")}</p>}
          {paymentKind === "bank" && <p className={styles.notice} style={{ marginTop: 14 }}>{t("تحقق من وصول التحويل البنكي قبل تسجيل البيع")}</p>}
        </section></div>
    </Modal>
    <Modal open={!!form} title={form?.title ?? t("الوردية")} onClose={() => { if (!pending && !operationBusy) setForm(null); }} panelClassName={["refund", "shift_purchase"].includes(form?.operation ?? "") ? styles.invoicePanel : styles.shiftDialog}>{form && <FinanceOperationForm directPosRefund={data.cafe.slug === "mind-hospital"} key={form.operation} form={form} snapshot={data} pending={pending} error={error || localError} onInventoryBusyChange={setOperationBusy} onInventorySaved={state.applyInventoryCatalog} onInventoryUnitsChanged={state.applyInventoryUnits} onCancel={() => setForm(null)} onSubmit={submitOperation} />}</Modal>
    <Modal open={showHistory} title={t("سجل المبيعات")} onClose={() => setShowHistory(false)} panelClassName="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">{!butcher && <div className={styles.actions}><button type="button" className={styles.secondary} disabled={invoiceMessages.loading || !history.length} onClick={() => void invoiceMessages.refresh()}><RefreshCw size={16} aria-hidden="true" />{t("تحديث حالة الرسائل")}</button></div>}{data.truncated && <p className={styles.notice}>{t("يعرض السجل أحدث العمليات المتاحة")}</p>}{!history.length ? <Empty title={t("لا توجد مبيعات مسجلة")} /> : <div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>{t("المستند")}</th><th>{t("التاريخ")}</th><th>{t("الإجمالي")}</th><th>{t("الحالة")}</th>{!butcher && <th>{t("واتساب")}</th>}<th>{t("الإجراء")}</th></tr></thead><tbody>{history.map((document) => <tr key={document.id}><td>{document.number ? `#${document.number}` : document.local_reference}{document.sync_status && document.sync_status !== "synced" && <small className={styles.muted}>{t(" بانتظار المزامنة")}</small>}</td><td>{date(document.created_at)}</td><td><Numeric value={document.total} money /></td><td>{t(financeDocumentStatus(document))}</td>{!butcher && <td><FinanceInvoiceMessageStatus entry={invoiceMessages.entries[document.id]} offline={document.sync_status === "queued" || document.sync_status === "conflict"} /></td>}<td><div className={styles.actions}><button className={styles.secondary} onClick={() => { setShowHistory(false); setReceiptId(document.id); }}>{t("الإيصال")}</button>{!document.refunded && (!document.sync_status || document.sync_status === "synced") && <button className={styles.danger} disabled={disabled} onClick={() => { setShowHistory(false); open({ operation: "refund", title: t("مرتجع مبيعات #") + (document.number), values: { documentId: document.id } }); }}>{t("إرجاع")}</button>}</div></td></tr>)}</tbody></table></div>}</Modal>
    {closedReceipt && <FinancePosShiftReport key={closedReceipt.id} shiftId={closedReceipt.id} initialReport={closedReceipt.report} pendingReceipts={state.offline.pending.filter(sale => sale.command.payload.shiftId === closedReceipt.id).length} slug={data.cafe.slug} brandId={data.cafe.id} autoPrint onClose={() => setClosedReceipt(null)} />}
    {receiptPreview && <FinanceReceiptDialog preview receiptBrand={state.offline.brand} document={receiptPreview} snapshot={data} onClose={() => setReceiptPreview(null)} />}
    {printDocument && printer.ready && <FinanceReceiptDialog key={`${data.cafe.id}:automatic:${printId}`} document={printDocument} snapshot={data} receiptBrand={state.offline.brand} autoPrint={printer.autoEnabled} backgroundAutoPrint autoPrintKey={printId} onPrint={printer.handler(printId, true)} onClose={() => setPrintQueue((queue) => queue.filter((id) => id !== printId))} />}
    {receipt && <FinanceReceiptDialog key={`${data.cafe.id}:${receiptId}`} document={receipt} snapshot={data} receiptBrand={state.offline.brand} onPrint={printer.handler(receiptId ?? receipt.id, false)} onClose={() => setReceiptId(null)} />}
  </div>;
}
