"use client";

import { useEffect, useRef, useState } from "react";
import { Barcode, CopyPlus, FilePlus2, Inbox, Pause, Printer, Search, ShoppingBasket, X } from "lucide-react";
import { cashPrice, labelPrices, labelSvg, printLabels, type LabelProduct } from "./cashier-print";
import s from "./cashier-tools.module.css";

type Props = {
  products: LabelProduct[]; barcodeFormat?: string; lookup?:(query:string)=>Promise<LabelProduct[]>; vat: number; inclusive: boolean; counter:string; count:number;
  busy:boolean; demo?:boolean; drawerAllowed:boolean; printAllowed?:boolean; search:()=>void; repeat:()=>void;
  clear:()=>void; remove:()=>void; submit:()=>void; last:()=>Promise<void>; canRepeat:boolean;
};
type SerialPort = {open(v:{baudRate:number}):Promise<void>; writable:WritableStream<Uint8Array>|null; close():Promise<void>};
type Tool = "labels"|"pause"|"drawer";

export function CashierTools(p:Props) {
  const [tool,setTool]=useState<Tool|null>(null),[message,setMessage]=useState(""),[printing,setPrinting]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),bar=useRef<HTMLElement>(null);
  const [baud,setBaud]=useState(9600);
  const [term,setTerm]=useState(""),[by,setBy]=useState<"sku"|"barcode">("barcode"),[id,setId]=useState("");
  const [size,setSize]=useState<"50x30"|"60x40">("50x30"),[copies,setCopies]=useState("1");
  const [preview,setPreview]=useState<{code:string;svg:string;error:string}|null>(null);
  const [remote,setRemote]=useState<{term:string;rows:LabelProduct[];error?:string}>();
  const lookup=p.lookup;
  useEffect(()=>{
    if(tool!=="labels"||!term.trim()||!lookup)return;
    let active=true;
    const timer=setTimeout(()=>{lookup(term.trim()).then(rows=>{if(active)setRemote({term,rows});}).catch(()=>{if(active)setRemote({term,rows:[],error:"تعذر البحث في أصناف الفرع"});});},200);
    return()=>{active=false;clearTimeout(timer);};
  },[term,tool,lookup]);
  const source=lookup&&remote?.term===term&&term.trim()?remote.rows:p.products;
  const matches=source.filter(x=>x[by].toLowerCase().includes(term.trim().toLowerCase())||x.name.includes(term.trim()));
  const item=matches.find(x=>x.id===id)??matches[0];
  const price=item?labelPrices(item.price,p.vat,p.inclusive):null;
  const code=tool==="labels"?item?.barcode:"";
  useEffect(()=>{
    if(!code)return;
    let active=true;
    labelSvg({barcode:code},p.barcodeFormat).then(svg=>{if(active)setPreview({code,svg,error:""});})
      .catch(()=>{if(active)setPreview({code,svg:"",error:"تعذر ترميز الباركود المحفوظ"});});
    return()=>{active=false;};
  },[code,p.barcodeFormat]);
  useEffect(()=>{if(tool)dialog.current?.showModal();else dialog.current?.close();},[tool]);
  const pending=useRef(false);
  async function run(action:()=>Promise<void>) {
    if(pending.current)return;
    pending.current=true;setPrinting(true);setMessage("");
    try{await action();}catch(err){setMessage(err instanceof Error?err.message:"تعذر تنفيذ العملية");}
    finally{pending.current=false;setPrinting(false);}
  }
  async function drawer() {
    if(!p.drawerAllowed)throw new Error("يتطلب فتح الدرج صلاحية على هذا الكاونتر");
    if(p.demo){setMessage("تمت محاكاة فتح درج الكاونتر في العرض التجريبي");return;}
    const serial=(navigator as Navigator & {serial?:{requestPort():Promise<SerialPort>}}).serial;
    if(!serial)throw new Error("اختر متصفحًا يدعم الاتصال التسلسلي أو افتح الدرج من برنامج الطابعة");
    let port: SerialPort;
    try {port=await serial.requestPort();}catch{throw new Error("لم يُحدّد منفذ الطابعة");}
    await port.open({baudRate:baud});
    try {
      const writer=port.writable?.getWriter();
      if(!writer)throw new Error("تعذر الاتصال بالطابعة");
      try{await writer.write(new Uint8Array([27,112,0,50,150]));}finally{writer.releaseLock();}
    }finally{await port.close();}
    setMessage("أُرسل أمر فتح الدرج إلى الطابعة");
  }
  function open(next:Tool){setMessage("");setTool(next);}
  const actions=[
    {id:"search",label:"بحث الصنف",key:"F9",icon:Search,click:p.search},
    {id:"repeat",label:"تكرار الصنف",key:"F4",icon:CopyPlus,click:p.repeat,off:!p.canRepeat},
    {id:"labels",label:"طباعة باركود",key:"",icon:Barcode,click:()=>open("labels")},
    {id:"receipt",label:"طباعة آخر فاتورة",key:"Shift+F8",icon:Printer,click:()=>void run(p.last),off:p.printAllowed===false},
    {id:"new",label:"فاتورة جديدة",key:"F7",icon:FilePlus2,click:p.clear},
    {id:"pause",label:"توقف مؤقت",key:"F8",icon:Pause,click:()=>open("pause")},
    {id:"drawer",label:"فتح الدرج",key:"F3",icon:Inbox,click:()=>open("drawer"),off:!p.drawerAllowed},
  ];
  // A window opened over the cashier (cash move, exchange, confirmation, family receipt) owns the keyboard: F10 must not sell the basket behind it
  function otherWindowOpen(){const host=bar.current?.closest('[role="dialog"]');return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).some(item=>item!==host);}
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(tool||p.busy||printing||e.defaultPrevented||e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]")||otherWindowOpen())return;
      const chord=(e.shiftKey?"Shift+":"")+e.key;
      const cmd=actions.find(a=>a.key===chord);
      if(cmd){e.preventDefault();if(!cmd.off)cmd.click();}
      else if(chord==="F5"||chord==="F10"||chord==="Shift+F6"||chord==="Shift+F5"){e.preventDefault();if(chord==="F5")p.search();else if(chord==="F10")p.submit();else if(chord==="Shift+F6")p.remove();else p.clear();}
    }
    window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);
  });
  return <section ref={bar} className={s.bar} aria-label="أدوات الكاشير">
    <span className={s.counter}><ShoppingBasket size={19}/><span>{p.counter}<small>{p.count} وحدة في الفاتورة</small></span></span>
    <div className={s.tools}>{actions.map(({id,label,key,icon:Icon,click,off})=><button key={id} type="button" onClick={click} disabled={p.busy||printing||off}><Icon size={16}/>{label}{key&&<kbd>{key}</kbd>}</button>)}</div>
    {!tool&&message&&<p role="status" className={s.message}>{message}</p>}
    <dialog onKeyDown={e=>{if(e.key==="Escape"||e.key==="Tab")e.stopPropagation();}} ref={dialog} className={s.dialog} onCancel={e=>{e.preventDefault();if(!printing)setTool(null);}} aria-labelledby="cash-tool-title">
      <header><h2 id="cash-tool-title">{tool==="labels"?"طباعة ملصقات الباركود":tool==="drawer"?"درج النقدية":"توقف البيع مؤقتًا"}</h2><button type="button" disabled={printing} aria-label="إغلاق" onClick={()=>setTool(null)}><X size={20}/></button></header>
      {tool==="pause"?<div className={s.body}><p>الفاتورة الحالية محفوظة في جلسة الكاشير</p><button type="button" className={s.primary} onClick={()=>setTool(null)}>متابعة البيع</button></div>
      :tool==="drawer"?<div className={s.body}>{p.demo?<p>فتح تجريبي لدرج هذا الكاونتر</p>:<><p>اختر منفذ طابعة الإيصالات المتصلة بدرج النقدية والداعمة لأوامر ESC/POS</p><label>سرعة المنفذ<select value={baud} onChange={e=>setBaud(Number(e.target.value))}>{[9600,19200,38400,57600,115200].map(n=><option key={n}>{n}</option>)}</select></label></>}<button type="button" className={s.primary} disabled={printing||!p.drawerAllowed} onClick={()=>void run(drawer)}>فتح الدرج</button></div>
      :tool==="labels"&&<div className={s.body}>
        <div className={s.pair}><label>البحث بواسطة<select value={by} onChange={e=>setBy(e.target.value as typeof by)}><option value="barcode">الباركود</option><option value="sku">رقم الصنف</option></select></label><label>بحث<input value={term} autoComplete="off" onChange={e=>setTerm(e.target.value)} placeholder="اكتب الرمز أو اسم الصنف"/></label></div>
        {lookup&&remote?.term===term&&remote.error&&<p role="alert">{remote.error}</p>}
        <label>الصنف<select value={item?.id??""} onChange={e=>setId(e.target.value)}>{matches.map(x=><option value={x.id} key={x.id}>{x.name} · {x.sku}</option>)}</select></label>
        {item&&price?<><div className={s.sample}><strong>{item.name}</strong><span>{item.unit} · {cashPrice(price.gross)} ر.س</span>{preview?.code===code&&preview.svg&&<img alt="معاينة الباركود" src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(preview.svg)}/>}<bdi>{item.barcode||"لا يوجد باركود محفوظ"}</bdi></div><p>قبل الضريبة {cashPrice(price.net)} ر.س · شامل الضريبة {cashPrice(price.gross)} ر.س</p></>:<p>لا توجد أصناف مطابقة في القائمة المحمّلة</p>}
        <div className={s.pair}><label>عدد الملصقات<input type="number" min={1} max={100} value={copies} onChange={e=>setCopies(e.target.value)}/></label><label>مقاس الملصق<select value={size} onChange={e=>setSize(e.target.value as typeof size)}><option value="50x30">50 × 30 مم</option><option value="60x40">60 × 40 مم</option></select></label></div>
        {preview?.code===code&&preview?.error&&<p role="alert">{preview.error}</p>}
        <button type="button" className={s.primary} disabled={printing||!item||!code||preview?.code!==code||!preview?.svg||!Number.isInteger(+copies)||+copies<1||+copies>100} onClick={()=>{if(item&&price&&preview?.svg)void run(()=>printLabels(item,price.gross,+copies,size,preview.svg));}}><Printer size={18}/>طباعة الملصقات</button>
      </div>}
      {tool&&message&&<p className={s.feedback} role="status">{message}</p>}
    </dialog>
  </section>;
}
