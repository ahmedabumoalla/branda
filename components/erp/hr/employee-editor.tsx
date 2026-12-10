"use client";
import {useId,useState} from 'react';
import { EmployeeEntryLayout } from './employee-entry-layout';
import Link from "@/components/erp/navigation";
import { WorkDefinitionDialog, definitionLabels, type DefinitionKind, type WorkDefinition } from './work-definition-dialog';
import {hrEmployeeSchema,hrIdTypes,type HrEmployeeInput,type HrSnapshot} from '@/lib/erp/hr';
import {organizationSingular,type OrganizationKind} from '@/lib/erp/organization';
import s from '../erp.module.css';
const regionCodes='AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
const regions=new Intl.DisplayNames(['ar'],{type:'region'});const countries=regionCodes.map(id=>({id,name:regions.of(id)||id})).sort((a,b)=>a.name.localeCompare(b.name,'ar'));
// Leave-year start: a month and only the days it has (a leap year, so 29 February stays available)
const fiscalMonths=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const fiscalDays=(month:number)=>new Date(2000,month,0).getDate();
const addressLabels={building:'رقم المبنى',street:'اسم الشارع',additional:'الرقم الفرعي',district:'الحي',city:'المدينة',postal:'الرمز البريدي',short:'العنوان المختصر'};
export function EmployeeEditor({initial,data,busy,error,onSave,today,slug}:{initial:HrEmployeeInput|null;data:HrSnapshot;busy:boolean;error:string;onSave:(input:HrEmployeeInput)=>void;today:string;slug:string}){
 const [value,setValue]=useState<HrEmployeeInput>(()=>initial?hrEmployeeSchema.strip().parse(initial):({...hrEmployeeSchema.parse({firstName:'Employee',joinDate:today}),firstName:''}));
 function update<K extends keyof HrEmployeeInput>(key:K,next:HrEmployeeInput[K]){setValue(v=>({...v,[key]:next}));}
 function field(key:keyof HrEmployeeInput,label:string,type='text',required=false,maxLength=100){return <label className={s.field}><span>{label}{required?' *':''}</span><input type={type} value={String(value[key]??'')} required={required} maxLength={maxLength} onChange={e=>update(key,(type==='date'?e.target.value||null:e.target.value) as never)}/></label>;}
 const aldeem=slug==='khayal-aldeem';
 const fiscalHelpId=useId();
 const [creating,setCreating]=useState<DefinitionKind|null>(null);
 const [added,setAdded]=useState<WorkDefinition[]>([]);
 const units=[...data.organization,...added.filter(row=>row.kind!=='branch' && !data.organization.some(unit=>unit.id===row.id))];
 const branches=[...data.branches,...added.filter(row=>row.kind==='branch' && !data.branches.some(branch=>branch.id===row.id))];
 const managers=data.managers.filter(manager=>manager.id!==value.id);
 function chooseDepartment(id:string|null){
   setValue(current=>{
     const parent=units.find(unit=>unit.id===current.designationId)?.parent_id;
     return {...current,departmentId:id,designationId:parent && parent!==id ? null : current.designationId};
   });
 }
 function useCreated(row:WorkDefinition){
   setAdded(current=>[...current.filter(item=>item.id!==row.id),row]);
   if(row.kind==='department') chooseDepartment(row.id);
   else update(`${row.kind}Id`,row.id);
   setCreating(null);
 }
 function select(key:keyof HrEmployeeInput,label:string,options:{id:string;name:string}[],nullable=true,createKind?:DefinitionKind){
   return <label className={s.field}><span>{label}</span>
     <select value={String(value[key]??'')} onChange={e=>{
       const id=e.target.value;
       if(createKind && id==='new'){setCreating(createKind);return;}
       if(aldeem && key==='departmentId'){chooseDepartment(id||null);return;}
       if(aldeem && key==='designationId'){
         const parent=units.find(unit=>unit.id===id)?.parent_id;
         setValue(current=>({...current,designationId:id||null,departmentId:parent??current.departmentId}));
         return;
       }
       update(key,(nullable?id||null:id) as never);
     }}>
       {nullable && <option value="">{aldeem && key==='managerId' && !options.length ? 'لا يوجد موظفون نشطون متاحون للاختيار' : 'غير محدد'}</option>}
       {options.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
       {aldeem && data.canWrite && createKind && <option value="new">{definitionLabels[createKind]}</option>}
     </select>
   </label>;
 }
 const nameFields = <>
   {field('firstName','الاسم الأول','text',true)}
   {aldeem ? field('middleName','الاسم الأوسط') : field('lastName','اللقب')}
   {aldeem ? field('lastName','اللقب') : field('middleName','الاسم الأوسط')}
   {field('code','الكود','text',false,50)}
 </>;
 const notes = <>
   <label className={`${s.field} ${s.full}`}><span>ملاحظات</span><textarea value={value.note} maxLength={10000} onChange={e=>update('note',e.target.value)}/></label>
 </>;
 const email = <>
   {field('email','البريد الإلكتروني','email',false,254)}
 </>;
 const status = <>
   <label className={s.field}><span>الحالة</span><select value={value.active?'active':'inactive'} onChange={e=>update('active',e.target.value==='active')}><option value="active">نشط</option><option value="inactive">غير نشط</option></select></label>
 </>;
 const account = <>
   {select('userId','حساب الدخول المرتبط',data.staff)}
   {select('language','لغة العرض',[{id:'ar',name:'العربية'},{id:'en',name:'الإنجليزية'}],false)}<p className={`${s.muted} ${s.full}`}>اترك حساب الدخول غير محدد لحفظ موظف دون دخول للنظام، وتُدار صلاحيات الحساب المرتبط من أدوار الموظفين</p>
 </>;
 const personal = <>
   {field('birthDate','تاريخ الميلاد','date')}
   {select('gender','النوع',[{id:'',name:'غير محدد'},{id:'female',name:'أنثى'},{id:'male',name:'ذكر'}],false)}
   {select('country','الدولة',countries,false)}
   {select('citizenship','حالة المواطنة',[{id:'',name:'غير محدد'},{id:'citizen',name:'مواطن'},{id:'resident',name:'مقيم'}],false)}
   {field('officialId','رقم بطاقة الهوية')}
 </>;
 const paper=hrIdTypes[value.idType as keyof typeof hrIdTypes];
 // Aldeem: nationality and the identity paper with its end date, so the register can warn before it runs out
 const aldeemPersonal = <>
   {field('birthDate','تاريخ الميلاد','date')}
   {select('gender','النوع',[{id:'',name:'غير محدد'},{id:'female',name:'أنثى'},{id:'male',name:'ذكر'}],false)}
   {select('country','الجنسية',countries,false)}
   <label className={s.field}><span>نوع الإثبات</span><select value={value.idType} onChange={e=>{const idType=e.target.value as HrEmployeeInput['idType'];setValue(v=>({...v,idType,citizenship:idType==='national_id'?'citizen':idType==='iqama'?'resident':v.citizenship}));}}><option value="">غير محدد</option>{Object.entries(hrIdTypes).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
   {field('officialId',paper?`رقم ${paper}`:'رقم الإثبات')}
   {field('idExpiry',paper?`تاريخ انتهاء ${paper}`:'تاريخ انتهاء الإثبات','date')}
   {value.idType==='iqama'&&<>{field('idIssuePlace','مصدر الإقامة','text',false,120)}{field('idProfession','المهنة في الإقامة','text',false,120)}</>}
   <label className={s.field}><span>رقم الآيبان لصرف الراتب</span><input dir="ltr" inputMode="text" maxLength={34} value={value.iban} placeholder="SA0000000000000000000000" onChange={e=>update('iban',e.target.value.replace(/\s+/g,'').toUpperCase())}/></label>
   <p className={`${s.muted} ${s.full}`}>يظهر تنبيه في سجل الموظفين وملف الموظف قبل انتهاء الإثبات بستين يومًا</p>
 </>;
 const contact = <>
   {field('mobile','رقم الجوال','tel',false,40)}
   {field('phone','رقم الهاتف','tel',false,40)}
   {field('personalEmail','البريد الإلكتروني الشخصي','email',false,254)}
 </>;
 const addresses = <>
   {(['address','permanentAddress'] as const).map(key=><details key={key} open={aldeem ? undefined : true}><summary className={s.panelTitle}>{key==='address'?'العنوان الحالي':'العنوان الدائم'}</summary><div className={`${s.body} ${s.form}`}>{key==='permanentAddress'&&<button type="button" className={s.button} onClick={()=>update(key,{...value.address})}>نسخ العنوان الحالي</button>}
   {Object.entries(addressLabels).map(([part,label])=><label key={part} className={s.field}><span>{label}</span><input value={value[key][part as keyof typeof addressLabels]} maxLength={part==='street'?200:part==='district'||part==='city'?120:part==='short'?40:30} onChange={e=>update(key,{...value[key],[part]:e.target.value})}/></label>)}</div></details>)}
 </>;
 function organizationField(kind:OrganizationKind){
   const options=units.filter(unit=>unit.kind===kind && (kind!=='designation' || !unit.parent_id || unit.parent_id===value.departmentId || (aldeem && !value.departmentId)));
   return select(`${kind}Id`,organizationSingular[kind],options,true,kind);
 }
 const organization = <>
   {organizationField('department')}
   {organizationField('designation')}
   {organizationField('type')}
   {organizationField('level')}
 </>;
 const startDate = <>
   {field('joinDate',aldeem?'تاريخ المباشرة':'تاريخ الالتحاق','date',true)}
 </>;
 const endDate = <>
   {(!aldeem || initial) && field('endDate','تاريخ المغادرة','date')}
 </>;
 const assignment = <>
   {select('branchId','الفرع',branches,true,'branch')}
   {select('managerId','المدير المباشر',managers)}
 </>;
 const fiscal = <>
   <label className={s.checkbox}><input type="checkbox" aria-describedby={aldeem?fiscalHelpId:undefined} checked={value.fiscalMonth!==null} onChange={e=>setValue(v=>({...v,fiscalMonth:e.target.checked?1:null,fiscalDay:e.target.checked?1:null}))}/>{aldeem?'بداية خاصة لسنة رصيد الإجازات':'تاريخ مالي مخصص'}</label>{aldeem && <p id={fiscalHelpId} className={s.muted}>يحدد بداية سنة رصيد الإجازات لهذا الموظف حسب الشهر واليوم المختارين، وعند تركه فارغًا تُطبّق بداية السنة في إعدادات الحضور</p>}
   {value.fiscalMonth!==null&&<><label className={s.field}><span>الشهر</span><select required value={value.fiscalMonth} onChange={e=>{const month=Number(e.target.value);setValue(v=>({...v,fiscalMonth:month,fiscalDay:Math.min(v.fiscalDay??1,fiscalDays(month))}));}}>{fiscalMonths.map((name,index)=><option key={name} value={index+1}>{name}</option>)}</select></label><label className={s.field}><span>اليوم</span><select required value={value.fiscalDay??1} onChange={e=>update('fiscalDay',Number(e.target.value))}>{Array.from({length:fiscalDays(value.fiscalMonth)},(_,index)=><option key={index} value={index+1}>{(index+1).toLocaleString('ar-SA')}</option>)}</select></label></>}
 </>;
 const dialog = <>
   {creating && <WorkDefinitionDialog kind={creating} departmentId={value.departmentId} slug={slug} onClose={()=>setCreating(null)} onSaved={useCreated}/>}
 </>;
 if (aldeem) return <>
   <EmployeeEntryLayout editing={!!initial} busy={busy} error={error} onSave={()=>onSave(value)}
     fields={{
       basic: <>{nameFields}{status}{startDate}<details open={initial?.note ? true : undefined}><summary>ملاحظات الموظف</summary>{notes}</details></>,
       work: <>{organization}{assignment}<p className={`${s.muted} ${s.full}`}>المدير المباشر يعتمد طلبات هذا الموظف، وإذا تُرك دون مدير يكون الموظف هو مدير قسمه والمعتمد النهائي لطلبات موظفي القسم</p>{endDate}{fiscal}</>,
       personal: aldeemPersonal,
       contact: <>{email}{contact}{addresses}</>,
       account,
     }}/>
   {dialog}
 </>;
 return <><form className={s.workspace} onSubmit={e=>{e.preventDefault();onSave(value);}}><div className={s.toolbar}><button className={s.primary} disabled={busy}>{busy?'جار الحفظ':'حفظ'}</button><Link className={s.button} href="/dashboard/system/employees">إلغاء</Link></div>{error&&<p className={s.error} role="alert">{error}</p>}<fieldset disabled={busy} className={s.workspace}><section className={s.panel}><h2 className={s.panelTitle}>معلومات عامة</h2><div className={`${s.body} ${s.form}`}>{nameFields}{notes}{email}{status}{account}</div></section><section className={s.panel}><h2 className={s.panelTitle}>معلومات الموظف</h2><details open><summary className={s.panelTitle}>معلومات شخصية</summary><div className={`${s.body} ${s.form}`}>{personal}</div></details><details open><summary className={s.panelTitle}>معلومات تواصل</summary><div className={`${s.body} ${s.form}`}>{contact}</div></details>{addresses}</section><section className={s.panel}><h2 className={s.panelTitle}>معلومات عمل</h2><details open><summary className={s.panelTitle}>معلومات وظيفية</summary><div className={`${s.body} ${s.form}`}>{organization}{startDate}{endDate}{assignment}{fiscal}</div></details></section></fieldset></form>
   {dialog}
 </>;
}
