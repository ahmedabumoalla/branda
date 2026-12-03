"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { SettingHelp } from "./counter-help";
import { blankPromotion, type PromotionBook, type PromotionChange, type PromotionChoice, type PromotionGroup, type PromotionKind, type PromotionRule } from "@/lib/aldeem/promotions";
import s from "./promotion-editor.module.css";
import { usePageCan } from "@/components/aldeem/people/page-capability";

const sections: Record<string, [PromotionKind | "groups", string]> = {
  "pos-setting-vouchers": ["voucher", "القسائم الشرائية"],
  "pos-setting-discount-offers": ["discount", "عروض الخصم"],
  "pos-setting-promotions": ["promotion", "العروض الترويجية"],
  "pos-setting-bonus": ["bonus", "بونص الكاونتر والموظف"],
  "pos-setting-general-bonus": ["general", "البونص العام للفرع"],
  "pos-setting-bonus-groups": ["groups", "مجموعات البونص"],
};
type EditorProps = {
  loadChoices?: () => void; loadingChoices?: boolean; section: string; book: PromotionBook; branches: PromotionChoice[]; counters: PromotionChoice[];
  employees: PromotionChoice[]; products: PromotionChoice[]; save: (change: PromotionChange) => Promise<void>;
};
function Field({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <div><SettingHelp label={title} explanation={hint}><span>{title}</span></SettingHelp>{children}</div>;
}
const price = (n: number) => n.toLocaleString("ar-SA", { maximumFractionDigits: 2 });
export function PromotionEditor(props: EditorProps) {
  return <Editor key={props.section} {...props} />;
}
function Editor({section,book,branches,counters,employees,products,save,loadChoices,loadingChoices}: EditorProps) {
  const canEdit = usePageCan("pos-main-settings").can("update");
  const [kind, title] = sections[section] ?? sections["pos-setting-discount-offers"];
  const isGroup = kind === "groups", bonus = kind === "general" || kind === "bonus";
  const fresh = () => blankPromotion(isGroup ? "bonus" : kind);
  const [draft,setDraft] = useState(fresh);
  const [group,setGroup] = useState<PromotionGroup>({id:"",revision:0,name:"",skus:[]});
  const [query,setQuery] = useState("");
  const [busy,setBusy] = useState(false), [error,setError] = useState(""), [notice,setNotice] = useState("");
  function change<K extends keyof PromotionRule>(key:K,value:PromotionRule[K]) {setDraft(d=>({...d,[key]:value}));setError("");setNotice("");}
  function reset(){setDraft(fresh());setGroup({id:"",revision:0,name:"",skus:[]});setQuery("");setError("");}
  async function submit(event:FormEvent){
    event.preventDefault();if(busy)return;setBusy(true);setError("");setNotice("");
    try{
      await save(isGroup ? {kind:"group",value:{...group,id:group.id||crypto.randomUUID()}} : {kind:"rule",value:{...draft,id:draft.id||crypto.randomUUID()}});
      reset();setNotice("تم حفظ التعريف");
    }catch(err){setError(err instanceof Error ? err.message : "تعذر حفظ التعريف");}
    finally{setBusy(false);}
  }
  const rows = isGroup ? book.groups : book.rules.filter(r=>r.kind===kind);
  const select = (key:"branch"|"counterId"|"sellerId"|"sku"|"groupId",label:string,help:string,items:PromotionChoice[],placeholder:string,required=false) =>
    <Field title={label} hint={help}><select onFocus={loadChoices} required={required} aria-label={label} value={draft[key]} onChange={e=>change(key,e.target.value)}>
      <option value="">{placeholder}</option>{items.map(x=><option value={x.id} key={x.id}>{x.name}</option>)}</select></Field>;
  const earned = bonus ? book.entries.filter(e=>rows.some(r=>r.id===e.bonusId)) : [];
  return <div className={s.panel}><div className={s.panelHead}><h2>{title}</h2>{loadChoices ? <button type="button" className={s.ghost} disabled={loadingChoices} onClick={loadChoices}>{loadingChoices ? "جار تحميل التعريفات" : "عرض التعريفات المحفوظة"}</button> : <span>{rows.length} تعريف</span>}</div>
    <form className={s.panelBody} onSubmit={submit}><fieldset disabled={busy} style={{border:0,padding:0,margin:0}}><div className={s.form}>
      <Field title="الاسم" hint="يظهر الاسم عند اختيار التعريف وفي تفاصيل المبلغ المحسوب"><input aria-label="الاسم" required maxLength={120} value={isGroup ? group.name : draft.name} onChange={e=>isGroup ? setGroup({...group,name:e.target.value}) : change("name",e.target.value)} /></Field>
      {isGroup ? <Field title="أصناف المجموعة" hint="يُحسب بونص المجموعة من مبيعات هذه الأصناف فقط"><input onFocus={loadChoices} aria-label="البحث في الأصناف" placeholder="بحث باسم الصنف" value={query} onChange={e=>setQuery(e.target.value)} />
        <div style={{maxHeight:190,overflowY:"auto"}}>{products.filter(x=>x.name.includes(query)).map(x=><label key={x.id} style={{display:"flex",flexDirection:"row",alignItems:"center",gap:8}}>
        <input type="checkbox" checked={group.skus.includes(x.id)} onChange={e=>setGroup({...group,skus:e.target.checked ? [...group.skus,x.id] : group.skus.filter(id=>id!==x.id)})}/>{x.name}</label>)}</div></Field> : <>
      {kind!=="bonus" && select("branch","الفرع",kind==="general"?"يستحق البائع بونص هذا الفرع عند البيع من أحد كاونتراته":"يمكن حصر سريان العرض في فرع واحد",branches,kind==="general"?"اختر الفرع":"جميع الفروع",kind==="general")}
      {kind==="bonus" && <>
        {select("counterId","الكاونتر","يسري البونص عند البيع من هذا الكاونتر بواسطة الموظف المحدد",counters,"اختر الكاونتر",true)}
        {select("sellerId","الموظف","تسجل العمولة للموظف المثبت على فاتورة البيع",employees,"اختر الموظف",true)}
      </>}
      {bonus && select("groupId","مجموعة البونص","اختر مجموعة لتقييد أساس العمولة بأصنافها",book.groups,"جميع الأصناف")}
      {kind==="voucher" && <Field title="رمز القسيمة" hint="يدخل الكاشير الرمز عند البيع ويظل الرصيد غير المستخدم متاحًا"><input aria-label="رمز القسيمة" required maxLength={64} dir="ltr" value={draft.code} onChange={e=>change("code",e.target.value)}/></Field>}
      {kind==="promotion" && <>
        {select("sku","الصنف","يطبق الخصم على قيمة الصنف المؤهل عند بلوغ الكمية المحددة",products,"اختر الصنف",true)}
        <Field title="الكمية المؤهلة" hint="الحد الأدنى لعدد وحدات الصنف في الفاتورة"><input type="number" min={1} step={1} aria-label="الكمية المؤهلة" required value={draft.quantity||""} onChange={e=>change("quantity",Number(e.target.value))}/></Field>
      </>}
      {kind!=="voucher" && <Field title="طريقة الحساب" hint={bonus?"يطبق أعلى بونص مستحق لكل فاتورة وتحسب النسبة من الأصناف المؤهلة بعد الخصومات":"يطبق أكبر خصم مؤهل بين عروض الخصم والعروض الترويجية"}><select aria-label="طريقة الحساب" value={draft.mode} onChange={e=>change("mode",e.target.value as PromotionRule["mode"])}><option value="percent">نسبة مئوية</option><option value="fixed">مبلغ ثابت بالريال</option></select></Field>}
      <Field title={draft.mode==="percent"?"النسبة المئوية":"المبلغ بالريال"} hint={kind==="voucher"?"رصيد القسيمة المتاح للاستخدام في فاتورة واحدة أو عدة فواتير":"لا تتجاوز القيمة المحتسبة أساس المبيعات المؤهل"}><input aria-label={draft.mode==="percent"?"النسبة المئوية":"المبلغ بالريال"} type="number" step="0.01" min="0.01" max={draft.mode==="percent"?100:1000000} required value={draft.value||""} onChange={e=>change("value",Number(e.target.value))}/></Field>
      <Field title="حد الفاتورة" hint="الحد الأدنى لقيمة الأصناف قبل الخصومات بالريال"><input aria-label="حد الفاتورة" type="number" step="0.01" min="0" value={draft.minimum} onChange={e=>change("minimum",Number(e.target.value))}/></Field>
      <Field title="من تاريخ" hint="أول يوم يسري فيه التعريف حسب توقيت الرياض"><input type="date" aria-label="من تاريخ" value={draft.from} onChange={e=>change("from",e.target.value)}/></Field>
      <Field title="إلى تاريخ" hint="آخر يوم للسريان ويُترك فارغًا للاستمرار"><input type="date" aria-label="إلى تاريخ" min={draft.from} value={draft.until} onChange={e=>change("until",e.target.value)}/></Field>
      <Field title="الحالة" hint="الإيقاف يمنع الاستحقاقات الجديدة ويحفظ العمليات السابقة"><select aria-label="الحالة" value={String(draft.enabled)} onChange={e=>change("enabled",e.target.value==="true")}><option value="true">نشط</option><option value="false">موقوف</option></select></Field>
      </>}
    </div><div className={s.actions} style={{marginTop:16}}><button className={s.primary} type="submit" disabled={!canEdit}>{busy?"جار الحفظ":(isGroup?group.id:draft.id)?"حفظ التعديلات":"حفظ التعريف"}</button>{(isGroup?group.id:draft.id)&&<button type="button" className={s.ghost} onClick={reset}>إلغاء التعديل</button>}</div></fieldset>
    {error&&<p role="alert" className={s.formError}>{error}</p>}{notice&&<p role="status">{notice}</p>}</form>
    <div className={s.tableWrap}><table className={s.table}><thead><tr><th>الاسم</th><th>{isGroup?"عدد الأصناف":"القيمة"}</th><th>{kind==="voucher"?"الرصيد":bonus?"العمولة المستحقة":"الحالة"}</th><th>تعديل</th></tr></thead><tbody>{rows.map(row=>{
      const rule="kind" in row?row:null;
      const posted=book.entries.filter(e=>kind==="voucher"?e.voucherId===row.id:e.bonusId===row.id);
      return <tr key={row.id}><td>{row.name}{rule?.code&&<small dir="ltr"> · {rule.code}</small>}</td><td>{rule ? price(rule.value)+(rule.mode==="percent"?"٪":" ر.س") : (row as PromotionGroup).skus.length}</td>
       <td>{rule?kind==="voucher"?price(rule.value-posted.reduce((n,e)=>n+e.voucherAmount,0))+" ر.س":bonus?price(posted.reduce((n,e)=>n+e.bonus,0))+" ر.س":rule.enabled?"نشط":"موقوف":"مجموعة أصناف"}</td>
       <td><button type="button" className={s.ghost} aria-label={"تعديل "+row.name} onClick={()=>{setError("");setNotice("");if(rule)setDraft({...rule});else setGroup(row as PromotionGroup);}}>تعديل</button></td></tr>;
    })}</tbody></table>{!loadChoices&&!rows.length&&<p className={s.empty}>لا توجد تعريفات محفوظة</p>}</div>
    {earned.length>0&&<><div className={s.panelHead}><h2>استحقاقات الموظفين</h2></div><div className={s.tableWrap}><table className={s.table}><thead><tr><th>التاريخ</th><th>الموظف</th><th>الكاونتر</th><th>البونص</th></tr></thead><tbody>{earned.map(e=><tr key={e.id}><td>{e.day}</td><td>{employees.find(x=>x.id===e.sellerId)?.name||"موظف مؤرشف"}</td><td>{counters.find(x=>x.id===e.counterId)?.name||"كاونتر مؤرشف"}</td><td>{price(e.bonus)} ر.س</td></tr>)}</tbody></table></div></>}
  </div>;
}
