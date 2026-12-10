'use client';

import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import Image from 'next/image';
import {Barcode, ChevronDown, ImagePlus, Layers3, LoaderCircle, Package, Plus, Save, SlidersHorizontal, Tags, TrendingUp, Warehouse} from 'lucide-react';
import {BundleRecipe, type BundleComponent} from './lifecycle';
import {trackingModes} from '@/lib/erp/inventory-tracking';
import {inventoryItemInput, inventoryItemSchema, type InventorySnapshot, type InventoryItem, type InventoryCatalog, type InventoryItemInput} from '@/lib/erp/inventory';
import {executeInventory} from '@/app/actions/erp-inventory';
import {saveFinanceInventoryUnitAction} from '@/app/actions/finance-inventory-catalog';
import {withBranchScope} from '@/components/erp/branches/context';
import {CreatableSelect} from './creatable-select';
import {UnitTemplateDialog} from './unit-template-dialog';
import {ErpFieldValues} from '@/components/erp/fields/field-values';
import type {ErpCustomField} from '@/lib/erp/custom-fields';
import {Select, type SaveInventory} from './ui';
import s from './item-editor.module.css';
import {isAldeemStockCatalog} from '@/lib/aldeem/catalog';
import {useAldeemInventoryPreferences} from '@/components/aldeem/use-inventory-preferences';
import {uploadInventoryImage} from '@/lib/finance/inventory-image-upload';
import {INVENTORY_IMAGE_MAX_BYTES, inventoryImageUrl} from '@/lib/finance/inventory-catalog';
import {readAldeemItemUnitsAction} from '@/app/actions/aldeem-item-units';
import type {AldeemItemUnitDraft} from '@/lib/aldeem/item-units';

function Field({label, children, wide = false, hint}: {label: string; children: ReactNode; wide?: boolean; hint?: string}) {
  return <label className={`${s.field} ${wide ? s.wide : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
function SectionTitle({icon, title, note}: {icon: ReactNode; title: string; note?: string}) {
  return <header className={s.sectionTitle}><span className={s.sectionIcon} aria-hidden="true">{icon}</span><div><h2>{title}</h2>{note && <p>{note}</p>}</div></header>;
}

export function ItemEditor({snapshot, item, save, busy}: {snapshot: InventorySnapshot; item?: InventoryItem; save: SaveInventory; busy: boolean}) {
  const retail = isAldeemStockCatalog(snapshot.slug);
  const [d, setD] = useState(() => {
    const loaded = inventoryItemInput(item);
    // The discount type the form shows is the one saved: new items start as a percentage, older items without one keep the amount the database applies
    const value = loaded.payload.discountType ? loaded : {...loaded, payload: {...loaded.payload, discountType: item ? 'amount' : 'percent'}};
    const defaults = !item && snapshot.productDefaults ? {...value, kind: snapshot.productDefaults.soldItemType, payload: {...value.payload, tax1: snapshot.productDefaults.tax1, tax2: snapshot.productDefaults.tax2}} : value;
    return !item && retail ? {...defaults, kind: 'product' as const} : defaults;
  });
  const [error, setError] = useState('');
  const [addedCatalogs, setAddedCatalogs] = useState<InventoryCatalog[]>([]);
  const [addedUnits, setAddedUnits] = useState<{id: string; name: string}[]>([]);
  const [lookupPending, setLookupPending] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  // Aldeem: the product photo shown at the cashier and in the workshop requests, saved to the item by executeInventory
  const [imageUrl, setImageUrl] = useState(() => item?.image_path ? inventoryImageUrl(item.image_path, snapshot.slug) : '');
  const [uploading, setUploading] = useState(false);
  const lookupLock = useRef(false);
  // Aldeem: a barcode for each unit of the item and, when its template allows it, a price for each unit other than the sale unit
  const [unitCodes, setUnitCodes] = useState<Record<string, AldeemItemUnitDraft>>({});
  const [unitCodesReady, setUnitCodesReady] = useState(!item || !retail);
  useEffect(() => {
    if (!item || !retail) return;
    let live = true;
    readAldeemItemUnitsAction(item.id).then(result => {
      if (!live) return;
      if (result.ok) { setUnitCodes(Object.fromEntries(result.data.units.map(unit => [unit.name, {name: unit.name, barcode: unit.barcode ?? '', price: unit.price === null ? '' : String(unit.price)}]))); setUnitCodesReady(true); }
      else setError(result.message);
    }, () => { if (live) setError('تعذر قراءة باركود الوحدات أعد تحميل الصفحة'); });
    return () => { live = false; };
  }, [item, retail]);
  const lookupRequests = useRef(new Map<string, string>());
  const priceFromMargin = useRef(Number(item?.meta.payload.margin ?? 0) > 0);
  const errorId = useId();
  const templateFieldId = useId();
  const unitCodesId = useId();
  const set = (key: string, value: unknown) => setD(current => ({...current, [key]: value}));
  function detail(key: string, value: unknown) {
    if (key === 'margin') priceFromMargin.current = true;
    if (key === 'salePrice') priceFromMargin.current = false;
    const recalculate = priceFromMargin.current && ['margin', 'buyPrice', 'buyUnitName', 'saleUnitName'].includes(key);
    setD(current => {
      const next = {...current, payload: {...current.payload, [key]: value}};
      return recalculate ? applyMargin(next) : next;
    });
  }
  const catalogs = [...snapshot.catalogs, ...addedCatalogs.filter(row => !snapshot.catalogs.some(existing => existing.id === row.id))];
  const units = [...snapshot.units, ...addedUnits.filter(row => !snapshot.units.some(existing => existing.id === row.id))];
  const catalog = (kind: string) => catalogs.filter(row => row.kind === kind && row.active);
  const fields = (snapshot.settings.payload.itemFields ?? []) as ErpCustomField[];
  const disabled = busy || lookupPending || templateOpen || uploading || !unitCodesReady || !(item ? snapshot.canUpdate : snapshot.canCreate);
  async function uploadImage(file?: File) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > INVENTORY_IMAGE_MAX_BYTES) { setError('اختر صورة JPG أو PNG أو WebP بحجم لا يتجاوز 3 ميجابايت'); return; }
    setUploading(true); setError('');
    try {
      const result = await uploadInventoryImage(`/api/finance/${encodeURIComponent(snapshot.slug)}/inventory-image`, file, new AbortController().signal, () => undefined);
      detail('imagePath', result.path); setImageUrl(result.url);
    } catch { setError('تعذر رفع صورة المنتج حاول مجددًا'); }
    finally { setUploading(false); }
  }
  function markLookupPending(pending: boolean) { lookupLock.current = pending; setLookupPending(pending); }
  async function createLookup(kind: 'brand' | 'category' | 'unit', typedName: string) {
    if (!snapshot.canCreate) throw new Error('لا تملك صلاحية إضافة سجل جديد');
    const name = typedName.trim();
    const maxLength = kind === 'unit' ? 30 : 150;
    if (!name || name.length > maxLength) throw new Error(`اكتب اسمًا من حرف إلى ${maxLength} حرفًا`);
    const existing = (kind === 'unit' ? units : catalog(kind)).find(row => row.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    if (existing) return {id: existing.id, name: existing.name};
    const scope = withBranchScope({}, snapshot).branchScope;
    const key = JSON.stringify([snapshot.slug, kind, name, kind === 'unit' ? null : scope]);
    let requestId = lookupRequests.current.get(key);
    if (!requestId) { requestId = crypto.randomUUID(); lookupRequests.current.set(key, requestId); }
    if (kind === 'unit') {
      const result = await saveFinanceInventoryUnitAction({name, requestId}, snapshot.slug);
      if (!result.ok) throw new Error(result.message);
      if (!result.unit?.id) throw new Error('تعذر تأكيد حفظ الوحدة أعد المحاولة بنفس الاسم');
      setAddedUnits(rows => [...rows.filter(row => row.id !== result.unit.id), result.unit]);
      return result.unit;
    }
    const result = await executeInventory(withBranchScope({action: 'catalog', payload: {kind, name, active: true}, requestId, id: '', revision: 0}, snapshot), snapshot.slug);
    if (!result.ok) throw new Error(result.message);
    if (!result.data?.id) throw new Error('تعذر تأكيد الحفظ أعد المحاولة بنفس الاسم');
    const row: InventoryCatalog = {id: result.data.id, name, kind, active: true, payload: {}, revision: 1};
    setAddedCatalogs(rows => [...rows.filter(existing => existing.id !== row.id), row]);
    return {id: row.id, name: row.name};
  }
  const money = (value: unknown) => Number(value ?? 0).toLocaleString('ar-SA', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  const selectedTemplate = catalogs.find(row => row.id === d.unitTemplateId && row.kind === 'unit_template');
  const templateUnits = (selectedTemplate?.payload.units ?? []) as {name: string; factor: number}[];
  const unitOptions = templateUnits.map(unit => ({id: unit.name, name: unit.name}));
  const baseUnitName = units.find(unit => unit.id === d.unitId)?.name ?? '';
  const codeUnits = selectedTemplate ? [...templateUnits].sort((a, b) => Number(a.factor) - Number(b.factor)) : baseUnitName ? [{name: baseUnitName, factor: 1}] : [];
  const unitPricesAllowed = !!selectedTemplate && selectedTemplate.payload.unitPrices === true;
  const saleUnitName = String(d.payload.saleUnitName || baseUnitName);
  const saleFactor = Number(codeUnits.find(unit => unit.name === saleUnitName)?.factor ?? 1) || 1;
  const setUnitCode = (name: string, key: 'barcode' | 'price', value: string) => setUnitCodes(current => ({...current, [name]: {name, barcode: current[name]?.barcode ?? '', price: current[name]?.price ?? '', [key]: value}}));
  function applyMargin(value: InventoryItemInput, template = catalogs.find(row => row.id === value.unitTemplateId && row.kind === 'unit_template')): InventoryItemInput {
    const templateUnits = (template?.payload.units ?? []) as {name: string; factor: number}[];
    const baseName = units.find(unit => unit.id === value.unitId)?.name ?? '';
    const factor = (name: unknown) => template ? Number(templateUnits.find(unit => unit.name === String(name || baseName))?.factor) : 1;
    const buyFactor = factor(value.payload.buyUnitName);
    const saleFactor = factor(value.payload.saleUnitName);
    const cost = Number(value.payload.buyPrice ?? 0);
    const margin = Number(value.payload.margin ?? 0);
    if (![cost, margin, buyFactor, saleFactor].every(Number.isFinite) || cost < 0 || margin < 0 || buyFactor <= 0 || saleFactor <= 0) return value;
    // Prices are per selected unit; apply the markup to cost in the sale unit.
    const salePrice = Math.round((cost / buyFactor * saleFactor * (1 + margin / 100) + Number.EPSILON) * 100) / 100;
    return {...value, payload: {...value.payload, salePrice}};
  }
  function applyTemplate(template?: InventoryCatalog) {
    const recalculate = priceFromMargin.current;
    if (!template) {
      const baseName = units.find(unit => unit.id === d.unitId)?.name ?? '';
      setD(current => {
        const next = {...current, unitTemplateId: '', payload: {...current.payload, buyUnitName: baseName, saleUnitName: baseName}};
        return recalculate ? applyMargin(next) : next;
      });
      return;
    }
    const templateUnits = (template.payload.units ?? []) as {name: string; factor: number}[];
    const base = templateUnits.find(unit => Number(unit.factor) === 1);
    const baseUnit = units.find(unit => unit.name === base?.name);
    if (!baseUnit) { setError('وحدة أساس القالب غير متاحة حدّث البيانات ثم اختر القالب'); return; }
    setError('');
    setD(current => {
      const next = {...current, unitTemplateId: template.id, unitId: baseUnit.id, payload: {...current.payload,
        buyUnitName: templateUnits.some(unit => unit.name === current.payload.buyUnitName) ? current.payload.buyUnitName : baseUnit.name,
        saleUnitName: templateUnits.some(unit => unit.name === current.payload.saleUnitName) ? current.payload.saleUnitName : baseUnit.name,
      }};
      return recalculate ? applyMargin(next, template) : next;
    });
  }
  // «تتبع المنتجات» of the inventory settings decides, as the database does; an item already tracked keeps showing its mode
  const showTrackingMode = Boolean(snapshot.settings.payload.trackingEnabled || item?.meta.tracking_mode && item.meta.tracking_mode !== 'quantity');
  // Aldeem has no assembly document a recipe acts on: the recipe shows only to clear one saved before
  // A gift box is a product with components: the section follows «تجميع المنتجات وتفكيكها» and stays for a box that already has them
  const showBundle = d.kind === 'product' && Boolean(snapshot.settings.payload.bundlesEnabled || Array.isArray(d.payload.bundleComponents) && d.payload.bundleComponents.length > 0);
  // Aldeem's advanced pricing is the minimum price switch of its sales settings; a recorded minimum stays visible because it still applies
  const preferences = useAldeemInventoryPreferences(retail);
  const showMinimum = !retail || preferences?.advancedPricing === true || Number(d.payload.minimumPrice ?? 0) > 0;
  // «استخدام وحدات متعددة لكل صنف» and «اللغة الثانوية» switched off in the Aldeem inventory settings; an item on a template keeps it
  const showTemplates = !retail || snapshot.settings.payload.multiUnits !== false || !!item?.meta.unit_template_id;
  const showSecondaryName = !retail || snapshot.settings.payload.secondaryLanguage !== false;
  const priceInput = (key: string, label: string, suffix?: string) => <Field label={label}><span className={s.amountInput}><input type="number" aria-label={label} min={0} max={key.startsWith('tax') ? 100 : 1e9} step="0.01" value={Number(d.payload[key] ?? 0)} onChange={event => detail(key, Number(event.target.value))}/>{suffix && <span aria-hidden="true">{suffix}</span>}</span></Field>;

  return <><form className={s.form} dir="rtl" aria-busy={busy || lookupPending} aria-describedby={error ? errorId : undefined} onSubmit={async event => {
    event.preventDefault();
    if (disabled || lookupLock.current) return;
    const parsed = inventoryItemSchema.safeParse(d);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'راجع بيانات الصنف'); return; }
    if (retail) {
      const rows = codeUnits.map(unit => ({name: unit.name, barcode: (unitCodes[unit.name]?.barcode ?? '').trim(), price: unitPricesAllowed && unit.name !== saleUnitName && (unitCodes[unit.name]?.price ?? '').trim() !== '' ? Number(unitCodes[unit.name]?.price) : null}));
      const wrong = rows.find(row => row.barcode && !/^[0-9A-Za-z-]{3,64}$/.test(row.barcode));
      if (wrong) { setError(`باركود الوحدة ${wrong.name} من ٣ إلى ٦٤ حرفًا إنجليزيًا أو رقمًا`); return; }
      const repeated = rows.find((row, index) => row.barcode && (row.barcode === d.barcode.trim() || rows.findIndex(other => other.barcode === row.barcode) !== index));
      if (repeated) { setError(`باركود الوحدة ${repeated.name} مكرر مع باركود الصنف أو وحدة أخرى`); return; }
      const badPrice = rows.find(row => row.price !== null && !(row.price >= 0 && row.price <= 1000000 && Math.round(row.price * 100) === row.price * 100));
      if (badPrice) { setError(`سعر الوحدة ${badPrice.name} من صفر إلى مليون بمنزلتين عشريتين`); return; }
      parsed.data.payload = {...parsed.data.payload, unitCodes: rows};
    }
    setError('');
    await save('item', parsed.data, item?.id, item?.meta.revision ?? 0);
  }}>
    {error && <p id={errorId} role="alert" className={s.error}>{error}</p>}
    <fieldset className={s.controls} disabled={disabled}>
      <legend className={s.srOnly}>{item ? 'تعديل بيانات الصنف' : 'بيانات الصنف الجديد'}</legend>
      <div className={s.columns}>
        <section className={s.card}>
          <SectionTitle icon={<Package size={20}/>} title="تفاصيل الصنف" note="الاسم والتصنيف ووحدات التعامل"/>
          <div className={s.cardBody}>
            <div className={s.identityRow}>
              <Field label="اسم الصنف *"><input required maxLength={150} placeholder={retail ? 'مثل كليجا القصيم أو معمول التمر أو بوكس حلويات' : 'مثل حبوب قهوة أو أكواب ورقية'} autoComplete="off" value={d.name} onChange={event => set('name', event.target.value)}/></Field>
              <Field label="رمز الصنف SKU"><input dir="ltr" maxLength={60} placeholder={!item && retail ? `اتركه فارغًا ليأخذ ${String(snapshot.settings.payload.itemPrefix ?? 'INV-')}${String(Number(snapshot.settings.payload.nextItemNumber ?? 1)).padStart(6, '0')} أو التالي له` : "اختياري"} value={d.sku} onChange={event => set('sku', event.target.value)}/></Field>
            </div>
            <Field label="الوصف (اختياري)"><textarea rows={3} placeholder="تفاصيل تساعدك على تمييز الصنف" value={String(d.payload.description ?? '')} onChange={event => detail('description', event.target.value)}/></Field>
            <div className={s.grid}>
              <CreatableSelect label="التصنيف" value={d.categoryId} onChange={value => set('categoryId', value)} options={catalog('category')} onCreate={name => createLookup('category', name)} canCreate={snapshot.canCreate} disabled={disabled} maxLength={150} onPendingChange={markLookupPending}/>
              <CreatableSelect label="الماركة" value={d.brandId} onChange={value => set('brandId', value)} options={catalog('brand')} onCreate={name => createLookup('brand', name)} canCreate={snapshot.canCreate} disabled={disabled} maxLength={150} onPendingChange={markLookupPending}/>
              {(!retail || item && item.meta.kind !== 'product') && <Field label="نوع الصنف"><select value={d.kind} onChange={event => set('kind', event.target.value)}><option value="product">صنف مخزني</option><option value="service">خدمة</option><option value="work">بند عمل</option></select></Field>}
              <div><CreatableSelect label="الوحدة الأساسية" value={d.unitId} onChange={value => set('unitId', value)} options={units} onCreate={name => createLookup('unit', name)} canCreate={snapshot.canCreate} disabled={disabled || !!selectedTemplate} maxLength={30} onPendingChange={markLookupPending}/>{selectedTemplate && <p className={s.unitHint}>الوحدة الأساسية مرتبطة بالقالب المختار</p>}</div>
              {showTemplates && <div className={s.field}><label htmlFor={templateFieldId}>قالب الوحدات</label><select id={templateFieldId} value={d.unitTemplateId} onChange={event => applyTemplate(catalog('unit_template').find(row => row.id === event.target.value))}><option value="">بدون قالب وحدات</option>{catalog('unit_template').map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select>{snapshot.canCreate && <button type="button" className={s.addTemplate} onClick={() => setTemplateOpen(true)}><Plus size={15} aria-hidden="true"/>إضافة قالب وحدات</button>}</div>}
              <Field label="الباركود"><span className={s.barcodeInput}><Barcode size={20} aria-hidden="true"/><input dir="ltr" maxLength={64} placeholder="اكتب الباركود أو استخدم القارئ" value={d.barcode} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => set('barcode', event.target.value)}/></span></Field>
              {retail && <>
                <Field label="النكهة"><input maxLength={80} placeholder="مثل فستق أو تمر" autoComplete="off" value={String(d.payload.flavor ?? '')} onChange={event => detail('flavor', event.target.value)}/></Field>
                <Field label="الوزن"><input maxLength={80} placeholder="مثل 500 جرام" autoComplete="off" value={String(d.payload.weight ?? '')} onChange={event => detail('weight', event.target.value)}/></Field>
                <Field label="التعبئة"><input maxLength={80} placeholder="مثل علبة كرتون أو صندوق" autoComplete="off" value={String(d.payload.packaging ?? '')} onChange={event => detail('packaging', event.target.value)}/></Field>
                <Field label="الشكل"><input maxLength={80} placeholder="مثل دائري أو أصابع" autoComplete="off" value={String(d.payload.shape ?? '')} onChange={event => detail('shape', event.target.value)}/></Field>
                <Field label="صورة المنتج" hint="JPG أو PNG أو WebP حتى 3 ميجابايت"><span className={s.imageInput}>{imageUrl ? <Image src={imageUrl} unoptimized width={48} height={48} alt="صورة المنتج"/> : <ImagePlus size={22} aria-hidden="true"/>}<input type="file" aria-label="صورة المنتج" accept="image/jpeg,image/png,image/webp" onChange={event => { void uploadImage(event.target.files?.[0]); event.target.value = ''; }}/>{uploading && <LoaderCircle size={18} className={s.spin} aria-hidden="true"/>}</span></Field>
              </>}
            </div>
          </div>
        </section>
        <section className={s.card}>
          <SectionTitle icon={<TrendingUp size={20}/>} title="التسعير والضريبة" note="أسعار الصنف والخصم الافتراضي"/>
          <div className={s.cardBody}>
            <div className={s.priceRow}><div className={s.priceWithUnit}>{priceInput('buyPrice', 'سعر الشراء', 'ر.س')}{selectedTemplate && <Field label="سعر الشراء لكل"><Select value={String(d.payload.buyUnitName || units.find(unit => unit.id === d.unitId)?.name || '')} onChange={value => detail('buyUnitName', value)} options={unitOptions} required/></Field>}</div><div className={s.priceWithUnit}>{priceInput('salePrice', retail ? 'سعر التجزئة' : 'سعر البيع', 'ر.س')}{selectedTemplate && <Field label="سعر البيع لكل"><Select value={String(d.payload.saleUnitName || units.find(unit => unit.id === d.unitId)?.name || '')} onChange={value => detail('saleUnitName', value)} options={unitOptions} required/></Field>}</div></div>
            {retail && <Field label="سعر الجملة" hint="اختياري لنفس وحدة البيع"><span className={s.amountInput}><input type="number" inputMode="decimal" min="0.01" max="1000000000" step="0.01" value={String(d.payload.wholesalePrice ?? '')} onChange={event => detail('wholesalePrice', event.target.value === '' ? undefined : Number(event.target.value))}/><span aria-hidden="true">ر.س</span></span></Field>}
            {retail && <label className={s.sellable}><input type="checkbox" checked={typeof d.payload.posSellable === 'boolean' ? d.payload.posSellable : Number(d.payload.salePrice ?? 0) > 0} onChange={event => detail('posSellable', event.target.checked)}/><span><strong>يباع في نقاط البيع</strong><small>يظهر الصنف في شاشة الكاشير ويباع منها وتبقى المواد الخام ومواد التغليف خارجها</small></span></label>}
            <div className={s.priceSummary}><span>سعر البيع المسجّل{selectedTemplate ? ` لكل ${String(d.payload.saleUnitName || units.find(unit => unit.id === d.unitId)?.name || '')}` : ''}</span><strong>{money(d.payload.salePrice)} <small>ر.س</small></strong></div>
            {selectedTemplate && <div className={s.unitEquivalents}>{templateUnits.filter(unit => Number(unit.factor) !== 1).map(unit => <span key={unit.name}>{unit.name} = {Number(unit.factor).toLocaleString('ar-SA', {maximumFractionDigits: 6})} {units.find(base => base.id === d.unitId)?.name}</span>)}</div>}
            <div className={s.grid}>{showMinimum && priceInput('minimumPrice', 'أقل سعر بيع', 'ر.س')}{priceInput('margin', 'هامش الربح', '%')}{priceInput('tax1', 'الضريبة الأولى', '%')}{priceInput('tax2', 'الضريبة الثانية', '%')}{retail && priceInput('maxPerSale', 'الحد الأقصى للبيع في الفاتورة')}</div>
            <div className={s.discountSection}><h3><Tags size={17} aria-hidden="true"/> خصم الصنف</h3><div className={s.grid}>
              {priceInput('discount', 'قيمة الخصم', d.payload.discountType === 'amount' ? 'ر.س' : '%')}
              <Field label="نوع الخصم"><select value={String(d.payload.discountType ?? 'percent')} onChange={event => detail('discountType', event.target.value)}><option value="percent">نسبة مئوية</option><option value="amount">مبلغ ثابت</option></select></Field>
            </div></div>
          </div>
        </section>
      </div>
      {d.kind === 'product' && <section className={`${s.card} ${s.stockCard}`}>
        <SectionTitle icon={<Warehouse size={20}/>} title="إدارة المخزون" note="حدد الحد الذي يبدأ عنده تنبيه انخفاض المخزون"/>
        <div className={s.stockFields}>
          {showTrackingMode && <Field label="طريقة التتبع"><select value={String(d.payload.trackingMode ?? item?.meta.tracking_mode ?? 'quantity')} onChange={event => detail('trackingMode', event.target.value)}>{Object.entries(trackingModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>}
          <Field label="حد التنبيه" hint="ينبّهك النظام عندما تقل الكمية المتوفرة عن هذا الحد"><span className={s.amountInput}><input aria-label="حد التنبيه لانخفاض المخزون" type="number" min={0} step="0.001" value={d.minQuantity} onChange={event => set('minQuantity', Number(event.target.value))}/><span>{units.find(unit => unit.id === d.unitId)?.name ?? 'وحدة'}</span></span></Field>
        </div>
      </section>}
      {retail && codeUnits.length > 0 && <section className={s.card} aria-labelledby={unitCodesId}>
        <header className={s.sectionTitle}><span className={s.sectionIcon} aria-hidden="true"><Barcode size={20}/></span><div><h2 id={unitCodesId}>باركود وسعر كل وحدة</h2><p>{unitPricesAllowed ? 'باركود مستقل لكل وحدة وسعر خاص لأي وحدة غير وحدة البيع ويترك فارغًا ليحسب من سعر التجزئة' : 'باركود مستقل لكل وحدة ويحسب سعرها من سعر التجزئة حسب معامل التحويل'}</p></div></header>
        {!unitCodesReady && <p role="status" className={s.unitCodesLoading}>جار قراءة باركود الوحدات وأسعارها</p>}
        <div className={s.unitCodes} role="table" aria-label="وحدات الصنف" aria-busy={!unitCodesReady}>
          <div className={s.unitCodesHead} role="row"><span role="columnheader">الوحدة</span><span role="columnheader">الباركود</span><span role="columnheader">السعر</span></div>
          {codeUnits.map(unit => { const scaled = Math.round(Number(d.payload.salePrice ?? 0) * Number(unit.factor) / saleFactor * 100) / 100; const priced = unitPricesAllowed && unit.name !== saleUnitName; return <div key={unit.name} className={s.unitCodesRow} role="row">
            <span role="cell" className={s.unitName}><strong>{unit.name}</strong><small>{Number(unit.factor) === 1 ? 'الوحدة الأساسية' : `${Number(unit.factor).toLocaleString('ar-SA', {maximumFractionDigits: 6})} ${baseUnitName}`}{unit.name === saleUnitName ? ' · وحدة البيع' : ''}</small></span>
            <span role="cell"><span className={s.barcodeInput}><Barcode size={18} aria-hidden="true"/><input dir="ltr" maxLength={64} aria-label={`باركود ${unit.name}`} placeholder="باركود الوحدة" value={unitCodes[unit.name]?.barcode ?? ''} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} onChange={event => setUnitCode(unit.name, 'barcode', event.target.value)}/></span></span>
            <span role="cell">{priced ? <span className={s.amountInput}><input type="number" inputMode="decimal" min={0} max={1000000} step="0.01" aria-label={`سعر ${unit.name}`} placeholder={money(scaled)} value={unitCodes[unit.name]?.price ?? ''} onChange={event => setUnitCode(unit.name, 'price', event.target.value)}/><span aria-hidden="true">ر.س</span></span> : <span className={s.unitPrice}>{money(scaled)} <small>ر.س</small></span>}</span>
          </div>; })}
        </div>
      </section>}
      {showBundle && <details className={s.disclosure} open={Array.isArray(d.payload.bundleComponents) && d.payload.bundleComponents.length > 0 ? true : undefined}><summary><span><Layers3 size={20} aria-hidden="true"/><strong>مكونات الصنف المركب</strong><small>اختياري</small></span><ChevronDown size={18} aria-hidden="true"/></summary><div className={s.bundle}><BundleRecipe snapshot={snapshot} itemId={item?.id} value={(d.payload.bundleComponents ?? []) as BundleComponent[]} onChange={value => detail('bundleComponents', value)} disabled={disabled || !snapshot.settings.payload.bundlesEnabled}/></div></details>}
      <details className={s.disclosure} open={fields.length > 0 || !!d.payload.note || !!d.payload.secondaryName || !!d.payload.tags ? true : undefined}>
        <summary><span><SlidersHorizontal size={20} aria-hidden="true"/><strong>تفاصيل إضافية</strong><small>الاسم الثانوي والملاحظات والوسوم</small></span><ChevronDown size={18} aria-hidden="true"/></summary>
        <div className={s.cardBody}><div className={s.grid}>
          {showSecondaryName && <Field label="الاسم باللغة الثانوية"><input maxLength={150} value={String(d.payload.secondaryName ?? '')} onChange={event => detail('secondaryName', event.target.value)}/></Field>}
          <Field label="الوسوم"><input placeholder="كلمات تسهّل البحث عن الصنف" value={String(d.payload.tags ?? '')} onChange={event => detail('tags', event.target.value)}/></Field>
          <Field label="ملاحظات داخلية" wide><textarea rows={3} placeholder="ملاحظات لفريق العمل" value={String(d.payload.note ?? '')} onChange={event => detail('note', event.target.value)}/></Field>
        </div><ErpFieldValues fields={fields} values={(d.payload.customValues ?? {}) as Record<string, unknown>} update={(key, value) => detail('customValues', {...(d.payload.customValues as object ?? {}), [key]: value})} fileContext={item ? {slug: snapshot.slug, recordId: item.id, entityType: 'inventory_item'} : undefined}/></div>
      </details>
    </fieldset>
    <footer className={s.footer}>
      <label className={s.status}><span>حالة الصنف</span><select aria-label="حالة الصنف" disabled={disabled} value={d.status} onChange={event => set('status', event.target.value)}><option value="active">نشط</option><option value="stopped">موقوف</option><option value="inactive">غير نشط</option></select></label>
      <button type="submit" className={s.save} disabled={disabled}>{busy ? <LoaderCircle size={18} className={s.spin} aria-hidden="true"/> : <Save size={18} aria-hidden="true"/>}{busy ? 'جارٍ حفظ الصنف' : item ? 'حفظ التعديلات' : 'حفظ الصنف'}</button>
    </footer>
  </form>{templateOpen && <UnitTemplateDialog snapshot={{...snapshot, catalogs, units}} onClose={() => setTemplateOpen(false)} onSaved={template => { setAddedCatalogs(rows => [...rows.filter(row => row.id !== template.id), template]); applyTemplate(template); setTemplateOpen(false); }}/>}</>;
}
