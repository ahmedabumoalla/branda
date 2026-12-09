
import { taxStamp } from "@/app/actions/aldeem-cashier-tax";
import { labelFormat } from "@/lib/aldeem/scale-barcode";
import { withMaintenance } from "@/lib/platform/maintenance-workspace";
export type LabelProduct = { id: string; sku: string; barcode: string; name: string; unit: string; price: number };
export const cashPrice = (n: number) => new Intl.NumberFormat("ar-SA", {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(n);
const escape = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]!);

async function printFrame(url: string, beforePrint?:()=>Promise<void>) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden","true");
  frame.style.cssText = "position:fixed;width:1px;height:1px;bottom:0;left:0;border:0;pointer-events:none";
  const cleanup = () => { frame.remove(); URL.revokeObjectURL(url); };
  return new Promise<void>((resolve,reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("تعذر تجهيز مستند الطباعة")); },30000);
    frame.onload = async () => {
      clearTimeout(timer);
      try {
        const target = frame.contentWindow;
        if (!target) throw new Error();
        await frame.contentDocument?.fonts?.ready;
        if(beforePrint)await beforePrint();
        target.addEventListener("afterprint",cleanup,{once:true});
        setTimeout(cleanup,180000);
        target.focus(); target.print(); resolve();
      } catch { cleanup(); reject(new Error("تعذر فتح نافذة الطباعة")); }
    };
    frame.src=url; document.body.appendChild(frame);
  });
}
export async function printCashierPdf(point: string, doc?: string) {
  const url = withMaintenance("/api/finance/khayal-aldeem/pos-receipt?point="+encodeURIComponent(point)+(doc?"&document="+encodeURIComponent(doc):""));
  const result = await fetch(url,{cache:"no-store"});
  if (!result.ok || !result.headers.get("content-type")?.includes("application/pdf")) throw new Error(result.status===404?"لا توجد فاتورة محفوظة لهذا الكاونتر":"تعذرت قراءة الإيصال من سجل الكاونتر");
  const id=result.headers.get("X-Aldeem-Document");
  if(!id)throw new Error("تعذر تحديد الفاتورة");
  await printFrame(URL.createObjectURL(await result.blob()),async()=>{const stamp=await taxStamp(id);if(!stamp.ok)throw new Error(stamp.message);});
}
function printPaper(title: string, css: string, body: string,beforePrint?:()=>Promise<void>) {
  const html='<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>'+escape(title)+'</title><style>*{box-sizing:border-box}body{font:12px Tahoma,Arial,sans-serif;color:#161216;margin:0}h2,p{margin:3px 0}'+css+'</style><body>'+body+'</body></html>';
  return printFrame(URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"})),beforePrint);
}
export async function labelSvg(product: Pick<LabelProduct,"barcode">, format?: string) {
  const {default: barcode}=await import("jsbarcode");
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  if(!product.barcode.trim()) throw new Error("لا يوجد باركود محفوظ لهذا الصنف");
  barcode(svg,product.barcode,{format:labelFormat(product.barcode,format),width:2,height:42,margin:10,displayValue:false});
  return new XMLSerializer().serializeToString(svg);
}
export function printLabels(product:LabelProduct, gross:number, count:number, size:"50x30"|"60x40", svg:string, trace?:string) {
  if(!Number.isInteger(count)||count<1||count>100) throw new Error("اختر من ملصق واحد إلى 100 ملصق");
  const [width,height]=size.split("x");
  const label='<section><strong>'+escape(product.name)+'</strong><span>'+escape(product.unit)+' · '+cashPrice(gross)+' ر.س</span>'+svg+'<small dir="ltr">'+escape(product.barcode)+'</small>'+(trace?'<small>'+escape(trace)+'</small>':'')+'</section>';
  return printPaper(product.name,'@page{size:'+width+'mm '+height+'mm;margin:0}section{width:'+width+'mm;height:'+height+'mm;padding:2mm;text-align:center;display:flex;align-items:center;justify-content:center;flex-direction:column;break-after:page;overflow:hidden}section:last-child{break-after:auto}svg{width:100%;height:11mm}strong{max-height:2.4em;overflow:hidden}',label.repeat(count));
}
type DemoReceipt = { label?:string;reference?:string;number:string; at:string; branch:string; counter:string; seller:string; customer:string; taxNumber:string; address:string; method:string; note:string; authorization:string; lines:{name:string;qty:number;price:number}[]; summary:[string,number][] };
export function printDemoReceipt(r: DemoReceipt,beforePrint?:()=>Promise<void>) {
  return printPaper("فاتورة "+r.number,"@page{margin:3mm;size:auto}main{width:72mm;margin:auto}header{text-align:center;padding:8px;border-bottom:1px dashed}table{width:100%;border-collapse:collapse}td{padding:4px 0;border-bottom:1px solid #ddd}td:last-child{text-align:left}p{overflow-wrap:anywhere}footer{text-align:center;margin-top:10px}",
    '<main><header><h2>الديم للحلويات</h2><p>'+escape(r.label??'إيصال العرض التجريبي')+'</p>'+(r.reference?'<p>تصحيح فاتورة '+escape(r.reference)+' · عرض تجريبي</p>':'')+'<p>'+escape(r.branch)+' · '+escape(r.counter)+'</p></header><p>فاتورة '+escape(r.number)+'</p><p>'+escape(r.at)+'</p><p>البائع · '+escape(r.seller)+'</p><p>العميل · '+escape(r.customer)+'</p>'+(r.taxNumber?'<p>الرقم الضريبي · '+escape(r.taxNumber)+'</p><p>'+escape(r.address)+'</p>':'')+'<table>'+r.lines.map(l=>'<tr><td>'+escape(l.name)+'<br>'+escape(l.qty)+' × '+cashPrice(l.price)+'</td><td>'+cashPrice(l.price*l.qty)+'</td></tr>').join("")+'</table><table>'+r.summary.map(([name,v])=>'<tr><td>'+escape(name)+'</td><td>'+cashPrice(v)+' ر.س</td></tr>').join("")+'</table><footer>'+escape(r.method)+(r.authorization?'<p>مرجع الشبكة · '+escape(r.authorization)+'</p>':'')+(r.note?'<p>'+escape(r.note)+'</p>':'')+'</footer></main>',beforePrint);
}
export function labelPrices(price:number,vat:number,inclusive:boolean) {
  const factor=1+vat/100;
  const round=(v:number)=>Math.round((v+Number.EPSILON)*100)/100;
  return {net:round(inclusive?price/factor:price),gross:round(inclusive?price:price*factor)};
}
