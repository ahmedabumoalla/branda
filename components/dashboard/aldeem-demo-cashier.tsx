"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Banknote, Check, CircleCheck, CreditCard, Gift, Minus, Package, Plus, Search, ShoppingBag, Trash2, UserRound, Wallet } from "lucide-react";
import { addAldeemPosCustomer, findAldeemCustomerCard, findAldeemPosCustomers, openAldeemPos, readAldeemCustomerAccount, writeAldeemPos } from "@/app/actions/aldeem-pos";
import { labelQuantity, readScaleLabel, soldByWeight } from "@/lib/aldeem/scale-barcode";
import { useAldeemInventoryPreferences } from "@/components/aldeem/use-inventory-preferences";
import { localCustomerPhone, posMoney, type AldeemCustomerAccount, type AldeemPosContext, type AldeemPosCustomer } from "@/lib/aldeem/pos";
import { pointsDiscount, pointsIssue } from "@/lib/erp/points";
import { previewFinanceTotals } from "@/lib/finance/brand-finance";
import { AldeemCustomerAccountView } from "./aldeem-customer-account";
import { usePosDirectories } from "@/components/aldeem/use-pos-directories";
import { usePosPromotionQuote } from "@/components/aldeem/use-pos-promotion-quote";
import { useAldeemDiscountQuote } from "@/components/aldeem/discounts/use-discount-quote";
import {TaxInvoiceAction} from "@/components/aldeem/tax-counter-workspace";
import { CashierTools } from "@/components/aldeem/cashier-tools";
import { CashierCashMove } from "@/components/aldeem/cashier-cash-move";
import { CashierExchange } from "@/components/aldeem/cashier-exchange";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { WorkshopRequestButton } from "@/components/aldeem/transfers/transfers-workspace";
import { CounterReceiptButton } from "@/components/aldeem/families/counter-receipt";
import { printCashierPdf } from "@/components/aldeem/cashier-print";
import { SettingHelp } from "@/components/aldeem/counter-help";
import { Modal } from "@/components/aldeem/aldeem-modal";
import css from "./aldeem-demo-cashier.module.css";
import { sellerCan, sellerChoice, sellerDiscountCap } from "@/lib/aldeem/seller-permissions";

type HeldSale = { id:string; items:{id:string;sku:string;quantity:number}[]; partyId:string|null; seller:string; network:string; delivery:string; voucher:string; redeem:number; method:"card"|"cash"|"credit"; cash:string; note:string; authorization:string; prices?:Record<string,PriceEdit> };
type PriceEdit = { price:number; mode:"price"|"value"|"gross" };
// A weight label is kilograms: the cart counts the product's sale unit, so convert through its units; null when it has no kilogram or gram unit
function weightInSaleUnits(product:{units?:{name:string;factor:number}[];unitFactor?:number},kilograms:number){const units=product.units??[];const kilo=units.find(u=>/كيلو|كجم|كغ|كلغ|kg/i.test(u.name));const gram=units.find(u=>/جرام|غرام|gram/i.test(u.name)&&!/كيلو|kg/i.test(u.name));const kgFactor=kilo?Number(kilo.factor):gram?Number(gram.factor)*1000:0;const saleFactor=Number(product.unitFactor??1);if(!(kgFactor>0)||!(saleFactor>0))return null;return Math.round(kilograms*kgFactor/saleFactor*1000)/1000;}
// A cart key is the product id, or the product id and a suffix for a separate line of the same product («منع تكرار الصنف» off)
const productOf=(key:string)=>key.split("~")[0];
// A unit barcode adds the item in that unit on its own line, keyed product~u:unit (Khayal Aldeem item units)
const unitOf=(key:string)=>key.includes("~u:")?key.slice(key.indexOf("~u:")+3):null;
type UnitCode={name:string;factor:number;barcode:string|null;price:number};
const unitCodesOf=(product:unknown)=>((product as {unitCodes?:UnitCode[]}|undefined)?.unitCodes??[]);
const toNumber=(value:string)=>Number(value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(",","."));

/** Kept under its old import name so the dashboard retains the mounted cashier during navigation. */
export function AldeemDemoCashier({ initial, onClose, onSaved, canManage }: { canManage:boolean; initial: AldeemPosContext; onClose: () => void; onSaved: () => void }) {
 const [context,setContext]=useState(initial),[catalog,setCatalog]=useState(initial.products),[query,setQuery]=useState(""),[category,setCategory]=useState("الكل");
 // «البيع الافتراضي» of the bound counter wins when the seller may use that method; otherwise the seller's options decide
 const counterSale=initial.operations?.defaultSale,sellerHas=(flag:string)=>!initial.seller||initial.seller.flags.includes(flag);
 const defaultMethod:"cash"|"card"|"credit"=counterSale==="نقدي"&&sellerHas("مبيعات نقدية")?"cash":counterSale==="شبكة"&&sellerHas("إدخال الشبكات")?"card":initial.seller&&!initial.seller.flags.includes("إدخال الشبكات")&&initial.seller.flags.includes("مبيعات نقدية")?"cash":"card";
 const [cart,setCart]=useState<Record<string,number>>({}),[method,setMethod]=useState<"cash"|"card"|"credit">(defaultMethod),[customer,setCustomer]=useState<AldeemPosCustomer|null>(null);
 const [customerQuery,setCustomerQuery]=useState(""),[customers,setCustomers]=useState<AldeemPosCustomer[]>([]),[redeem,setRedeem]=useState(0);
 const [pending,setPending]=useState(false),[searching,setSearching]=useState(false),[error,setError]=useState(""),[uncertain,setUncertain]=useState(false);
 const [completed,setCompleted]=useState<{id:string;number:string;total:number;customerId:string|null}|null>(null),[confirmClose,setConfirmClose]=useState(false),[account,setAccount]=useState<AldeemCustomerAccount|null>(null);
 const request=useRef<{body:string;id:string}|null>(null),lock=useRef(false),customerLookup=useRef(0);
 const [edits,setEdits]=useState<Record<string,PriceEdit>>({});
 const lines=Object.entries(cart).filter(([,q])=>q>0).flatMap(([key,q])=>{const found=catalog.find(x=>x.id===productOf(key));if(!found)return [];const u=unitOf(key),code=u?unitCodesOf(found).find(c=>c.name===u):undefined;if(u&&!code)return [];const p=code?{...found,name:found.name+" — "+code.name,unitName:code.name,unitFactor:code.factor,price:code.price}:found;return [{...p,id:key,productId:found.id,quantity:q,catalogPrice:p.price,price:edits[key]?.price??p.price,edited:!!edits[key]}];});
 // In the product's sale unit: a line in another unit counts by its factor
 const unitRatio=(key:string)=>{const u=unitOf(key);if(!u)return 1;const p=catalog.find(x=>x.id===productOf(key));const code=unitCodesOf(p).find(c=>c.name===u);return code&&p?.unitFactor?code.factor/p.unitFactor:1;};
 const productQuantity=(id:string)=>Object.entries(cart).reduce((n,[key,q])=>productOf(key)===id?n+q*unitRatio(key):n,0);
 const subtotal=lines.reduce((n,p)=>n+Math.round(p.price*p.quantity*100)/100,0);
 const pointInfo=customer?.points??{enabled:false,balance:0};
 const searchBox=useRef<HTMLInputElement>(null);
 const [newCustomer,setNewCustomer]=useState<{name:string;phone:string;id:string}|null>(null),[cardCode,setCardCode]=useState(""),[cashName,setCashName]=useState(""),[cashPhone,setCashPhone]=useState(""),[stockAlert,setStockAlert]=useState("");
 const [manualText,setManualText]=useState(""),[lineDiscText,setLineDiscText]=useState<Record<string,string>>({}),[splitText,setSplitText]=useState("");
 const [notice,setNotice]=useState(""),[roundAuto,setRoundAuto]=useState(false),[roundText,setRoundText]=useState("");
 const [selectedItem,setSelectedItem]=useState(""),[cash,setCash]=useState(""),[note,setNote]=useState(""),[authorization,setAuthorization]=useState("");
 const lastItem=lines.find(p=>p.id===selectedItem)??lines.at(-1);
 const holdKey="aldeem.cashier.held."+initial.userId+"."+initial.point.id;
 const [held,setHeld]=useState<HeldSale[]>(()=>{try{const data=JSON.parse(sessionStorage.getItem(holdKey)??"[]");return Array.isArray(data)?data:[];}catch{return [];}});
 const labelLookup=useCallback(async (term:string)=>{
   const result=await openAldeemPos(initial.point.id,term);
   if(!result.ok)throw new Error(result.message);
   return result.data.products.map(p=>({id:p.id,sku:p.sku,barcode:p.barcode,name:p.name,unit:p.unitName,price:p.price}));
 },[initial.point.id]);
 // «إعدادات الباركود»: reading scale labels, their layout and divisors, and the label symbology
 const scale=useAldeemInventoryPreferences();
 const ops=context.operations;
 // «تعريف البائعين»: no definition means the owner or a user outside the employee register, nothing is restricted
 const seller=context.seller??null;
 const may=(flag:string)=>sellerCan(seller,flag);
 const barcodeOnly=!!seller&&seller.flags.includes("إدخال بالباركود فقط");
 const customerMode=sellerChoice(seller,"إدخال بيانات العميل");
 const printBlocked=sellerChoice(seller,"طباعة الفاتورة")==="تعطيل";
 // «طباعة الفاتورة الرئيسية» of the bound counter: off saves without printing, the last invoice can still be printed
 const autoPrint=!printBlocked&&ops?.counter?.printMain!==false;
 const discountCap=sellerDiscountCap(seller);
 const voucherAllowed=may("استخدام العروض")||may("استخدام كروت الحسم");
 const floorSellerRequired=!!seller&&seller.flags.includes("بائع الصالة إجباري");
 const authRequired=!!seller&&seller.flags.includes("رقم المصادقة إجباري");
 const [sellerId,setSeller]=useState(initial.operations?.sellers.find(s=>s.userId===initial.userId)?.id ?? (initial.operations?.sellers.length===1?initial.operations.sellers[0].id:""));
 const [networkId,setNetwork]=useState(initial.operations?.networks.length===1?initial.operations.networks[0].id:"");
 const [voucher,setVoucher]=useState("");
 const [deliveryCompanyId,setDeliveryCompany]=useState("");
 const directory=usePosDirectories(context.point.id,customer?.id??null,!!ops);
 const buyer=directory.data?.customer;
 const deliveryIssue=deliveryCompanyId&&directory.data&&!directory.data.companies.some(c=>c.id===deliveryCompanyId)?"شركة التوصيل المحددة لم تعد متاحة اختر شركة أخرى أو الاستلام من الكاونتر":"";
 const items=lines.map(p=>({productId:p.productId,quantity:p.quantity,expectedUnitPrice:p.price,...(unitOf(p.id)?{unitName:unitOf(p.id)!}:{}),...(p.edited?{priceEdit:edits[p.id].mode}:{})}));
 // «صلاحيات التعديل»: typed quantity and the three ways of changing a line price, «تفعيل مؤشر» also moves the cursor to the field
 const editable=(label:string)=>!seller||["تفعيل فقط","تفعيل مؤشر"].includes(sellerChoice(seller,label));
 const qtyEdit=editable("الكمية"),priceEdit=editable("سعر البيع"),valueEdit=!!seller&&editable("القيمة"),grossEdit=!!seller&&editable("السعر شامل الضريبة")&&(!context.settings.tax_inclusive||!priceEdit);
 const pointerField=seller?([["qty","الكمية",qtyEdit],["price","سعر البيع",priceEdit],["value","القيمة",valueEdit],["gross","السعر شامل الضريبة",grossEdit]] as const).find(([,label,on])=>on&&sellerChoice(seller,label)==="تفعيل مؤشر")?.[0]:undefined;
 const qtyDigits=/^[0-6]$/.test((seller?.limits.digits??"").trim())?Number(seller!.limits.digits.trim()):3;
 function setPrice(id:string,raw:string,mode:PriceEdit["mode"],quantityNow:number,catalogPrice:number,minimum:number){
  const typed=toNumber(raw);if(!Number.isFinite(typed)||typed<0){setError("أدخل رقمًا صحيحًا");return;}
  const vat=Number(context.settings.vat_rate)||0;
  const price=Math.round((mode==="value"?typed/(quantityNow||1):mode==="gross"&&!context.settings.tax_inclusive?typed/(1+vat/100):typed)*10000)/10000;
  if(price<minimum){setError("السعر أقل من الحد الأدنى للصنف وهو "+posMoney(minimum)+" ر س");return;}
  setError("");setCompleted(null);setEdits(current=>{const next={...current};if(Math.abs(price-catalogPrice)<0.00005)delete next[id];else next[id]={price,mode};return next;});
 }
 const quote=usePosPromotionQuote(context.point.id,{lines:items,sellerId:sellerId||null,partyId:customer?.id??null,voucherCode:voucher.trim()},!!ops);
 // Branch and branch-staff discounts come from «الخصومات»; the sale recomputes them on the server
 // Branch discounts apply after promotions: the quote carries the same seller and voucher the sale sends
 const pricing=useAldeemDiscountQuote(context.point.id,items,customer?.id??null,ops?{sellerId:sellerId||null,voucherCode:voucher.trim()}:null);
 const promoDiscount=quote.data?.discount??0,pricingDiscount=pricing.data?.discount??0;
 const offerDiscount=promoDiscount+pricingDiscount;
 const afterOffers=Math.max(0,subtotal-offerDiscount);
 // «استخدام الخصم»: a manual discount on the invoice, on lines or as «الحسم», checked again with the cap in the database
 const discountMode=seller?({"على إجمالي الفاتورة":"invoice","على مستوى الصنف":"line","الحسم":"hasm"} as Record<string,"invoice"|"line"|"hasm">)[sellerChoice(seller,"استخدام الخصم")]:"invoice";
 const lineDiscountByLine=discountMode==="line"?Object.fromEntries(lines.map(l=>[l.id,Math.round(toNumber(lineDiscText[l.id]??"")*100)/100]).filter(([,v])=>Number(v)>0)) as Record<string,number>:{};
 // The database checks the item discount per product, so separate lines of one product send one sum
 const lineDiscounts=Object.entries(lineDiscountByLine).reduce<Record<string,number>>((all,[key,v])=>{const id=productOf(key);all[id]=Math.round(((all[id]??0)+v)*100)/100;return all;},{});
 const manualRaw=discountMode==="line"?Object.values(lineDiscounts).reduce((s,v)=>s+v,0):manualText.trim().endsWith("%")&&discountMode==="invoice"?afterOffers*toNumber(manualText.trim().slice(0,-1))/100:toNumber(manualText.trim()||"0");
 const manualDisc=Math.round((Number.isFinite(manualRaw)?manualRaw:-1)*100)/100;
 const manualIssue=manualDisc<0||manualDisc>afterOffers?"راجع الخصم اليدوي فهو لا يتجاوز قيمة الفاتورة بعد العروض":discountMode==="line"&&lines.some(l=>(lineDiscountByLine[l.id]??0)>Math.round(l.price*l.quantity*100)/100)?"خصم السطر أكبر من قيمته":"";
 const capActive=!!seller&&discountCap!==null&&sellerChoice(seller,"حد الحسم")==="على إجمالي الفاتورة";
 const discount=pointsDiscount(redeem,pointInfo),redemptionIssue=pointsIssue(redeem,pointInfo,afterOffers);
 const selectionIssue=ops?.sellerRequired&&!ops.sellers.some(s=>s.id===sellerId)?"اختر البائع لهذا الكاونتر":method==="card"&&ops?.networkRequired&&!ops.networks.some(t=>t.id===networkId)?"اختر الشبكة البنكية للدفع":"";
 const sellerIssue=method==="credit"&&!may("مبيعات آجلة")?"البيع الآجل غير مسموح لك في تعريف البائع":method==="credit"&&!customer?"اختر العميل قبل البيع الآجل":method==="cash"&&!may("مبيعات نقدية")?"البيع النقدي غير مسموح لك في تعريف البائع":method==="card"&&!may("إدخال الشبكات")?"الدفع بالشبكة غير مسموح لك في تعريف البائع":method==="card"&&authRequired&&!authorization.trim()?"أدخل رقم المصادقة الظاهر على إيصال الشبكة":customerMode==="إجباري"&&!customer?"اختر العميل قبل إتمام الفاتورة":floorSellerRequired&&!sellerId?"اختر بائع الصالة قبل إتمام الفاتورة":voucher.trim()&&!voucherAllowed?"استخدام القسائم والعروض غير مسموح لك في تعريف البائع":capActive&&offerDiscount+Math.max(0,manualDisc)>Math.round(subtotal*discountCap!)/100+0.005?`الخصم يتجاوز الحد المسموح لك وهو ${discountCap} بالمئة من إجمالي الفاتورة`:!!seller&&seller.flags.includes("منع الجمع بين الخصم والبونص")&&(quote.data?.bonus??0)>0&&offerDiscount+Math.max(0,manualDisc)>0?"لا يجتمع الخصم مع حافز البائع في تعريفك أزل الخصم أو العرض":"";
 // Every Aldeem sale is a tax invoice: no VAT rate in the account settings means no sale (the database refuses it too)
 const taxMissing=!(Number(context.settings.vat_rate)>0);
 // «حذف أجزاء العملة»: the dropped halalas are an invoice discount, the database checks the amount and the seller choice
 const roundMode=sellerChoice(seller,"حذف أجزاء العملة"),roundToggle=!seller||["تشغيل فقط","تشغيل وتعديل"].includes(roundMode),roundEdit=!seller||["تشغيل وتعديل","تعديل فقط"].includes(roundMode);
 const baseTotals=previewFinanceTotals(lines.map(p=>({quantity:p.quantity,price:p.price})),discount+offerDiscount+(manualIssue?0:manualDisc),context.settings.vat_rate,context.settings.tax_inclusive);
 const fraction=Math.round((baseTotals.total-Math.floor(baseTotals.total))*100)/100;
 const roundingValue=roundAuto?fraction:roundEdit&&roundText.trim()?Math.round(toNumber(roundText)*100)/100:0;
 const roundingIssue=!Number.isFinite(roundingValue)||roundingValue<0||roundingValue>0.99||roundingValue>baseTotals.total?"حذف الكسور أقل من ريال واحد ولا يتجاوز الإجمالي":"";
 const roundingDisc=roundingIssue?0:context.settings.tax_inclusive?roundingValue:Math.round(roundingValue/(1+(Number(context.settings.vat_rate)||0)/100)*100)/100;
 const totals=previewFinanceTotals(lines.map(p=>({quantity:p.quantity,price:p.price})),discount+offerDiscount+(manualIssue?0:manualDisc)+roundingDisc,context.settings.vat_rate,context.settings.tax_inclusive);
 const splitAllowed=!seller||(may("المدفوع نقدًا")&&may("المدفوع شبكة")&&may("إدخال الشبكات"));
 const splitCard=method==="cash"&&splitAllowed&&splitText.trim()?Math.round(toNumber(splitText)*100)/100:0;
 const blocked=!!(taxMissing||manualIssue||roundingIssue||sellerIssue||redemptionIssue||selectionIssue||directory.loading||directory.error||deliveryIssue||quote.pending||quote.error||quote.data?.voucherError||pricing.pending||pricing.error);
 const maxPoints=pointInfo.enabled?Math.max(0,Math.min(pointInfo.balance,Math.floor(afterOffers*(pointInfo.maxRedeemPercent??0)/100/(pointInfo.pointValue||1)))):0;
 const cashDue=Math.round((totals.total-splitCard)*100)/100,splitIssue=splitCard&&(!Number.isFinite(splitCard)||splitCard<0||splitCard>=totals.total)?"جزء الشبكة أقل من الإجمالي":splitCard>0&&ops?.networkRequired&&!ops.networks.some(t=>t.id===networkId)?"اختر الشبكة البنكية لجزء الشبكة":splitCard>0&&authRequired&&!authorization.trim()?"أدخل رقم المصادقة الظاهر على إيصال الشبكة":"";
 const received=cash.trim()===""?cashDue:Number(cash);
 const invalidCash=method==="cash"&&(!!splitIssue||!Number.isFinite(received)||received<cashDue);
 const available=context.point.enabled&&!!context.shift&&!context.shift.supervisor_paused;
 const frozen=pending||uncertain;
 const products=context.products.filter(p=>category==="الكل"||p.category===category);
 const earned=customer&&pointInfo.enabled&&context.pointsSettings.enabled&&totals.total>=context.pointsSettings.minInvoice?Math.floor(totals.total*context.pointsSettings.earnPerRiyal):0;
 function quantity(id:string,next:number){if(frozen)return;const maxPerSale=Number((catalog.find(p=>p.id===productOf(id)) as {maxPerSale?:number}|undefined)?.maxPerSale??0);if(seller&&seller.flags.includes("إيقاف الأصناف التي تجاوزت الحد")&&maxPerSale>0&&productQuantity(productOf(id))-(cart[id]??0)+next>maxPerSale){setError("تجاوزت الحد الأقصى لبيع هذا الصنف في الفاتورة وهو "+maxPerSale);return;}if(next>0&&Math.abs(next*10**qtyDigits-Math.round(next*10**qtyDigits))>1e-6){setError(qtyDigits?"الكمية المسموح لك حتى "+qtyDigits+" خانات عشرية":"الكمية المسموح لك أعداد صحيحة فقط");return;}{const item=catalog.find(p=>p.id===productOf(id)) as {inStocktake?:boolean;name:string}|undefined;if(item?.inStocktake&&next>(cart[id]??0)&&(!seller||seller.flags.includes("تنبيه في الجرد")))setStockAlert(item.name);}if(pointerField&&next>(cart[id]??0))setTimeout(()=>(document.getElementById("edit-"+pointerField+"-"+id) as HTMLInputElement|null)?.select(),0);if(next<=0&&(cart[id]??0)>0&&!may("حذف الأصناف")){setError("حذف الأصناف من السلة غير مسموح لك في تعريف البائع");return;}setSelectedItem(id);setCart(v=>{const value=Math.round(Math.max(0,Math.min(999,next))*10**qtyDigits)/10**qtyDigits;const copy={...v};if(value>0)copy[id]=value;else delete copy[id];return copy;});if(next<=0)setEdits(current=>{if(!current[id])return current;const copy={...current};delete copy[id];return copy;});setError("");setCompleted(null);}
 // «منع تكرار الصنف»: on, or no seller definition, a repeat add raises the product's line; off, every add opens its own line
 function addProduct(id:string,amount:number){const merge=!seller||seller.flags.includes("منع تكرار الصنف");const existing=Object.keys(cart).filter(key=>productOf(key)===id&&(cart[key]??0)>0);if(merge||!existing.length){const key=existing[0]??id;quantity(key,(cart[key]??0)+amount);}else quantity(id+"~"+crypto.randomUUID().slice(0,8),amount);}
 async function addCustomer(){if(!newCustomer||searching||frozen)return;setSearching(true);setError("");try{const r=await addAldeemPosCustomer(context.point.id,newCustomer.name,newCustomer.phone,newCustomer.id);if(r.ok){setNewCustomer(null);choose(r.data);}else setError(r.message);}catch{setError("تعذر إضافة العميل أعد المحاولة");}finally{setSearching(false);}}
 async function readCard(){if(!cardCode.trim()||searching||frozen)return;setSearching(true);setError("");try{const r=await findAldeemCustomerCard(context.point.id,cardCode);if(!r.ok){setError(r.message);return;}if(r.data.length===1){setCardCode("");choose(r.data[0]);}else if(r.data.length)setCustomers(r.data);else setError("لا يوجد عميل بهذا الكرت");}catch{setError("تعذر قراءة الكرت أعد المحاولة");}finally{setSearching(false);}}
 function choose(row:AldeemPosCustomer|null){customerLookup.current++;setSearching(false);setCustomer(row);setCustomers([]);setCustomerQuery("");setRedeem(0);setError("");}
 async function lookup(text:string){const token=++customerLookup.current;if(text.trim().length<2){setCustomers([]);return;}setSearching(true);try{const r=await findAldeemPosCustomers(context.point.id,text);if(token!==customerLookup.current)return;if(r.ok){setCustomers(r.data);if(!r.data.length)setError(may("إضافة عملاء نقديين")?"لا يوجد عميل مطابق أضفه من زر إضافة عميل":"لا يوجد عميل مطابق أضفه من صفحة العملاء");const phone=localCustomerPhone(text);const exact=phone.length===10?r.data.filter(p=>localCustomerPhone(p.phone)===phone):[];if(exact.length===1)choose(exact[0]);}else setError(r.message);}catch{if(token===customerLookup.current)setError("تعذر البحث عن العميل أعد المحاولة");}finally{if(token===customerLookup.current)setSearching(false);}}
 async function searchProducts(){if(searching||frozen)return;setSearching(true);setError("");
 // A scale label carries the item code and its weight or price: the cart takes the weighed quantity at once.
 // The exact barcode or code of a product wins first, so a product whose own EAN-13 starts 20 to 29 is never read as a label
 const label=readScaleLabel(query,scale);const wanted=query.trim().toLowerCase();
 try{const first=await openAldeemPos(context.point.id,query);if(!first.ok){setError(first.message);return;}
 const exact=first.data.products.filter(p=>p.available&&[p.barcode,p.sku].some(v=>v&&v.toLowerCase()===wanted));
 // A unit barcode: the item in that unit at its price, the base stock moving by the unit's factor
 const unitHit=exact.length?[]:first.data.products.flatMap(p=>p.available?unitCodesOf(p).filter(c=>!!c.barcode&&c.barcode.toLowerCase()===wanted).map(c=>({p,c})):[]);
 if(unitHit.length===1){const {p,c}=unitHit[0];setContext(first.data);setCategory("الكل");setCatalog(old=>[...old.filter(x=>x.id!==p.id),p]);if(c.name===p.unitName)addProduct(p.id,1);else{const key=p.id+"~u:"+c.name;quantity(key,(cart[key]??0)+1);}setQuery("");searchBox.current?.focus();return;}
 const byLabel=!exact.length&&label;const r=byLabel?await openAldeemPos(context.point.id,label.code):first;if(!r.ok){setError(r.message);return;}setContext(r.data);setCategory("الكل");
 const match=byLabel?r.data.products.filter(p=>p.available&&[p.barcode,p.sku].some(v=>v&&(v===label.prefixCode||v===label.code))):exact;
 if(match.length===1){const add=byLabel?(label.kind==="weight"?weightInSaleUnits(match[0] as {units?:{name:string;factor:number}[];unitFactor?:number},label.quantity??0):labelQuantity(label,match[0].price)):1;if(add===null)setError("هذا الصنف بلا وحدة كيلوجرام فلا يُباع بملصق الوزن");else if(add>0){addProduct(match[0].id,add);setQuery("");searchBox.current?.focus();}else setError("تعذر قراءة وزن الملصق أعد المسح");}
 else if(byLabel)setError("لم يُعرف صنف ملصق الميزان اجعل كود الصنف في الميزان مطابقًا لكود المنتج");
 const found=[...new Map([...first.data.products,...(r===first?[]:r.data.products)].map(p=>[p.id,p] as const)).values()];
 setCatalog(old=>[...old.filter(p=>!found.some(n=>n.id===p.id)),...found]);}catch{setError("تعذر تحميل الأصناف أعد البحث");}finally{setSearching(false);}}
 async function viewAccount(id:string){if(searching||frozen)return;setSearching(true);setError("");try{const r=await readAldeemCustomerAccount(id,context.point.id);if(r.ok)setAccount(r.data);else setError(r.message);}catch{setError("تعذر قراءة حساب العميل أعد المحاولة");}finally{setSearching(false);}}
 // «تشغيل المبيعات المفقودة»: a retry of the same item keeps its request, so a lost answer never records it twice
 const [lostBusy,setLostBusy]=useState(false),lostRequest=useRef<{item:string;id:string}|null>(null);
 async function recordLost(){const item=query.trim();if(lostBusy||item.length<2)return;if(lostRequest.current?.item!==item)lostRequest.current={item,id:crypto.randomUUID()};setLostBusy(true);setError("");
  try{const r=await writeAldeemPos({action:"lost_sale",payload:{pointId:context.point.id,item}},lostRequest.current.id);if(!r.ok){setError(r.message);if(!r.uncertain)lostRequest.current=null;return;}lostRequest.current=null;setNotice("سُجل طلب "+item+" ضمن المبيعات المفقودة");setQuery("");}
  catch{setError("تعذر تأكيد التسجيل أعد المحاولة");}finally{setLostBusy(false);}}
 // «استخدام شاشة العميل»: a window for the screen facing the customer, refreshed with every change of the order
 const display=useRef<Window|null>(null);
 function renderDisplay(){const w=display.current;if(!w||w.closed)return;const d=w.document;d.title="شاشة العميل";d.documentElement.dir="rtl";d.documentElement.lang="ar";d.body.style.cssText="font-family:system-ui,sans-serif;margin:0;padding:28px;background:#fff8f1;color:#3a2117";d.body.replaceChildren();
  const add=(tag:string,text:string,style:string)=>{const el=d.createElement(tag);el.textContent=text;el.style.cssText=style;d.body.appendChild(el);};
  add("h1",context.point.name,"margin:0 0 18px;font-size:30px");if(!lines.length)add("p","أهلًا بكم","font-size:26px");
  for(const l of lines)add("p",l.name+" × "+l.quantity+" = "+posMoney(Math.round(l.price*l.quantity*100)/100)+" ر س","font-size:22px;margin:8px 0");
  if(lines.length)add("h2","الإجمالي "+posMoney(totals.total)+" ر س","margin-top:22px;font-size:36px");}
 function openDisplay(){const w=window.open("","aldeem-customer-display","width=960,height=640");if(!w){setError("اسمح بالنوافذ المنبثقة لفتح شاشة العميل");return;}display.current=w;renderDisplay();}
 useEffect(()=>{renderDisplay();});
 async function checkout(andPrint=false){
  if(lock.current||!available||!lines.length||(!uncertain&&(blocked||invalidCash)))return;
  lock.current=true;setPending(true);setError("");
  const payload={pointId:context.point.id,revision:context.point.revision,partyId:customer?.id??null,method,lines:items,redeemPoints:redeem,...(roundingDisc>0?{rounding:roundingDisc}:{}),...(!manualIssue&&manualDisc>0?{manualDiscount:manualDisc,manualDiscountMode:discountMode,...(discountMode==="line"?{lineDiscounts}:{})}:{}),expectedTotal:totals.total,discountSignature:pricing.data?.signature??"",...(ops?{note,cardAuthorization:method==="card"?authorization:"",directoryRevision:directory.data?.revision,deliveryCompanyId:deliveryCompanyId||null,sellerId:sellerId||null,networkId:method==="card"?(networkId||null):null,voucherCode:voucher.trim(),promotionSignature:quote.data?.signature??""}:{}),...(splitCard>0?{splitCard,cardAuthorization:authorization,splitNetworkId:networkId||null}:{}),...(!customer&&(cashName.trim()||cashPhone.trim())?{cashCustomer:{name:cashName.trim(),phone:cashPhone.trim()}}:{})};
  const command={action:"sale",payload},body=JSON.stringify(command);if(!request.current||(!uncertain&&request.current.body!==body))request.current={body,id:crypto.randomUUID()};
  const submitted=JSON.parse(request.current.body) as typeof command;
  try{
   const r=await writeAldeemPos(submitted,request.current.id);
   if(!r.ok){setError(r.message);setUncertain(r.uncertain);if(!r.uncertain){request.current=null;quote.refresh();pricing.refresh();directory.refresh();}return;}
   setCompleted({id:r.data.id,number:String((r.data as {displayNumber?:string}).displayNumber??r.data.number??r.data.id),total:submitted.payload.expectedTotal,customerId:submitted.payload.partyId});
   const remaining=catalog.map(product=>({...product,quantity:Number((product.quantity-productQuantity(product.id)).toFixed(6))}));setCatalog(remaining);
   request.current=null;setUncertain(false);setVoucher("");setDeliveryCompany("");setCash("");setNote("");setAuthorization("");setCashName("");setCashPhone("");setStockAlert("");setCart({});setEdits({});setManualText("");setLineDiscText({});setSplitText("");setRoundAuto(false);setRoundText("");setCustomer(null);setCustomers([]);setCustomerQuery("");setRedeem(0);setQuery("");setContext(current=>({...current,products:remaining}));setCategory("الكل");setMethod(defaultMethod);setAccount(null);setError("");customerLookup.current++;onSaved();
   if(andPrint)try{await printCashierPdf(context.point.id,r.data.id);}catch{setError("حُفظت الفاتورة وتعذرت الطباعة استخدم طباعة آخر فاتورة");}
  }catch{setUncertain(true);setError("تعذر تأكيد نتيجة الحفظ أعد المحاولة بنفس الطلب للتحقق دون إصدار فاتورة مكررة");}
  finally{lock.current=false;setPending(false);}
 }
 const exchangeIssue=!lines.length?"أضف الأصناف البديلة إلى السلة أولًا":redeem>0?"ألغِ استبدال النقاط قبل الاستبدال":taxMissing?"البيع متوقف حتى تكتمل إعدادات الضريبة":(directory.loading||quote.pending||pricing.pending)?"انتظر اكتمال احتساب الفاتورة":(quote.error||pricing.error||directory.error||quote.data?.voucherError||selectionIssue||"");
 function exchangePayload(m:"cash"|"card"){return {pointId:context.point.id,revision:context.point.revision,partyId:customer?.id??null,method:m,lines:items,redeemPoints:0,...(roundingDisc>0?{rounding:roundingDisc}:{}),...(!manualIssue&&manualDisc>0?{manualDiscount:manualDisc,manualDiscountMode:discountMode,...(discountMode==="line"?{lineDiscounts}:{})}:{}),...(!customer&&(cashName.trim()||cashPhone.trim())?{cashCustomer:{name:cashName.trim(),phone:cashPhone.trim()}}:{}),expectedTotal:totals.total,discountSignature:pricing.data?.signature??"",...(ops?{note,cardAuthorization:m==="card"?authorization:"",directoryRevision:directory.data?.revision,deliveryCompanyId:deliveryCompanyId||null,sellerId:sellerId||null,networkId:m==="card"?(networkId||null):null,voucherCode:voucher.trim(),promotionSignature:quote.data?.signature??""}:{})};}
 // «طباعة الفواتير المعلقة»: a draft slip of a held bill, not a tax invoice
 function printHeld(bill:HeldSale){
  const w=window.open("","_blank","width=420,height=640");if(!w){setError("اسمح بالنوافذ المنبثقة لطباعة الفاتورة المعلقة");return;}
  const doc=w.document;doc.title="فاتورة معلقة";doc.documentElement.dir="rtl";const body=doc.body;body.style.fontFamily="system-ui,sans-serif";body.style.padding="12px";
  const add=(tag:string,text:string)=>{const el=doc.createElement(tag);el.textContent=text;body.appendChild(el);return el;};
  add("h3",context.point.name+" · فاتورة معلقة غير مصدرة");add("p",new Date().toLocaleString("ar-SA",{timeZone:"Asia/Riyadh"}));
  let sum=0;for(const item of bill.items){const p=catalog.find(x=>x.id===productOf(item.id));const price=bill.prices?.[item.id]?.price??p?.price??0;const value=Math.round(price*item.quantity*100)/100;sum+=value;add("p",(p?.name??item.sku)+" × "+item.quantity+" = "+posMoney(value)+" ر س");}
  add("strong","قيمة الأصناف "+posMoney(sum)+" ر س قبل الخصومات");add("p","مسودة للمراجعة وليست فاتورة ضريبية");
  w.focus();w.print();
 }
 function storeHeld(next:HeldSale[]){try{sessionStorage.setItem(holdKey,JSON.stringify(next));setHeld(next);return true;}catch{setError("تعذر حفظ الفاتورة المعلقة على الجهاز");return false;}}
 function holdBill(){
   if(frozen||!lines.length)return;
   const bill:HeldSale={id:crypto.randomUUID(),items:lines.map(p=>({id:p.id,sku:p.sku,quantity:p.quantity})),partyId:customer?.id??null,seller:sellerId,network:networkId,delivery:deliveryCompanyId,voucher,redeem,method,cash,note,authorization,prices:edits};
   if(storeHeld([...held,bill]))clearFields();
 }
 async function resumeBill(bill:HeldSale){
   if(frozen||lock.current)return;
   if(lines.length){setError("علّق الفاتورة الحالية أو أفرغها قبل الاسترجاع");return;}
   lock.current=true;setPending(true);setError("");
   try{
     const products=[...catalog];
     for(const item of bill.items){
       if(products.some(p=>p.id===productOf(item.id)))continue;
       const result=await openAldeemPos(context.point.id,item.sku);
       if(!result.ok)throw new Error(result.message);
       const p=result.data.products.find(p=>p.id===productOf(item.id));
       if(!p)throw new Error("أحد الأصناف المعلقة لم يعد متاحًا في هذه النقطة");
       products.push(p);
     }
     let buyer:AldeemPosCustomer|null=null;
     if(bill.partyId){
       const result=await readAldeemCustomerAccount(bill.partyId,context.point.id);
       if(!result.ok)throw new Error(result.message);
       buyer={...result.data.customer,points:result.data.points};
     }
     if(!storeHeld(held.filter(b=>b.id!==bill.id)))return;
     choose(buyer);setCatalog(products);setCart(Object.fromEntries(bill.items.map(p=>[p.id,p.quantity])));setSeller(bill.seller);setNetwork(bill.network);setDeliveryCompany(bill.delivery);setVoucher(bill.voucher);setRedeem(bill.redeem);setMethod(bill.method);setCash(bill.cash);setNote(bill.note);setAuthorization(bill.authorization);setEdits(bill.prices??{});setCompleted(null);
   }catch(err){setError(err instanceof Error?err.message:"تعذر استرجاع الفاتورة");}
   finally{lock.current=false;setPending(false);}
 }
 const [ask,confirmWindow]=useAldeemConfirm();
 async function newBill(){if(lines.length&&!may("إلغاء فاتورة")){setError("إلغاء الفاتورة الحالية غير مسموح لك في تعريف البائع علّقها أو أكمل بيعها");return;}if(frozen||(lines.length&&!await ask("إلغاء الفاتورة الحالية وبدء فاتورة جديدة؟","فاتورة جديدة")))return;clearFields();}
 function clearFields(){setCashName("");setCashPhone("");setStockAlert("");setCart({});setEdits({});setManualText("");setLineDiscText({});setSplitText("");setRoundAuto(false);setRoundText("");choose(null);setCash("");setAuthorization("");setNote("");setVoucher("");setDeliveryCompany("");setMethod(defaultMethod);setCompleted(null);searchBox.current?.focus();}
 async function close(){if(pending||uncertain||confirmClose)return;if(seller&&!may("السماح بخروج البائع")){setError("الخروج من الكاونتر غير مسموح لك في تعريف البائع اطلب ذلك من المشرف");return;}if(!lines.length){onClose();return;}setConfirmClose(true);try{if(await ask("توجد أصناف في السلة لم يكتمل بيعها هل تريد مغادرة الكاشير؟","مغادرة دون إكمال"))onClose();}finally{setConfirmClose(false);}}
 return <Modal open title={`نقطة بيع الديم — ${context.point.name}`} onClose={()=>void close()} panelClassName={css.panel} size="full" bare><div className={css.cashier}>
  {confirmWindow}<header className={css.context}><div className={css.identity}><span className={css.brandMark}><ShoppingBag size={24}/></span><div><strong>{context.point.branch}</strong><span>الموظف المسؤول: {context.point.employee}</span>{ops?.counter&&<span>الكاونتر {ops.counter.number} · {ops.counter.name}{ops.counter.device?" · الجهاز "+ops.counter.device:""}</span>}</div></div><WorkshopRequestButton className={css.workshopButton} /><CounterReceiptButton className={css.workshopButton} warehouseId={context.point.warehouseId} /><CashierCashMove pointId={context.point.id} allowReceipt={may("مقبوضات")&&ops?.counter?.receipts!==false} allowExpense={may("مصروفات")&&ops?.counter?.payments!==false} disabled={!available||frozen} balance={context.cashBalance} className={css.workshopButton} onDone={(message,delta)=>{setNotice(message);setContext(current=>({...current,cashBalance:Math.round((current.cashBalance+delta)*100)/100}));onSaved();}}/>{ops?.counter?.customerDisplay&&<button type="button" className={css.workshopButton} onClick={openDisplay}>شاشة العميل</button>}<span className={available?css.open:css.closed}>{available?"الوردية مفتوحة":"افتح وردية باسمك من إدارة نقاط البيع"}</span></header>
  {!account&&<CashierTools barcodeFormat={scale?.barcodeFormat} lookup={labelLookup} products={catalog.map(p=>({id:p.id,sku:p.sku,barcode:p.barcode,name:p.name,price:p.price,unit:p.unitName}))} vat={context.settings.vat_rate} inclusive={context.settings.tax_inclusive}
    drawerAllowed={(seller?may("فتح الدرج"):canManage)&&available} printAllowed={!printBlocked} counter={context.point.name} count={lines.reduce((s,l)=>s+l.quantity,0)} busy={frozen||searching||confirmClose} canRepeat={!!lastItem&&available}
    search={()=>{searchBox.current?.focus();searchBox.current?.select();}} repeat={()=>{if(lastItem&&lastItem.available)addProduct(lastItem.productId,1);}} remove={()=>{if(lastItem)quantity(lastItem.id,0);}} clear={newBill} submit={()=>void checkout(autoPrint)} last={()=>printCashierPdf(context.point.id)}/>}
  {stockAlert&&<div className={css.notice} role="alert"><span>تنبيه الجرد: الصنف {stockAlert} ضمن جرد مفتوح في مستودع النقطة راجع الكمية قبل البيع</span><div className={css.inline}><button type="button" onClick={()=>setStockAlert("")}>تم</button></div></div>}
  {notice&&<div className={css.success} role="status"><CircleCheck size={22}/><div><strong>{notice}</strong><span>يظهر في حركة الصندوق وتقرير الوردية</span></div><button type="button" onClick={()=>setNotice("")}>إخفاء</button></div>}
  {completed&&<div className={css.success} role="status"><CircleCheck size={22}/><div><strong>تم حفظ الفاتورة #{completed.number} بقيمة {posMoney(completed.total)} ر س</strong><span>الفاتورة الجديدة جاهزة</span></div>{completed.customerId&&<button disabled={searching} onClick={()=>viewAccount(completed.customerId!)}>حساب العميل</button>}</div>}
  {completed&&<TaxInvoiceAction key={completed.id} doc={completed.id}/>}
  {account?<><button type="button" className={css.back} onClick={()=>setAccount(null)}>العودة للكاشير</button><AldeemCustomerAccountView account={account}/></>:<div className={css.layout}>
   <section className={css.catalog} aria-label="أصناف نقطة البيع"><div className={css.catalogHeading}><div><h3>أصناف الديم</h3><p>منتجات المستودع وأسعار البيع والوحدات المسجلة</p></div><span>{context.products.length} صنف</span></div><form className={css.search} onSubmit={e=>{e.preventDefault();void searchProducts();}}><Search size={19}/><input ref={searchBox} disabled={frozen} value={query} onChange={e=>setQuery(e.target.value)} placeholder="امسح الباركود أو ملصق الميزان أو اكتب اسم الصنف" aria-label="البحث بالاسم أو الباركود أو رقم الصنف"/><button disabled={frozen||searching} type="submit">بحث</button>{ops?.counter?.lostSales&&<button type="button" disabled={frozen||lostBusy||query.trim().length<2} title="يسجل الصنف المكتوب في البحث طلبًا لم يتحول إلى بيع ويظهر في حركات الكاونتر" onClick={()=>void recordLost()}>مبيعات مفقودة</button>}</form><div className={css.categories}>{["الكل",...new Set(context.products.map(p=>p.category).filter(Boolean))].map(value=><button disabled={frozen} type="button" key={value} aria-pressed={category===value} onClick={()=>setCategory(value)}>{value}</button>)}</div>
    <div className={css.products}>{products.map(product=><button type="button" key={product.id} className={css.product} disabled={!available||!product.available||frozen||barcodeOnly||productQuantity(product.id)>=999} title={barcodeOnly?"إدخال الأصناف بالباركود فقط في تعريف البائع":undefined} onClick={()=>addProduct(product.id,1)} aria-label={`إضافة ${product.name}`}><span className={`${css.productArt} ${css.box}`} aria-hidden="true">{product.imageUrl?<img className={css.productImage} src={product.imageUrl} alt="" loading="lazy" decoding="async" onError={event=>{event.currentTarget.hidden=true;}}/>:null}<Package size={47} strokeWidth={1.3}/>{productQuantity(product.id)>0&&<b>{productQuantity(product.id)}</b>}</span><span className={css.productName}>{product.name}</span><span className={css.productUnit}>{product.unitName}{product.sku ? ` / ${product.sku}` : ""}</span><span className={css.productUnit}>رصيد آخر تحديث: {product.quantity.toLocaleString("ar-SA", {maximumFractionDigits: 3})} {product.unitName}</span>{product.pricingError&&<span className={css.productUnit}>{product.pricingError}</span>}<span className={css.productPrice}><strong>{posMoney(product.price)} <small>ر س</small></strong><Plus size={18}/></span></button>)}</div>{!products.length&&<div className={css.empty}><Package size={30}/><strong>لا توجد أصناف متاحة</strong><p>أضف منتجات الحلويات من صفحة المنتجات وحدد سعر البيع والوحدة والمستودع</p></div>}
    <div className={css.ruleNote}><Gift size={18}/><p>{context.pointsSettings.enabled?`كل ريال يكسب ${context.pointsSettings.earnPerRiyal} نقطة وقيمة النقطة ${posMoney(context.pointsSettings.pointValue)} ر س عند الاستبدال`:"النقاط متوقفة في إعدادات الحساب"}</p></div>
   </section>
   <aside className={css.order} aria-label="الطلب والدفع">
     {held.length>0&&<div className={css.held} role="group" aria-label="الفواتير المعلقة">{held.map((b,i)=><span key={b.id}>{may("حذف الفواتير المعلقة")&&<button type="button" disabled={frozen} aria-label={`حذف المعلقة ${i+1}`} onClick={()=>void (async()=>{if(await ask(`حذف الفاتورة المعلقة ${i+1} نهائيًا من هذا الجهاز؟`,"حذف المعلقة"))storeHeld(held.filter(x=>x.id!==b.id));})()}>حذف</button>}{may("طباعة الفواتير المعلقة")&&<button type="button" disabled={frozen} aria-label={`طباعة المعلقة ${i+1}`} onClick={()=>printHeld(b)}>طباعة</button>}<button type="button" disabled={frozen||!may("تشغيل الفواتير المعلقة")} title={may("تشغيل الفواتير المعلقة")?undefined:"تشغيل الفواتير المعلقة غير مسموح لك في تعريف البائع"} onClick={()=>void resumeBill(b)}>استرجاع معلقة {i+1} · {b.items.length} صنف</button></span>)}</div>}
     <div className={css.orderHeading}><div><ShoppingBag size={21}/><h3>الطلب الحالي</h3><span>{lines.reduce((n,p)=>n+p.quantity,0)}</span></div><button type="button" disabled={frozen||!lines.length} className={css.clear} onClick={newBill} aria-label="إفراغ السلة"><Trash2 size={20}/></button></div>
    <section className={css.loyalty} aria-label="العميل والنقاط"><div className={css.loyaltyHeading}><UserRound size={18}/><strong>العميل ونقاط الديم</strong>{customer&&<button disabled={frozen} type="button" onClick={()=>choose(null)}>تغيير</button>}</div>
     {customer?<><div className={css.customer}><div><strong>{customer.name}</strong><span dir="ltr">{customer.phone}</span></div><div className={css.balance}><Wallet size={17}/><strong>{pointInfo.balance}</strong><span>نقطة</span></div></div><p className={css.hint}>قيمة الرصيد {posMoney(pointInfo.balance*(pointInfo.pointValue??0))} ر س</p><button disabled={frozen||searching} type="button" onClick={()=>viewAccount(customer.id)}>استعراض حساب العميل</button>{pointInfo.enabled&&<><label className={css.redeem}>نقاط للاستبدال<div><input disabled={frozen} type="number" min={0} max={maxPoints} step={1} value={redeem} onChange={e=>setRedeem(Number(e.target.value))} aria-invalid={!!redemptionIssue}/><button type="button" disabled={frozen||maxPoints<(pointInfo.minRedeemPoints??1)} onClick={()=>setRedeem(maxPoints)}>استخدام المتاح</button></div></label><p className={redemptionIssue?css.error:css.hint}>{redemptionIssue||`خصم النقاط ${posMoney(discount)} ر س`}</p></>}</>:<><form className={css.customerSearch} onSubmit={e=>{e.preventDefault();void lookup(customerQuery);}}><Search size={16}/><input disabled={frozen} type="search" value={customerQuery} onChange={e=>{const value=e.target.value;setCustomerQuery(value);customerLookup.current++;setSearching(false);setCustomers([]);if(localCustomerPhone(value).length===10)void lookup(value);}} placeholder="اسم العميل أو رقم الجوال" aria-label="البحث عن العميل"/><button disabled={frozen||searching||customerQuery.trim().length<2} type="submit">بحث</button></form><div className={css.customerChoices}>{customers.map(row=><button disabled={frozen} type="button" key={row.id} onClick={()=>choose(row)}><span>{row.name}</span><span>{row.points.balance} نقطة</span></button>)}</div><p className={css.hint}>{searching?"":"اختر العميل لحفظ الفاتورة في حسابه وكسب النقاط"}</p>
     {may("استخدام الكروت الخاصة")&&<form className={css.customerSearch} onSubmit={e=>{e.preventDefault();void readCard();}}><Wallet size={16}/><input disabled={frozen} value={cardCode} onChange={e=>setCardCode(e.target.value)} placeholder="امسح كرت العميل الخاص" aria-label="كرت العميل"/><button disabled={frozen||searching||!cardCode.trim()} type="submit">قراءة</button></form>}
     {may("إضافة عملاء نقديين")&&(newCustomer?<form className={css.newCustomer} onSubmit={e=>{e.preventDefault();void addCustomer();}}><input required minLength={2} maxLength={150} disabled={frozen} value={newCustomer.name} onChange={e=>setNewCustomer({...newCustomer,name:e.target.value})} placeholder="اسم العميل" aria-label="اسم العميل الجديد"/><input required dir="ltr" inputMode="tel" maxLength={20} disabled={frozen} value={newCustomer.phone} onChange={e=>setNewCustomer({...newCustomer,phone:e.target.value})} placeholder="05xxxxxxxx" aria-label="جوال العميل الجديد"/><button disabled={frozen||searching} type="submit">حفظ</button><button type="button" onClick={()=>setNewCustomer(null)}>إلغاء</button></form>:<button type="button" disabled={frozen} onClick={()=>setNewCustomer({name:"",phone:"",id:crypto.randomUUID()})}>إضافة عميل</button>)}
     {may("إدخال عميل نقدي")&&<div className={css.inline}><input disabled={frozen} maxLength={80} value={cashName} onChange={e=>setCashName(e.target.value)} placeholder="اسم العميل النقدي" aria-label="اسم العميل النقدي"/><input dir="ltr" inputMode="tel" disabled={frozen} maxLength={20} value={cashPhone} onChange={e=>setCashPhone(e.target.value)} placeholder="جواله" aria-label="جوال العميل النقدي"/></div>}</>}
    </section>
    <div className={css.cartLines}>{lines.length?lines.map(line=><div className={css.line} key={line.id}><div className={css.lineTitle}><strong>{line.name}</strong>{line.edited&&<span className={css.edited}>سعر معدل</span>}<span>{posMoney(Math.round(line.price*line.quantity*100)/100)} ر س</span></div><div className={css.lineBottom}><span>{posMoney(line.price)} ر س</span><div className={css.quantity}><button disabled={frozen} type="button" onClick={()=>quantity(line.id,line.quantity-1)} aria-label={`تقليل كمية ${line.name}`}><Minus size={15}/></button>{qtyEdit?<input id={"edit-qty-"+line.id} className={css.weight} inputMode="decimal" disabled={frozen} aria-label={soldByWeight(line.unitName)?`وزن ${line.name} بال${line.unitName}`:`كمية ${line.name}`} defaultValue={line.quantity} key={line.quantity} onBlur={e=>{const v=Number(e.target.value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(",","."));if(Number.isFinite(v)&&v>=0)quantity(line.id,v);else e.target.value=String(line.quantity);}} onKeyDown={e=>{if(e.key==="Enter")(e.target as HTMLInputElement).blur();}}/>:<output>{line.quantity}</output>}<button disabled={frozen||line.quantity>=999} type="button" onClick={()=>quantity(line.id,line.quantity+1)} aria-label={`زيادة كمية ${line.name}`}><Plus size={15}/></button></div></div>{(priceEdit||valueEdit||grossEdit||discountMode==="line")&&(()=>{const minimum=Number((line as {minimumPrice?:number}).minimumPrice??0),vat=Number(context.settings.vat_rate)||0,done=(e:React.KeyboardEvent<HTMLInputElement>)=>{if(e.key==="Enter")e.currentTarget.blur();};return <div className={css.lineEdit}>
      {priceEdit&&<label>سعر الوحدة<input id={"edit-price-"+line.id} inputMode="decimal" dir="ltr" disabled={frozen} defaultValue={line.price} key={"p"+line.price} onBlur={e=>setPrice(line.id,e.target.value,"price",line.quantity,line.catalogPrice,minimum)} onKeyDown={done}/></label>}
      {valueEdit&&<label>قيمة السطر<input id={"edit-value-"+line.id} inputMode="decimal" dir="ltr" disabled={frozen} defaultValue={Math.round(line.price*line.quantity*100)/100} key={"v"+line.price+"-"+line.quantity} onBlur={e=>setPrice(line.id,e.target.value,"value",line.quantity,line.catalogPrice,minimum)} onKeyDown={done}/></label>}
      {grossEdit&&<label>السعر شامل الضريبة<input id={"edit-gross-"+line.id} inputMode="decimal" dir="ltr" disabled={frozen} defaultValue={context.settings.tax_inclusive?line.price:Math.round(line.price*(1+vat/100)*100)/100} key={"g"+line.price} onBlur={e=>setPrice(line.id,e.target.value,"gross",line.quantity,line.catalogPrice,minimum)} onKeyDown={done}/></label>}
      {scale?.advancedPricing===true&&minimum>0&&(priceEdit||valueEdit||grossEdit)&&<p className={css.hint} style={{flexBasis:"100%",margin:0}}>الحد الأدنى لسعر الوحدة {posMoney(minimum)} ر س</p>}
      {discountMode==="line"&&<label>خصم السطر<input id={"edit-disc-"+line.id} inputMode="decimal" dir="ltr" disabled={frozen} value={lineDiscText[line.id]??""} onChange={e=>setLineDiscText(current=>({...current,[line.id]:e.target.value}))}/></label>}
     </div>;})()}</div>):<div className={css.emptyCart}><Package size={32}/><strong>ابدأ بإضافة الأصناف</strong><span>فاتورة جديدة</span></div>}</div>
    <div className={css.checkout}><dl className={css.summary}><div><dt>قيمة الأصناف</dt><dd>{posMoney(subtotal)} ر س</dd></div>{promoDiscount>0&&<div><dt>خصم العروض والقسيمة</dt><dd>{posMoney(promoDiscount)} ر س</dd></div>}{pricingDiscount>0&&<div><dt>{pricing.data?.label??"خصم الفرع"}</dt><dd>{posMoney(pricingDiscount)} ر س</dd></div>}{discount>0&&<div><dt>خصم النقاط</dt><dd>{posMoney(discount)} ر س</dd></div>}{!manualIssue&&manualDisc>0&&<div><dt>{discountMode==="hasm"?"الحسم":"الخصم اليدوي"}</dt><dd>{posMoney(manualDisc)} ر س</dd></div>}{roundingDisc>0&&<div><dt>حذف الكسور</dt><dd>{posMoney(roundingValue)} ر س</dd></div>}{context.settings.vat_rate>0&&<div><dt>ضريبة القيمة المضافة</dt><dd>{posMoney(totals.tax)} ر س</dd></div>}<div className={css.total}><dt>الإجمالي</dt><dd>{posMoney(totals.total)} <small>ر س</small></dd></div></dl>{customer&&context.pointsSettings.enabled&&<div className={css.earn}><Gift size={17}/><span>سيكسب العميل {earned} نقطة من هذه الفاتورة</span></div>}
     {ops&&<section className={css.loyalty} aria-label="تفاصيل البيع">
       {buyer?.groupName&&<small>مجموعة العميل · {buyer.groupName}</small>}
       {buyer?.taxNumber&&<div><strong>{buyer.legalName||buyer.name}</strong><div>الرقم الضريبي <bdi>{buyer.taxNumber}</bdi></div>{buyer.address || [buyer.street,buyer.city].filter(Boolean).join("، ")}</div>}
       {(!!directory.data?.companies.length||!!deliveryCompanyId)&&<><SettingHelp label="شركة التوصيل" explanation="اختر الشركة التي ستتولى توصيل الطلب ليُحفظ اسمها في تفاصيل الفاتورة"><label htmlFor="aldeem-delivery-company">شركة التوصيل</label></SettingHelp><select id="aldeem-delivery-company" disabled={frozen||directory.loading} value={deliveryCompanyId} onChange={e=>setDeliveryCompany(e.target.value)}><option value="">استلام من الكاونتر</option>{directory.data?.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></>}
       
       {(directory.error||deliveryIssue)&&<small role="alert">{directory.error||deliveryIssue} {directory.error&&<button disabled={frozen} onClick={directory.refresh}>إعادة المحاولة</button>}</small>}
       {(ops.sellerRequired||floorSellerRequired)&&<><SettingHelp label="البائع" explanation="يسجل البيع والحافز باسم الموظف الذي تختاره من بائعي هذا الكاونتر"><label htmlFor="aldeem-order-seller">البائع</label></SettingHelp><select id="aldeem-order-seller" disabled={frozen} value={sellerId} onChange={e=>setSeller(e.target.value)}><option value="">اختر البائع</option>{ops.sellers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></>}
       <SettingHelp label="رمز القسيمة" explanation="أدخل رمز القسيمة ليظهر المبلغ المتاح للاستخدام على هذه الفاتورة"><label htmlFor="aldeem-order-voucher">رمز القسيمة</label></SettingHelp><input id="aldeem-order-voucher" disabled={frozen||!voucherAllowed} title={voucherAllowed?undefined:"القسائم والعروض غير مسموحة لك في تعريف البائع"} maxLength={80} value={voucher} onChange={e=>setVoucher(e.target.value)}/>
       {method==="card"&&ops.networkRequired&&<><SettingHelp label="شبكة البنك" explanation="اختر الجهاز الذي استلم مبلغ البطاقة ليتسجل التحصيل في حسابه البنكي"><label htmlFor="aldeem-order-network">شبكة البنك</label></SettingHelp><select id="aldeem-order-network" disabled={frozen} value={networkId} onChange={e=>setNetwork(e.target.value)}><option value="">اختر الشبكة</option>{ops.networks.map(t=><option key={t.id} value={t.id}>{t.name} — {t.bank}</option>)}</select></>}
       {quote.pending&&<small role="status">جار احتساب العروض</small>}
       {pricing.error&&<small role="status">{pricing.error} <button disabled={frozen} onClick={pricing.refresh}>إعادة المحاولة</button></small>}
       {quote.data?.labels.length? <small>{quote.data.labels.join("، ")}</small>:null}
       {!!quote.data?.bonus&&<small>حافز البائع {posMoney(quote.data.bonus)} ر س</small>}
       {(quote.error||quote.data?.voucherError||selectionIssue)&&<small role="status">{quote.error||quote.data?.voucherError||selectionIssue} {quote.error&&<button disabled={frozen} onClick={quote.refresh}>إعادة المحاولة</button>}</small>}
     </section>}
     <div className={css.loyalty}><label>ملاحظة الفاتورة<input disabled={frozen} value={note} maxLength={240} onChange={e=>setNote(e.target.value)}/></label>
       {method==="credit"?<small>يُسجل كامل الإجمالي على حساب العميل، والنظام يتحقق من حده الائتماني ومدة السداد عند الحفظ</small>:method==="cash"?<>{splitAllowed&&<label>جزء الشبكة من المبلغ<input disabled={frozen} inputMode="decimal" dir="ltr" value={splitText} placeholder="0" onChange={e=>setSplitText(e.target.value)}/></label>}{splitCard>0&&<label>رقم مصادقة الشبكة<input dir="ltr" disabled={frozen} maxLength={64} value={authorization} onChange={e=>setAuthorization(e.target.value)}/></label>}{splitCard>0&&ops?.networkRequired&&<select aria-label="شبكة البنك" disabled={frozen} value={networkId} onChange={e=>setNetwork(e.target.value)}><option value="">اختر الشبكة</option>{ops.networks.map(t=><option key={t.id} value={t.id}>{t.name} — {t.bank}</option>)}</select>}{may("المدفوع نقدًا")&&<label>المبلغ المستلم نقدًا<input disabled={frozen} type="number" min="0" step="0.01" dir="ltr" value={cash} placeholder={String(cashDue)} onChange={e=>setCash(e.target.value)}/></label>}<small>{splitIssue||(invalidCash?"المبلغ المستلم أقل من المطلوب نقدًا":(splitCard>0?"نقدًا "+posMoney(cashDue)+" وشبكة "+posMoney(splitCard)+" · ":"")+"الباقي للعميل "+posMoney(received-cashDue)+" ر س")}</small></>:<label>رقم مصادقة الشبكة<input dir="ltr" disabled={frozen} maxLength={64} value={authorization} onChange={e=>setAuthorization(e.target.value)}/></label>}
     </div>
     {discountMode&&discountMode!=="line"&&lines.length>0&&<label>{discountMode==="hasm"?"الحسم":"خصم على الفاتورة"}<input inputMode="decimal" dir="ltr" disabled={frozen} value={manualText} placeholder={discountMode==="invoice"?"مبلغ أو نسبة مثل 5%":"مبلغ"} onChange={e=>setManualText(e.target.value)}/></label>}{manualIssue&&<p className={css.error} role="alert">{manualIssue}</p>}
     {(roundToggle||roundEdit)&&lines.length>0&&<div className={css.actionsRow} role="group" aria-label="حذف أجزاء العملة">{roundToggle&&<button type="button" disabled={frozen||(!roundAuto&&fraction<=0)} aria-pressed={roundAuto} onClick={()=>{setRoundAuto(v=>!v);setRoundText("");}}>حذف الهللات{fraction>0?" "+posMoney(fraction):""}</button>}{roundEdit&&<label>خصم الكسور <input className={css.weight} inputMode="decimal" dir="ltr" disabled={frozen} value={roundAuto?String(fraction):roundText} onChange={e=>{setRoundAuto(false);setRoundText(e.target.value);}}/></label>}{roundingIssue&&<small role="alert">{roundingIssue}</small>}</div>}
     <div className={css.paymentMethods} aria-label="طريقة الدفع"><button disabled={frozen||!may("إدخال الشبكات")} title={may("إدخال الشبكات")?undefined:"الدفع بالشبكة غير مسموح لك في تعريف البائع"} type="button" aria-pressed={method==="card"} onClick={()=>setMethod("card")}><CreditCard size={20}/>شبكة{method==="card"&&<Check size={16}/>}</button><button disabled={frozen||!may("مبيعات نقدية")} title={may("مبيعات نقدية")?undefined:"البيع النقدي غير مسموح لك في تعريف البائع"} type="button" aria-pressed={method==="cash"} onClick={()=>setMethod("cash")}><Banknote size={20}/>نقدي{method==="cash"&&<Check size={16}/>}</button>{may("مبيعات آجلة")&&<button disabled={frozen||!customer} title={customer?"يُسجل كامل المبلغ على حساب العميل حسب حده الائتماني":"اختر العميل أولًا للبيع الآجل"} type="button" aria-pressed={method==="credit"} onClick={()=>setMethod("credit")}><Wallet size={20}/>آجل{method==="credit"&&<Check size={16}/>}</button>}</div><div className={css.actionsRow}><button type="button" disabled={frozen||!lines.length} onClick={holdBill}>تعليق الفاتورة</button>{may("مرتجعات استبدال")&&<CashierExchange pointId={context.point.id} disabled={frozen||searching||!available} replacementTotal={totals.total} issue={exchangeIssue} buildPayload={exchangePayload}
       rights={{other:may("استبدال من كاونتر آخر"),payout:may("سند صرف لاستبدال"),showInvoice:may("عرض فاتورة البيع في المرتجع"),loadLines:may("إنزال الأصناف في المرتجع"),whole:may("إرجاع الفاتورة بكاملها"),cash:may("مبيعات نقدية"),card:may("إدخال الشبكات"),counterPayout:ops?.counter?.exchangeVoucher!==false,counterCashReturn:ops?.counter?.cashReturns!==false}}
       onDone={(message,sale)=>{const remaining=catalog.map(product=>({...product,quantity:Number((product.quantity-productQuantity(product.id)).toFixed(6))}));setCatalog(remaining);setContext(current=>({...current,products:remaining}));clearFields();setNotice(message);setCompleted({id:sale.id,number:sale.number,total:sale.total,customerId:null});onSaved();}}/>}<button type="button" className={css.print} disabled={frozen||searching||!available||!lines.length||blocked||invalidCash} onClick={()=>void checkout(autoPrint)}>{autoPrint?"حفظ وطباعة":"حفظ الفاتورة"} <bdi>F10</bdi></button></div>{sellerIssue&&lines.length>0&&<p className={css.error} role="status">{sellerIssue}</p>}{customerMode==="تنبيه"&&!customer&&lines.length>0&&<p className={css.hint} role="status">أدخل بيانات العميل لهذه الفاتورة إن أمكن</p>}{barcodeOnly&&<p className={css.hint}>تعريفك يسمح بإضافة الأصناف بمسح الباركود فقط</p>}{taxMissing&&<p className={css.error} role="status">البيع متوقف حتى يكمل مالك الحساب نسبة الضريبة والرقم الضريبي من إعدادات الحساب</p>}{error&&<p className={css.error} role="alert">{error}</p>}<button type="button" className={css.pay} disabled={pending||searching||!available||!lines.length||(!uncertain&&(blocked||invalidCash))} onClick={()=>void checkout(autoPrint)}><span>{pending?"جار حفظ الفاتورة":uncertain?"التحقق وإتمام البيع":"إتمام البيع"}</span><strong>{posMoney(totals.total)} ر س</strong></button>
    </div>
   </aside>
  </div>}
 </div></Modal>;
}
