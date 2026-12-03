"use client";

import { useCallback, useRef, useState } from "react";
import { Banknote, Check, CircleCheck, CreditCard, Gift, Minus, Package, Plus, Search, ShoppingBag, Trash2, UserRound, Wallet } from "lucide-react";
import { findAldeemPosCustomers, openAldeemPos, readAldeemCustomerAccount, writeAldeemPos } from "@/app/actions/aldeem-pos";
import { labelQuantity, readScaleLabel, soldByWeight } from "@/lib/aldeem/scale-barcode";
import { localCustomerPhone, posMoney, type AldeemCustomerAccount, type AldeemPosContext, type AldeemPosCustomer } from "@/lib/aldeem/pos";
import { pointsDiscount, pointsIssue } from "@/lib/erp/points";
import { previewFinanceTotals } from "@/lib/finance/brand-finance";
import { AldeemCustomerAccountView } from "./aldeem-customer-account";
import { usePosDirectories } from "@/components/aldeem/use-pos-directories";
import { usePosPromotionQuote } from "@/components/aldeem/use-pos-promotion-quote";
import { useAldeemDiscountQuote } from "@/components/aldeem/discounts/use-discount-quote";
import {TaxInvoiceAction} from "@/components/aldeem/tax-counter-workspace";
import { CashierTools } from "@/components/aldeem/cashier-tools";
import { useAldeemConfirm } from "@/components/aldeem/use-confirm";
import { WorkshopRequestButton } from "@/components/aldeem/transfers/transfers-workspace";
import { FamilyReceivingButton } from "@/components/aldeem/families/family-receiving";
import { printCashierPdf } from "@/components/aldeem/cashier-print";
import { SettingHelp } from "@/components/aldeem/counter-help";
import { Modal } from "@/components/aldeem/aldeem-modal";
import css from "./aldeem-demo-cashier.module.css";

type HeldSale = { id:string; items:{id:string;sku:string;quantity:number}[]; partyId:string|null; seller:string; network:string; delivery:string; voucher:string; redeem:number; method:"card"|"cash"; cash:string; note:string; authorization:string };

/** Kept under its old import name so the dashboard retains the mounted cashier during navigation. */
export function AldeemDemoCashier({ initial, onClose, onSaved, canManage }: { canManage:boolean; initial: AldeemPosContext; onClose: () => void; onSaved: () => void }) {
 const [context,setContext]=useState(initial),[catalog,setCatalog]=useState(initial.products),[query,setQuery]=useState(""),[category,setCategory]=useState("الكل");
 const [cart,setCart]=useState<Record<string,number>>({}),[method,setMethod]=useState<"cash"|"card">("card"),[customer,setCustomer]=useState<AldeemPosCustomer|null>(null);
 const [customerQuery,setCustomerQuery]=useState(""),[customers,setCustomers]=useState<AldeemPosCustomer[]>([]),[redeem,setRedeem]=useState(0);
 const [pending,setPending]=useState(false),[searching,setSearching]=useState(false),[error,setError]=useState(""),[uncertain,setUncertain]=useState(false);
 const [completed,setCompleted]=useState<{id:string;number:string;total:number;customerId:string|null}|null>(null),[confirmClose,setConfirmClose]=useState(false),[account,setAccount]=useState<AldeemCustomerAccount|null>(null);
 const request=useRef<{body:string;id:string}|null>(null),lock=useRef(false),customerLookup=useRef(0);
 const lines=catalog.filter(p=>(cart[p.id]??0)>0).map(p=>({...p,quantity:cart[p.id]}));
 const subtotal=lines.reduce((n,p)=>n+Math.round(p.price*p.quantity*100)/100,0);
 const pointInfo=customer?.points??{enabled:false,balance:0};
 const searchBox=useRef<HTMLInputElement>(null);
 const [selectedItem,setSelectedItem]=useState(""),[cash,setCash]=useState(""),[note,setNote]=useState(""),[authorization,setAuthorization]=useState("");
 const lastItem=lines.find(p=>p.id===selectedItem)??lines.at(-1);
 const holdKey="aldeem.cashier.held."+initial.userId+"."+initial.point.id;
 const [held,setHeld]=useState<HeldSale[]>(()=>{try{const data=JSON.parse(sessionStorage.getItem(holdKey)??"[]");return Array.isArray(data)?data:[];}catch{return [];}});
 const labelLookup=useCallback(async (term:string)=>{
   const result=await openAldeemPos(initial.point.id,term);
   if(!result.ok)throw new Error(result.message);
   return result.data.products.map(p=>({id:p.id,sku:p.sku,barcode:p.barcode,name:p.name,unit:p.unitName,price:p.price}));
 },[initial.point.id]);
 const ops=context.operations;
 const [sellerId,setSeller]=useState(initial.operations?.sellers.find(s=>s.userId===initial.userId)?.id ?? (initial.operations?.sellers.length===1?initial.operations.sellers[0].id:""));
 const [networkId,setNetwork]=useState(initial.operations?.networks.length===1?initial.operations.networks[0].id:"");
 const [voucher,setVoucher]=useState("");
 const [deliveryCompanyId,setDeliveryCompany]=useState("");
 const directory=usePosDirectories(context.point.id,customer?.id??null,!!ops);
 const buyer=directory.data?.customer;
 const deliveryIssue=deliveryCompanyId&&directory.data&&!directory.data.companies.some(c=>c.id===deliveryCompanyId)?"شركة التوصيل المحددة لم تعد متاحة اختر شركة أخرى أو الاستلام من الكاونتر":"";
 const items=lines.map(p=>({productId:p.id,quantity:p.quantity,expectedUnitPrice:p.price}));
 const quote=usePosPromotionQuote(context.point.id,{lines:items,sellerId:sellerId||null,partyId:customer?.id??null,voucherCode:voucher.trim()},!!ops);
 // Branch and branch-staff discounts come from «الخصومات»; the sale recomputes them on the server
 // Branch discounts apply after promotions: the quote carries the same seller and voucher the sale sends
 const pricing=useAldeemDiscountQuote(context.point.id,items,customer?.id??null,ops?{sellerId:sellerId||null,voucherCode:voucher.trim()}:null);
 const promoDiscount=quote.data?.discount??0,pricingDiscount=pricing.data?.discount??0;
 const offerDiscount=promoDiscount+pricingDiscount;
 const afterOffers=Math.max(0,subtotal-offerDiscount);
 const discount=pointsDiscount(redeem,pointInfo),redemptionIssue=pointsIssue(redeem,pointInfo,afterOffers);
 const selectionIssue=ops?.sellerRequired&&!ops.sellers.some(s=>s.id===sellerId)?"اختر البائع لهذا الكاونتر":method==="card"&&ops?.networkRequired&&!ops.networks.some(t=>t.id===networkId)?"اختر الشبكة البنكية للدفع":"";
 // Every Aldeem sale is a tax invoice: no VAT rate in the account settings means no sale (the database refuses it too)
 const taxMissing=!(Number(context.settings.vat_rate)>0);
 const blocked=!!(taxMissing||redemptionIssue||selectionIssue||directory.loading||directory.error||deliveryIssue||quote.pending||quote.error||quote.data?.voucherError||pricing.pending||pricing.error);
 const totals=previewFinanceTotals(lines.map(p=>({quantity:p.quantity,price:p.price})),discount+offerDiscount,context.settings.vat_rate,context.settings.tax_inclusive);
 const maxPoints=pointInfo.enabled?Math.max(0,Math.min(pointInfo.balance,Math.floor(afterOffers*(pointInfo.maxRedeemPercent??0)/100/(pointInfo.pointValue||1)))):0;
 const received=cash.trim()===""?totals.total:Number(cash);
 const invalidCash=method==="cash"&&(!Number.isFinite(received)||received<totals.total);
 const available=context.point.enabled&&!!context.shift&&!context.shift.supervisor_paused;
 const frozen=pending||uncertain;
 const products=context.products.filter(p=>category==="الكل"||p.category===category);
 const earned=customer&&pointInfo.enabled&&context.pointsSettings.enabled&&totals.total>=context.pointsSettings.minInvoice?Math.floor(totals.total*context.pointsSettings.earnPerRiyal):0;
 function quantity(id:string,next:number){if(frozen)return;setSelectedItem(id);setCart(v=>({...v,[id]:Math.round(Math.max(0,Math.min(999,next))*1000)/1000}));setError("");setCompleted(null);}
 function choose(row:AldeemPosCustomer|null){customerLookup.current++;setSearching(false);setCustomer(row);setCustomers([]);setCustomerQuery("");setRedeem(0);setError("");}
 async function lookup(text:string){const token=++customerLookup.current;if(text.trim().length<2){setCustomers([]);return;}setSearching(true);try{const r=await findAldeemPosCustomers(context.point.id,text);if(token!==customerLookup.current)return;if(r.ok){setCustomers(r.data);if(!r.data.length)setError("لا يوجد عميل مطابق أضفه من صفحة العملاء");const phone=localCustomerPhone(text);const exact=phone.length===10?r.data.filter(p=>localCustomerPhone(p.phone)===phone):[];if(exact.length===1)choose(exact[0]);}else setError(r.message);}catch{if(token===customerLookup.current)setError("تعذر البحث عن العميل أعد المحاولة");}finally{if(token===customerLookup.current)setSearching(false);}}
 async function searchProducts(){if(searching||frozen)return;setSearching(true);setError("");
 // A scale label carries the item code and its weight or price: the cart takes the weighed quantity at once
 const label=readScaleLabel(query);
 try{const r=await openAldeemPos(context.point.id,label?label.code:query);if(!r.ok){setError(r.message);return;}setContext(r.data);setCategory("الكل");
 const match=label?r.data.products.filter(p=>p.available&&[p.barcode,p.sku].some(v=>v&&(v===label.prefixCode||v===label.code))):r.data.products.filter(p=>p.available&&[p.barcode,p.sku].some(v=>v&&v.toLowerCase()===query.trim().toLowerCase()));
 if(match.length===1){const add=label?labelQuantity(label,match[0].price):1;if(add>0){quantity(match[0].id,(cart[match[0].id]??0)+add);setQuery("");searchBox.current?.focus();}else setError("تعذر قراءة وزن الملصق أعد المسح");}
 else if(label)setError("لم يُعرف صنف ملصق الميزان، اجعل كود الصنف في الميزان مطابقًا لكود المنتج");
 setCatalog(old=>[...old.filter(p=>!r.data.products.some(n=>n.id===p.id)),...r.data.products]);}catch{setError("تعذر تحميل الأصناف أعد البحث");}finally{setSearching(false);}}
 async function viewAccount(id:string){if(searching||frozen)return;setSearching(true);setError("");try{const r=await readAldeemCustomerAccount(id,context.point.id);if(r.ok)setAccount(r.data);else setError(r.message);}catch{setError("تعذر قراءة حساب العميل أعد المحاولة");}finally{setSearching(false);}}
 async function checkout(andPrint=false){
  if(lock.current||!available||!lines.length||(!uncertain&&(blocked||invalidCash)))return;
  lock.current=true;setPending(true);setError("");
  const payload={pointId:context.point.id,revision:context.point.revision,partyId:customer?.id??null,method,lines:items,redeemPoints:redeem,expectedTotal:totals.total,discountSignature:pricing.data?.signature??"",...(ops?{note,cardAuthorization:method==="card"?authorization:"",directoryRevision:directory.data?.revision,deliveryCompanyId:deliveryCompanyId||null,sellerId:sellerId||null,networkId:method==="card"?(networkId||null):null,voucherCode:voucher.trim(),promotionSignature:quote.data?.signature??""}:{})};
  const command={action:"sale",payload},body=JSON.stringify(command);if(!request.current||(!uncertain&&request.current.body!==body))request.current={body,id:crypto.randomUUID()};
  const submitted=JSON.parse(request.current.body) as typeof command;
  try{
   const r=await writeAldeemPos(submitted,request.current.id);
   if(!r.ok){setError(r.message);setUncertain(r.uncertain);if(!r.uncertain){request.current=null;quote.refresh();pricing.refresh();directory.refresh();}return;}
   setCompleted({id:r.data.id,number:String(r.data.number??r.data.id),total:submitted.payload.expectedTotal,customerId:submitted.payload.partyId});
   const remaining=catalog.map(product=>({...product,quantity:Number((product.quantity-(cart[product.id]??0)).toFixed(6))}));setCatalog(remaining);
   request.current=null;setUncertain(false);setVoucher("");setDeliveryCompany("");setCash("");setNote("");setAuthorization("");setCart({});setCustomer(null);setCustomers([]);setCustomerQuery("");setRedeem(0);setQuery("");setContext(current=>({...current,products:remaining}));setCategory("الكل");setMethod("card");setAccount(null);setError("");customerLookup.current++;onSaved();
   if(andPrint)try{await printCashierPdf(context.point.id,r.data.id);}catch{setError("حُفظت الفاتورة وتعذرت الطباعة استخدم طباعة آخر فاتورة");}
  }catch{setUncertain(true);setError("تعذر تأكيد نتيجة الحفظ أعد المحاولة بنفس الطلب للتحقق دون إصدار فاتورة مكررة");}
  finally{lock.current=false;setPending(false);}
 }
 function storeHeld(next:HeldSale[]){try{sessionStorage.setItem(holdKey,JSON.stringify(next));setHeld(next);return true;}catch{setError("تعذر حفظ الفاتورة المعلقة على الجهاز");return false;}}
 function holdBill(){
   if(frozen||!lines.length)return;
   const bill:HeldSale={id:crypto.randomUUID(),items:lines.map(p=>({id:p.id,sku:p.sku,quantity:p.quantity})),partyId:customer?.id??null,seller:sellerId,network:networkId,delivery:deliveryCompanyId,voucher,redeem,method,cash,note,authorization};
   if(storeHeld([...held,bill]))clearFields();
 }
 async function resumeBill(bill:HeldSale){
   if(frozen||lock.current)return;
   if(lines.length){setError("علّق الفاتورة الحالية أو أفرغها قبل الاسترجاع");return;}
   lock.current=true;setPending(true);setError("");
   try{
     const products=[...catalog];
     for(const item of bill.items){
       if(products.some(p=>p.id===item.id))continue;
       const result=await openAldeemPos(context.point.id,item.sku);
       if(!result.ok)throw new Error(result.message);
       const p=result.data.products.find(p=>p.id===item.id);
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
     choose(buyer);setCatalog(products);setCart(Object.fromEntries(bill.items.map(p=>[p.id,p.quantity])));setSeller(bill.seller);setNetwork(bill.network);setDeliveryCompany(bill.delivery);setVoucher(bill.voucher);setRedeem(bill.redeem);setMethod(bill.method);setCash(bill.cash);setNote(bill.note);setAuthorization(bill.authorization);setCompleted(null);
   }catch(err){setError(err instanceof Error?err.message:"تعذر استرجاع الفاتورة");}
   finally{lock.current=false;setPending(false);}
 }
 const [ask,confirmWindow]=useAldeemConfirm();
 async function newBill(){if(frozen||(lines.length&&!await ask("إلغاء الفاتورة الحالية وبدء فاتورة جديدة؟","فاتورة جديدة")))return;clearFields();}
 function clearFields(){setCart({});choose(null);setCash("");setAuthorization("");setNote("");setVoucher("");setDeliveryCompany("");setMethod("card");setCompleted(null);searchBox.current?.focus();}
 function close(){if(pending||uncertain)return;if(lines.length)setConfirmClose(true);else onClose();}
 return <Modal open title={`نقطة بيع الديم — ${context.point.name}`} onClose={close} panelClassName={css.panel} size="full" bare><div className={css.cashier}>
  {confirmWindow}<header className={css.context}><div className={css.identity}><span className={css.brandMark}><ShoppingBag size={24}/></span><div><strong>{context.point.branch}</strong><span>الموظف المسؤول: {context.point.employee}</span></div></div><WorkshopRequestButton className={css.workshopButton} /><FamilyReceivingButton className={css.workshopButton} /><span className={available?css.open:css.closed}>{available?"الوردية مفتوحة":"افتح وردية باسمك من إدارة نقاط البيع"}</span></header>
  {!account&&<CashierTools lookup={labelLookup} products={catalog.map(p=>({id:p.id,sku:p.sku,barcode:p.barcode,name:p.name,price:p.price,unit:p.unitName}))} vat={context.settings.vat_rate} inclusive={context.settings.tax_inclusive}
    drawerAllowed={canManage&&available} counter={context.point.name} count={lines.reduce((s,l)=>s+l.quantity,0)} busy={frozen||searching||confirmClose} canRepeat={!!lastItem&&available}
    search={()=>{searchBox.current?.focus();searchBox.current?.select();}} repeat={()=>{if(lastItem&&lastItem.available)quantity(lastItem.id,lastItem.quantity+1);}} remove={()=>{if(lastItem)quantity(lastItem.id,0);}} clear={newBill} submit={()=>void checkout(true)} last={()=>printCashierPdf(context.point.id)}/>}
  {confirmClose&&<div className={css.notice} role="alert"><span>توجد أصناف في السلة هل تريد مغادرة الكاشير؟</span><div className={css.inline}><button onClick={()=>setConfirmClose(false)}>متابعة البيع</button><button onClick={onClose}>مغادرة دون إكمال</button></div></div>}
  {completed&&<div className={css.success} role="status"><CircleCheck size={22}/><div><strong>تم حفظ الفاتورة #{completed.number} بقيمة {posMoney(completed.total)} ر س</strong><span>الفاتورة الجديدة جاهزة</span></div>{completed.customerId&&<button disabled={searching} onClick={()=>viewAccount(completed.customerId!)}>حساب العميل</button>}</div>}
  {completed&&<TaxInvoiceAction key={completed.id} doc={completed.id}/>}
  {account?<><button type="button" onClick={()=>setAccount(null)}>العودة للكاشير</button><AldeemCustomerAccountView account={account}/></>:<div className={css.layout}>
   <section className={css.catalog} aria-label="أصناف نقطة البيع"><div className={css.catalogHeading}><div><h3>أصناف الديم</h3><p>منتجات المستودع وأسعار البيع والوحدات المسجلة</p></div><span>{context.products.length} صنف</span></div><form className={css.search} onSubmit={e=>{e.preventDefault();void searchProducts();}}><Search size={19}/><input ref={searchBox} disabled={frozen} value={query} onChange={e=>setQuery(e.target.value)} placeholder="امسح الباركود أو ملصق الميزان أو اكتب اسم الصنف" aria-label="البحث بالاسم أو الباركود أو رقم الصنف"/><button disabled={frozen||searching} type="submit">بحث</button></form><div className={css.categories}>{["الكل",...new Set(context.products.map(p=>p.category).filter(Boolean))].map(value=><button disabled={frozen} type="button" key={value} aria-pressed={category===value} onClick={()=>setCategory(value)}>{value}</button>)}</div>
    <div className={css.products}>{products.map(product=><button type="button" key={product.id} className={css.product} disabled={!available||!product.available||frozen||(cart[product.id]??0)>=999} onClick={()=>quantity(product.id,(cart[product.id]??0)+1)} aria-label={`إضافة ${product.name}`}><span className={`${css.productArt} ${css.box}`} aria-hidden="true"><Package size={47} strokeWidth={1.3}/>{(cart[product.id]??0)>0&&<b>{cart[product.id]}</b>}</span><span className={css.productName}>{product.name}</span><span className={css.productUnit}>{product.unitName}{product.sku ? ` / ${product.sku}` : ""}</span><span className={css.productUnit}>رصيد آخر تحديث: {product.quantity.toLocaleString("ar-SA", {maximumFractionDigits: 3})} {product.unitName}</span>{product.pricingError&&<span className={css.productUnit}>{product.pricingError}</span>}<span className={css.productPrice}><strong>{posMoney(product.price)} <small>ر س</small></strong><Plus size={18}/></span></button>)}</div>{!products.length&&<div className={css.empty}><Package size={30}/><strong>لا توجد أصناف متاحة</strong><p>أضف منتجات الحلويات من صفحة المنتجات وحدد سعر البيع والوحدة والمستودع</p></div>}
    <div className={css.ruleNote}><Gift size={18}/><p>{context.pointsSettings.enabled?`كل ريال يكسب ${context.pointsSettings.earnPerRiyal} نقطة وقيمة النقطة ${posMoney(context.pointsSettings.pointValue)} ر س عند الاستبدال`:"النقاط متوقفة في إعدادات الحساب"}</p></div>
   </section>
   <aside className={css.order} aria-label="الطلب والدفع">
     {held.length>0&&<div className={css.categories} aria-label="الفواتير المعلقة">{held.map((b,i)=><button key={b.id} disabled={frozen} onClick={()=>void resumeBill(b)}>استرجاع معلقة {i+1} · {b.items.length} صنف</button>)}</div>}
     <div className={css.orderHeading}><div><ShoppingBag size={21}/><h3>الطلب الحالي</h3><span>{lines.reduce((n,p)=>n+p.quantity,0)}</span></div><button type="button" disabled={frozen||!lines.length} className={css.clear} onClick={newBill} aria-label="إفراغ السلة"><Trash2 size={20}/></button></div>
    <section className={css.loyalty} aria-label="العميل والنقاط"><div className={css.loyaltyHeading}><UserRound size={18}/><strong>العميل ونقاط الديم</strong>{customer&&<button disabled={frozen} type="button" onClick={()=>choose(null)}>تغيير</button>}</div>
     {customer?<><div className={css.customer}><div><strong>{customer.name}</strong><span dir="ltr">{customer.phone}</span></div><div className={css.balance}><Wallet size={17}/><strong>{pointInfo.balance}</strong><span>نقطة</span></div></div><p className={css.hint}>قيمة الرصيد {posMoney(pointInfo.balance*(pointInfo.pointValue??0))} ر س</p><button disabled={frozen||searching} type="button" onClick={()=>viewAccount(customer.id)}>استعراض حساب العميل</button>{pointInfo.enabled&&<><label className={css.redeem}>نقاط للاستبدال<div><input disabled={frozen} type="number" min={0} max={maxPoints} step={1} value={redeem} onChange={e=>setRedeem(Number(e.target.value))} aria-invalid={!!redemptionIssue}/><button type="button" disabled={frozen||maxPoints<(pointInfo.minRedeemPoints??1)} onClick={()=>setRedeem(maxPoints)}>استخدام المتاح</button></div></label><p className={redemptionIssue?css.error:css.hint}>{redemptionIssue||`خصم النقاط ${posMoney(discount)} ر س`}</p></>}</>:<><form className={css.customerSearch} onSubmit={e=>{e.preventDefault();void lookup(customerQuery);}}><Search size={16}/><input disabled={frozen} type="search" value={customerQuery} onChange={e=>{const value=e.target.value;setCustomerQuery(value);customerLookup.current++;setSearching(false);setCustomers([]);if(localCustomerPhone(value).length===10)void lookup(value);}} placeholder="اسم العميل أو رقم الجوال" aria-label="البحث عن العميل"/><button disabled={frozen||searching||customerQuery.trim().length<2} type="submit">بحث</button></form><div className={css.customerChoices}>{customers.map(row=><button disabled={frozen} type="button" key={row.id} onClick={()=>choose(row)}><span>{row.name}</span><span>{row.points.balance} نقطة</span></button>)}</div><p className={css.hint}>{searching?"":"اختر العميل لحفظ الفاتورة في حسابه وكسب النقاط"}</p></>}
    </section>
    <div className={css.cartLines}>{lines.length?lines.map(line=><div className={css.line} key={line.id}><div className={css.lineTitle}><strong>{line.name}</strong><span>{posMoney(line.price*line.quantity)} ر س</span></div><div className={css.lineBottom}><span>{posMoney(line.price)} ر س</span><div className={css.quantity}><button disabled={frozen} type="button" onClick={()=>quantity(line.id,line.quantity-1)} aria-label={`تقليل كمية ${line.name}`}><Minus size={15}/></button>{soldByWeight(line.unitName)?<input className={css.weight} inputMode="decimal" disabled={frozen} aria-label={`وزن ${line.name} بال${line.unitName}`} defaultValue={line.quantity} key={line.quantity} onBlur={e=>{const v=Number(e.target.value.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(",","."));if(Number.isFinite(v)&&v>=0)quantity(line.id,v);else e.target.value=String(line.quantity);}} onKeyDown={e=>{if(e.key==="Enter")(e.target as HTMLInputElement).blur();}}/>:<output>{line.quantity}</output>}<button disabled={frozen||line.quantity>=999} type="button" onClick={()=>quantity(line.id,line.quantity+1)} aria-label={`زيادة كمية ${line.name}`}><Plus size={15}/></button></div></div></div>):<div className={css.emptyCart}><Package size={32}/><strong>ابدأ بإضافة الأصناف</strong><span>فاتورة جديدة</span></div>}</div>
    <div className={css.checkout}><dl className={css.summary}><div><dt>قيمة الأصناف</dt><dd>{posMoney(subtotal)} ر س</dd></div>{promoDiscount>0&&<div><dt>خصم العروض والقسيمة</dt><dd>{posMoney(promoDiscount)} ر س</dd></div>}{pricingDiscount>0&&<div><dt>{pricing.data?.label??"خصم الفرع"}</dt><dd>{posMoney(pricingDiscount)} ر س</dd></div>}{discount>0&&<div><dt>خصم النقاط</dt><dd>{posMoney(discount)} ر س</dd></div>}{context.settings.vat_rate>0&&<div><dt>ضريبة القيمة المضافة</dt><dd>{posMoney(totals.tax)} ر س</dd></div>}<div className={css.total}><dt>الإجمالي</dt><dd>{posMoney(totals.total)} <small>ر س</small></dd></div></dl>{customer&&context.pointsSettings.enabled&&<div className={css.earn}><Gift size={17}/><span>سيكسب العميل {earned} نقطة من هذه الفاتورة</span></div>}
     {ops&&<section className={css.loyalty} aria-label="تفاصيل البيع">
       {buyer?.groupName&&<small>مجموعة العميل · {buyer.groupName}</small>}
       {buyer?.taxNumber&&<div><strong>{buyer.legalName||buyer.name}</strong><div>الرقم الضريبي <bdi>{buyer.taxNumber}</bdi></div>{buyer.address || [buyer.street,buyer.city].filter(Boolean).join("، ")}</div>}
       {(!!directory.data?.companies.length||!!deliveryCompanyId)&&<><SettingHelp label="شركة التوصيل" explanation="اختر الشركة التي ستتولى توصيل الطلب ليُحفظ اسمها في تفاصيل الفاتورة"><label htmlFor="aldeem-delivery-company">شركة التوصيل</label></SettingHelp><select id="aldeem-delivery-company" disabled={frozen||directory.loading} value={deliveryCompanyId} onChange={e=>setDeliveryCompany(e.target.value)}><option value="">استلام من الكاونتر</option>{directory.data?.companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></>}
       
       {(directory.error||deliveryIssue)&&<small role="alert">{directory.error||deliveryIssue} {directory.error&&<button disabled={frozen} onClick={directory.refresh}>إعادة المحاولة</button>}</small>}
       {ops.sellerRequired&&<><SettingHelp label="البائع" explanation="يسجل البيع والحافز باسم الموظف الذي تختاره من بائعي هذا الكاونتر"><label htmlFor="aldeem-order-seller">البائع</label></SettingHelp><select id="aldeem-order-seller" disabled={frozen} value={sellerId} onChange={e=>setSeller(e.target.value)}><option value="">اختر البائع</option>{ops.sellers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></>}
       <SettingHelp label="رمز القسيمة" explanation="أدخل رمز القسيمة ليظهر المبلغ المتاح للاستخدام على هذه الفاتورة"><label htmlFor="aldeem-order-voucher">رمز القسيمة</label></SettingHelp><input id="aldeem-order-voucher" disabled={frozen} maxLength={80} value={voucher} onChange={e=>setVoucher(e.target.value)}/>
       {method==="card"&&ops.networkRequired&&<><SettingHelp label="شبكة البنك" explanation="اختر الجهاز الذي استلم مبلغ البطاقة ليتسجل التحصيل في حسابه البنكي"><label htmlFor="aldeem-order-network">شبكة البنك</label></SettingHelp><select id="aldeem-order-network" disabled={frozen} value={networkId} onChange={e=>setNetwork(e.target.value)}><option value="">اختر الشبكة</option>{ops.networks.map(t=><option key={t.id} value={t.id}>{t.name} — {t.bank}</option>)}</select></>}
       {quote.pending&&<small role="status">جار احتساب العروض</small>}
       {pricing.error&&<small role="status">{pricing.error} <button disabled={frozen} onClick={pricing.refresh}>إعادة المحاولة</button></small>}
       {quote.data?.labels.length? <small>{quote.data.labels.join("، ")}</small>:null}
       {!!quote.data?.bonus&&<small>حافز البائع {posMoney(quote.data.bonus)} ر س</small>}
       {(quote.error||quote.data?.voucherError||selectionIssue)&&<small role="status">{quote.error||quote.data?.voucherError||selectionIssue} {quote.error&&<button disabled={frozen} onClick={quote.refresh}>إعادة المحاولة</button>}</small>}
     </section>}
     <div className={css.loyalty}><label>ملاحظة الفاتورة<input disabled={frozen} value={note} maxLength={240} onChange={e=>setNote(e.target.value)}/></label>
       {method==="cash"?<><label>المبلغ المستلم<input disabled={frozen} type="number" min="0" step="0.01" dir="ltr" value={cash} placeholder={String(totals.total)} onChange={e=>setCash(e.target.value)}/></label><small>{invalidCash?"المبلغ المستلم أقل من الإجمالي":"الباقي للعميل "+posMoney(received-totals.total)+" ر س"}</small></>:<label>رقم مصادقة الشبكة<input dir="ltr" disabled={frozen} maxLength={64} value={authorization} onChange={e=>setAuthorization(e.target.value)}/></label>}
     </div>
     <div className={css.paymentMethods} aria-label="طريقة الدفع"><button disabled={frozen} type="button" aria-pressed={method==="card"} onClick={()=>setMethod("card")}><CreditCard size={20}/>شبكة{method==="card"&&<Check size={16}/>}</button><button disabled={frozen} type="button" aria-pressed={method==="cash"} onClick={()=>setMethod("cash")}><Banknote size={20}/>نقدي{method==="cash"&&<Check size={16}/>}</button></div><div className={css.categories}><button disabled={frozen||!lines.length} onClick={holdBill}>تعليق الفاتورة</button><button disabled={frozen||searching||!available||!lines.length||blocked||invalidCash} onClick={()=>void checkout(true)}>حفظ وطباعة <bdi>F10</bdi></button></div>{taxMissing&&<p className={css.error} role="status">البيع متوقف حتى يكمل مالك الحساب نسبة الضريبة والرقم الضريبي من إعدادات الحساب</p>}{error&&<p className={css.error} role="alert">{error}</p>}<button type="button" className={css.pay} disabled={pending||searching||!available||!lines.length||(!uncertain&&(blocked||invalidCash))} onClick={()=>void checkout()}><span>{pending?"جار حفظ الفاتورة":uncertain?"التحقق وإتمام البيع":"إتمام البيع"}</span><strong>{posMoney(totals.total)} ر س</strong></button>
    </div>
   </aside>
  </div>}
 </div></Modal>;
}
