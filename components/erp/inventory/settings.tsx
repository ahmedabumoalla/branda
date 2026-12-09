'use client';
import {useState} from 'react';
import {ErpFieldBuilder} from '@/components/erp/fields/field-builder';
import type {ErpCustomField} from '@/lib/erp/custom-fields';
import type {InventorySnapshot} from '@/lib/erp/inventory';
import {isAldeemStockCatalog} from '@/lib/aldeem/catalog';
import {validScalePattern} from '@/lib/aldeem/scale-barcode';
import {Field,Panel,Select,type SaveInventory} from './ui';
import {UnitTemplateManager} from './unit-template-dialog';
import {useAldeemInventoryPreferences} from '@/components/aldeem/use-inventory-preferences';
import s from './inventory.module.css';

const productOptions:[string,string][]=[['advancedPricing','خيارات التسعير المتقدمة'],['multiUnits','استخدام وحدات متعددة لكل صنف'],['secondaryLanguage','اللغة الثانوية'],['stockRequests','الطلبات المخزنية'],['salesRequisitions','اعتماد إذن المبيعات الآجلة قبل صرف المخزون'],['bundlesEnabled','تجميع المنتجات وتفكيكها'],['showAvailableStock','إظهار الكمية المحجوزة والمتاحة'],['countByDate','حساب الجرد حتى تاريخ ورقة الجرد'],['trackingEnabled','تتبع المنتجات بالمسلسل والشحنة والانتهاء']];
const enabledByDefault=['advancedPricing','multiUnits','secondaryLanguage','stockRequests'];
/** Where each option acts in the Aldeem account */
const aldeemHints:Record<string,string>={
  advancedPricing:'هو نفسه خيار إظهار أقل سعر بيع للصنف في إعدادات المبيعات ويُظهر حقل أقل سعر بيع في محرر المنتج والحد تحت الصنف في الفاتورة والكاشير',
  stockRequests:'عند الإيقاف تُرفض طلبات التوريد بين المستودعات وطلبات المعمل الجديدة',
  salesRequisitions:'فاتورة المبيعات الآجلة تحجز الكمية ولا تُصرف حتى يعتمدها أمين المستودع من تبويب أذون صرف المبيعات',
  bundlesEnabled:'يظهر قسم مكونات المنتج المركب في محرر المنتج وتبويب التجميع والتفكيك في المستودع',
  showAvailableStock:'تظهر الكمية المحجوزة والمتاحة في رصيد المستودع وبطاقة الصنف وتحت الصنف في فاتورة المبيعات',
  countByDate:'يقبل الجرد في المستودع تاريخًا سابقًا ويقارن العد برصيد ذلك اليوم وعند الإيقاف يكون الجرد لرصيد اليوم',
  multiUnits:'عند الإيقاف لا يُربط قالب وحدات بمنتج جديد وتبقى المنتجات المرتبطة على وحداتها',
  secondaryLanguage:'يظهر حقل الاسم باللغة الثانوية في محرر المنتج ويُبحث به في الكاشير والفواتير',
  trackingEnabled:'يظهر اختيار طريقة التتبع في محرر المنتج ولا يُفعَّل تتبع منتج جديد عند الإيقاف',
};

export function InventorySettings({snapshot,barcode=false,save,busy}:{snapshot:InventorySnapshot;barcode?:boolean;save:SaveInventory;busy:boolean}){
  const aldeem=isAldeemStockCatalog(snapshot.slug);
  // Aldeem's scale labels follow the default scale layout until a layout is written, so no generic layout is saved on its behalf
  const [d,setD]=useState<Record<string,unknown>>({...barcode&&!aldeem?{barcodePattern:'XXXXXXXXWWWWWPPPPN',barcodeFormat:'CODE128',barcodeWeightDivisor:1000,barcodePriceDivisor:100,barcodeMerge:true}:{},...snapshot.settings.payload});
  const [error,setError]=useState('');
  // Aldeem's advanced pricing is the minimum price switch of its sales settings: it is read from there and sent only when changed
  const preferences=useAldeemInventoryPreferences(aldeem&&!barcode);
  const [pricingTouched,setPricingTouched]=useState(false);
  const set=(k:string,v:unknown)=>{setError('');if(k==='advancedPricing')setPricingTouched(true);setD(o=>({...o,[k]:v}));};
  const checked=(key:string)=>aldeem&&key==='advancedPricing'&&!pricingTouched?preferences?.advancedPricing===true:Boolean(d[key]??enabledByDefault.includes(key));
  const pattern=String(d.barcodePattern??'');
  return <>
    {!barcode&&<UnitTemplateManager snapshot={snapshot} disabled={busy}/>}
    <form onSubmit={async e=>{
      e.preventDefault();
      if(barcode&&aldeem){
        if(pattern&&!validScalePattern(pattern)){setError('صيغة الباركود تحتاج رمز منتج X ووزنًا W أو سعرًا P');return;}
        if(!(Number(d.barcodeWeightDivisor??1000)>0)||!(Number(d.barcodePriceDivisor??100)>0)){setError('قيمة تقسيم الوزن والعملة يجب أن تكون أكبر من صفر');return;}
      }
      if(!barcode&&(!Number.isInteger(Number(d.nextItemNumber??1))||Number(d.nextItemNumber??1)<1||!Number.isInteger(Number(d.nextDocumentNumber??1))||Number(d.nextDocumentNumber??1)<1)){setError('الأرقام التالية أعداد صحيحة تبدأ من ١');return;}
      const payload={...d};
      if(aldeem&&!pricingTouched)delete payload.advancedPricing;
      // Aldeem's next numbers are counters that products and movements advance while the page is open: the numbers the page opened
      // with tell the server which ones were changed here, the others keep their current value
      if(aldeem)payload.counterBase={nextItemNumber:snapshot.settings.payload.nextItemNumber??null,nextDocumentNumber:snapshot.settings.payload.nextDocumentNumber??null};
      await save('settings',payload,undefined,snapshot.settings.revision);
    }}>
      {error&&<p className={s.error} role="alert">{error}</p>}
      {barcode?<Panel title={aldeem?'إعدادات الباركود وملصقات الميزان':'إعدادات الباركود المضمن'}><div className={s.grid}>
        <label className={s.check}><input type="checkbox" checked={aldeem?d.embeddedBarcode!==false:Boolean(d.embeddedBarcode)} onChange={e=>set('embeddedBarcode',e.target.checked)}/>{aldeem?'قراءة ملصقات الميزان في الكاشير وفاتورة المبيعات':'تفعيل الباركود المضمن في بحث المخزون'}</label>
        <Field label="نوع الباركود"><select value={String(d.barcodeFormat??'CODE128')} onChange={e=>set('barcodeFormat',e.target.value)}><option value="CODE128">Code 128</option><option value="EAN13">EAN 13</option></select></Field>
        <Field label="صيغة الباركود المتضمن"><input dir="ltr" pattern="[XWPN]{2,64}" maxLength={64} placeholder={aldeem?'الصيغة الافتراضية لملصقات الميزان':undefined} value={aldeem?pattern:String(d.barcodePattern??'XXXXXXXXWWWWWPPPPN')} onChange={e=>set('barcodePattern',e.target.value.toUpperCase())}/></Field>
        <Field label="تقسيم وحدة الوزن"><input type="number" min="0.000001" step="any" value={Number(d.barcodeWeightDivisor??1000)} onChange={e=>set('barcodeWeightDivisor',Number(e.target.value))}/></Field>
        <Field label="قسمة العملة"><input type="number" min="0.000001" step="any" value={Number(d.barcodePriceDivisor??100)} onChange={e=>set('barcodePriceDivisor',Number(e.target.value))}/></Field>
        <Field label={aldeem?'تكرار مسح الصنف في فاتورة المبيعات':'سلوك قراءة باركود الميزان'}><select value={String(d.barcodeMerge??true)} onChange={e=>set('barcodeMerge',e.target.value==='true')}><option value="true">دمج في السطر الموجود</option><option value="false">{aldeem?'سطر مستقل لكل مسحة':'حفظ قراءة منفصلة'}</option></select></Field>
        <p className={s.muted}>X لرمز المنتج W للوزن P للسعر N للخانات الإضافية</p>
        {aldeem&&<p className={s.muted}>الصيغة الافتراضية لملصق EAN 13 يبدأ من 20 إلى 29 فيه كود الصنف من خمس خانات ثم الوزن بالجرام أو السعر بالهللة للبادئات 22 و26 و29 ويطابق الكود باركود المنتج أو رمزه SKU</p>}
        {aldeem&&<p className={s.muted}>نوع EAN 13 يولّد باركودًا صالحًا للمنتج الجديد بلا باركود ويرفض الرقم غير الصالح ويطبع ملصقات الكاشير بهذا النوع</p>}
      </div></Panel>:<>
        <Panel title="تهيئة المنتجات"><div className={s.grid}>
          <Field label="الرقم التسلسلي للمنتج التالي"><input type="number" min={1} step={1} value={Number(d.nextItemNumber??1)} onChange={e=>set('nextItemNumber',Number(e.target.value))}/></Field>
          <Field label="بادئة أكواد المنتجات"><input maxLength={20} value={String(d.itemPrefix??'INV-')} onChange={e=>set('itemPrefix',e.target.value)}/></Field>
          <Field label={aldeem?'الرقم التالي لحركات المستودعات والجرد والإتلاف':'الرقم التالي للأذون والجرد'}><input type="number" min={1} step={1} value={Number(d.nextDocumentNumber??1)} onChange={e=>set('nextDocumentNumber',Number(e.target.value))}/></Field>
          <Field label="وحدة عرض الرصيد"><select value={String(d.displayUnit??'base')} onChange={e=>set('displayUnit',e.target.value)}><option value="base">الوحدة الأساسية</option><option value="buy">وحدة الشراء</option><option value="sale">وحدة البيع</option></select></Field>
          {aldeem&&<p className={s.muted}>يُعطى المنتج الجديد بلا رمز SKU الكود التالي من البادئة والرقم في صفحة المنتجات وتعريف أصناف المستودع</p>}
          {productOptions.map(([key,label])=><label key={key} className={s.check}><input type="checkbox" checked={checked(key)} onChange={e=>set(key,e.target.checked)}/>{label}{aldeem&&aldeemHints[key]&&<small className={s.muted}> {aldeemHints[key]}</small>}</label>)}
        </div></Panel>
        <Panel title="حساب تسوية المخزون الافتراضي"><Field label="الحساب"><Select value={String(d.defaultAdjustmentAccountId??'')} onChange={v=>set('defaultAdjustmentAccountId',v)} options={snapshot.accounts.filter(a=>aldeem?a.kind==='expense':['expense','equity'].includes(a.kind))} empty={aldeem?'بلا حساب افتراضي':'الحساب الافتراضي للنظام'}/></Field>{aldeem&&<p className={s.muted}>يُستخدم في الجرد والصادر وأوامر الإتلاف من صفحة المستودع عندما لا يُختار حساب</p>}</Panel>
        <Panel title="المخزون السالب"><Field label="التصرف عند نفاد الكمية"><select value={d.allowNegative==null?'legacy':String(d.allowNegative)} onChange={e=>set('allowNegative',e.target.value==='legacy'?null:e.target.value==='true')}><option value="legacy">سياسة المبيعات الحالية</option><option value="false">إيقاف البيع عند نفاد الكمية</option><option value="true">السماح للمبيعات المتتبعة بالكمية</option></select></Field>{aldeem&&<p className={s.muted}>يطبق على الكاشير وفواتير المبيعات أما التحويلات وحركات المستودعات والإتلاف فلا تقبل كمية أكبر من الرصيد والكمية المحجوزة لأذون المبيعات لا تُصرف لغيرها</p>}</Panel>
        <Panel title="حقول المنتجات الإضافية"><ErpFieldBuilder fields={(d.itemFields??[]) as ErpCustomField[]} onChange={fields=>set('itemFields',fields)} sources={{employees:{label:'الموظفون',options:snapshot.employees},items:{label:'الأصناف',options:snapshot.items}}}/></Panel>
      </>}
      <button className={s.primary} disabled={busy||!snapshot.canSettings}>{busy?'جار حفظ الإعدادات':'حفظ الإعدادات'}</button>
    </form>
  </>;
}

export function EmployeeWarehouses({snapshot,save,busy}:{snapshot:InventorySnapshot;save:SaveInventory;busy:boolean}){
  const[employeeId,setEmployee]=useState(''),[warehouseId,setWarehouse]=useState('');
  const aldeem=isAldeemStockCatalog(snapshot.slug);
  const choose=(id:string)=>{setEmployee(id);setWarehouse(snapshot.employeeWarehouses.find(x=>x.employee_id===id)?.warehouse_id??'');};
  return <>
    <Panel title="تعيين المستودع الافتراضي للموظف"><form onSubmit={async e=>{e.preventDefault();if(await save('employee_warehouse',{employeeId,warehouseId})){setEmployee('');setWarehouse('');}}}>
      <div className={s.grid}><Field label="الموظف *"><Select required value={employeeId} onChange={choose} options={snapshot.employees}/></Field><Field label="المستودع الافتراضي"><Select value={warehouseId} onChange={setWarehouse} options={snapshot.warehouses.filter(x=>x.active)} empty="المستودع الرئيسي"/></Field></div>
      {aldeem&&<p className={s.muted}>يبدأ الموظف منه فاتورة المبيعات وفاتورة المشتريات إذا كان ضمن المستودعات المتاحة له ويمكنه اختيار غيره</p>}
      <button className={s.primary} disabled={busy||!snapshot.canSettings||!employeeId}>حفظ</button>
    </form></Panel>
    <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الموظف</th><th>المستودع الافتراضي</th>{snapshot.canSettings&&<th>إجراء</th>}</tr></thead><tbody>
      {snapshot.employeeWarehouses.map(x=><tr key={x.employee_id}><td>{snapshot.employees.find(e=>e.id===x.employee_id)?.name??'موظف غير نشط'}</td><td>{snapshot.warehouses.find(w=>w.id===x.warehouse_id)?.name??'—'}</td>{snapshot.canSettings&&<td><div className={s.actions}><button type="button" className={s.button} disabled={busy||!snapshot.employees.some(e=>e.id===x.employee_id)} onClick={()=>choose(x.employee_id)}>تعديل</button><button type="button" className={s.danger} disabled={busy||!snapshot.employees.some(e=>e.id===x.employee_id)} onClick={()=>void save('employee_warehouse',{employeeId:x.employee_id,warehouseId:''})}>إزالة</button></div></td>}</tr>)}
      {!snapshot.employeeWarehouses.length&&<tr><td colSpan={snapshot.canSettings?3:2}>لا يوجد موظف بمستودع افتراضي ويبدأ الجميع من المستودع الرئيسي</td></tr>}
    </tbody></table></div>
  </>;
}
