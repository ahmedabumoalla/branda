"use client";
import { Flower2, Shirt, Scissors, Clock3, ChevronDown, Coffee, Copy, Eye, EyeOff, Flame, Gift, Pencil, Trash2, Boxes } from "lucide-react";
import { ProductMediaDisplay } from "@/components/cafe/product-image";
import { formatAccountMoney } from "@/lib/currency/account-currency";
import { butcherPriceAtSale } from "@/lib/menu/butcher-products";
import { isPromoActive, promoBadgeText, productFinalPrice, type MenuProduct } from "@/lib/mock/menu";
import { getBusinessCopy } from "@/lib/platform/business-copy";
import styles from "./menu-dashboard.module.css";

type Props = {
  product: MenuProduct; index?: number; busy?: boolean; categoryLabel?: string;
  freeProductLabel?: string; businessCategory?: string;
  currencyCode?: string;
  servingCost?: import("@/lib/finance/menu-serving-cost").MenuServingCost | "unavailable" | "unlinked";
  onEdit: () => void; onDuplicate: () => void; onToggleAvailability: () => void; onDelete: () => void;
  onInventoryIngredients?: () => void;
};
export function MenuProductCard({ product, busy = false, categoryLabel, freeProductLabel, onEdit, onDuplicate, onToggleAvailability, onDelete, businessCategory, onInventoryIngredients, currencyCode, servingCost }: Props) {
  const isEvents = getBusinessCopy(businessCategory).kind === "events";
  const isSalon = businessCategory === "hair_salons";
  const isGifts = businessCategory === "gifts_flowers" || businessCategory === "clothing_stores" || businessCategory === "retail_stores" || businessCategory === "pharmacies";
  const promoOn = product.promo != null && isPromoActive(product.promo);
  const finalPrice = productFinalPrice(product.price, product.promo);
  const discounted = promoOn && finalPrice < product.price;
  const hasDetails = !!(product.description || product.ingredients.length || product.promo);
  return <article data-menu-product-id={product.id} aria-busy={busy} className={styles.productCard}>
    <div className={styles.productOverview}>
      <div className={styles.media}>
        <ProductMediaDisplay ownerMenu product={product} alt="" className={styles.mediaAsset}
          fallback={<div className={styles.mediaFallback}>{businessCategory === "clothing_stores" ? <Shirt aria-hidden="true" /> : isGifts ? <Flower2 aria-hidden="true" /> : isSalon ? <Scissors aria-hidden="true" /> : <Coffee aria-hidden="true" />}<span>بدون صورة</span></div>} />
      </div>
      <div className={styles.productIdentity}>
        <p className={styles.categoryLabel}>{categoryLabel ?? product.category}</p>
        <h3 className={styles.productName}>{product.name}</h3>
        <span className={`${styles.availability} ${product.available ? styles.availabilityOn : ""}`}>
          {product.available ? <Eye size={13} aria-hidden="true" /> : <EyeOff size={13} aria-hidden="true" />}
          {isGifts ? (product.available ? "متاح للطلب" : "غير متاح للطلب") : isSalon ? (product.available ? "ظاهر في صفحة الصالون" : "مخفي من صفحة الصالون") : product.available ? "ظاهر في المنيو" : "مخفي من المنيو"}
        </span>
      </div>
    </div>
    <div className={styles.priceRow}>
      <div><span className={styles.priceLabel}>{isEvents ? "رسوم الدخول" : isGifts && product.commerceDetails?.optionGroups?.length ? "السعر الأساسي" : "السعر"}</span><div className={styles.priceValues}>
        <strong className={styles.price}>{product.priceMode === "cashier" ? "يحدد الكاشير السعر" : butcherPriceAtSale(product) ? "يحدده الكاشير عند البيع" : isGifts && product.commerceDetails?.quoteOnly ? "حسب الطلب" : formatAccountMoney(discounted ? finalPrice : product.price, currencyCode)}</strong>
        {discounted && <del className={styles.originalPrice}>{formatAccountMoney(product.price, currencyCode)}</del>}
      </div></div>
      {isEvents ? <span className={styles.secondaryInfo}>السعة {product.eventTicketSettings?.capacity?.toLocaleString("ar-SA") ?? "غير محددة"}<br />{product.eventTicketSettings?.checkinPolicy === "multi_use" ? "دخول متعدد" : "دخول مرة واحدة"}</span>
        : isSalon || isGifts ? <span className={styles.secondaryInfo}>{product.catalogKind === "service" ? "خدمة" : "منتج"}{product.catalogKind === "service" && product.preparationTimeMinutes ? <><Clock3 size={14} aria-hidden="true" />{product.preparationTimeMinutes} دقيقة</> : null}</span> : product.calories !== undefined && <span className={styles.secondaryInfo}><Flame size={14} aria-hidden="true" />{product.calories.toLocaleString("ar-SA")} سعرة</span>}
    </div>
    {servingCost && (typeof servingCost === "string"
      ? <p className={styles.secondaryInfo}>{servingCost === "unavailable" ? "تعذر تحميل تكلفة المكونات" : "لم تُربط مكونات مخزنية"}</p>
      : <details className={styles.productDetails}>
        <summary>تكلفة الحصة <strong>{servingCost.amount === null ? "غير مكتملة" : formatAccountMoney(Number(servingCost.amount.toFixed(2)), currencyCode)}</strong><ChevronDown size={14} aria-hidden="true" /></summary>
        <p className={styles.description}>بحسب متوسط تكلفة المخزون وكمية كل مكوّن في حصة واحدة</p>
        {servingCost.lines.map(line => <p className={styles.description} key={line.itemId}>
          {line.name} · {line.quantity.toLocaleString("ar-SA")} {line.unit} · {line.amount === null ? "تكلفة غير موثقة" : formatAccountMoney(line.amount, currencyCode)}
          {line.divisor > 1 && <> · حصة من تكلفة موزعة على {line.divisor.toLocaleString("ar-SA")} منتجات</>}
        </p>)}
      </details>)}
    {promoOn && product.promo && <p className={styles.activePromo}><Gift size={14} aria-hidden="true" />{promoBadgeText(product.promo)}</p>}
    {hasDetails && <details className={styles.productDetails}>
      <summary>تفاصيل {isEvents ? "التذكرة" : "الصنف"}{product.promo && !promoOn ? " والعرض غير النشط" : ""}<ChevronDown size={14} aria-hidden="true" /></summary>
      {product.description && <p className={styles.description}>{product.description}</p>}
      {product.ingredients.length > 0 && <div className={styles.ingredientList}>{product.ingredients.map(ingredient => <span key={ingredient} className={styles.ingredient}>{ingredient}</span>)}</div>}
      {product.promo && <p className={styles.notice}>فترة العرض <bdi>{product.promo.startDate}</bdi> إلى <bdi>{product.promo.endDate}</bdi></p>}
      {product.promo?.kind === "منتج مجاني مع الطلب" && freeProductLabel && <p className={styles.freeNotice}>يشمل {freeProductLabel}</p>}
    </details>}
    {onInventoryIngredients && <button type="button" className={styles.secondaryAction} disabled={busy} onClick={onInventoryIngredients} aria-label={`مكونات المخزون لصنف ${product.name}`}><Boxes size={16} aria-hidden="true" />مكونات المخزون</button>}
    <div className={styles.cardActions}>
      <button type="button" disabled={busy} onClick={onEdit} className={`${styles.cardButton} ${styles.editButton}`} aria-label={`تعديل ${product.name}`}><Pencil size={15} aria-hidden="true" />تعديل</button>
      <button type="button" disabled={busy} onClick={onToggleAvailability} className={`${styles.cardButton} ${styles.toggleButton}`} aria-label={`${isGifts ? (product.available ? "إيقاف الطلب" : "إتاحة الطلب") : product.available ? "إخفاء" : "إظهار"} ${product.name}`}>{product.available ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}{isGifts ? (product.available ? "إيقاف الطلب" : "إتاحة الطلب") : product.available ? "إخفاء" : "إظهار"}</button>
      <button type="button" disabled={busy} onClick={onDuplicate} className={styles.iconButton} aria-label={`تكرار ${product.name}`} title="تكرار الصنف"><Copy size={17} aria-hidden="true" /></button>
      <button type="button" disabled={busy} onClick={onDelete} className={`${styles.iconButton} ${styles.deleteButton}`} aria-label={`حذف ${product.name}`} title="حذف الصنف"><Trash2 size={17} aria-hidden="true" /></button>
    </div>
  </article>;
}
