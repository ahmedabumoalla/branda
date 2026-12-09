import { renderAldeemReceiptPdf } from "@/lib/data/aldeem-invoice-preview";
import { z } from "zod";
import { getBrandFinanceContext } from "@/lib/data/brand-finance";
import { createFinanceCustomerReceiptPdf } from "@/lib/data/finance-customer-receipt";
import { financeCustomerReceiptSchema } from "@/lib/finance/customer-receipt";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const point = params.get("point"), document = params.get("document");
  const correction=params.get("correction");
  if (correction&&!["credit","replacement"].includes(correction))return new Response(null,{status:400});
  if ((!correction&&!z.uuid().safeParse(point).success)||(correction&&!z.uuid().safeParse(document).success) || (document !== null && !z.uuid().safeParse(document).success)) return new Response(null,{status:400});
  try {
    const {client,cafe}=await getBrandFinanceContext("khayal-aldeem");
    if(cafe.slug!=="khayal-aldeem")return new Response(null,{status:403});
    if(correction){
      const r=await client.rpc("aldeem_cashier_tax",{p_cafe:cafe.id,p_op:"file",p_input:{doc:document,kind:correction}});
      if(r.error||!r.data)return new Response(null,{status:403});
      // The correction copy carries its kind and the buyer address for the screen, the receipt takes the rest
      const {correctionKind:_kind,customerAddress:_address,...correctionFields}=r.data as Record<string,unknown>;void _kind;void _address;
      const copy=financeCustomerReceiptSchema.parse(correctionFields);if(copy.cafeId!==cafe.id)return new Response(null,{status:403});
      // The counter's return message on the credit note and its sales message on the replacement invoice; a missing message prints nothing
      const message=await client.rpc("aldeem_pos_counter_message",{p_cafe:cafe.id,p_document:document,p_kind:correction==="credit"?"return":"sale"});
      const footer=!message.error&&typeof message.data==="string"?message.data.trim().slice(0,200):"";
      if(footer)copy.footerMessage=footer;
      return new Response(new Uint8Array(await renderAldeemReceiptPdf(copy)),{headers:{"Content-Type":"application/pdf","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    const result=await client.rpc("aldeem_cashier_receipt",{p_cafe:cafe.id,p_point:point,p_document:document});
    if(result.error)return new Response(null,{status:result.error.code==="42501"?403:503});
    if(!result.data)return new Response(null,{status:404});
    const {documentId,...fields}=result.data;
    const receipt=financeCustomerReceiptSchema.parse(fields);
    if(receipt.cafeId!==cafe.id)return new Response(null,{status:403});
    const pdf=await createFinanceCustomerReceiptPdf(receipt);
    return new Response(new Uint8Array(pdf),{headers:{"Content-Type":"application/pdf","Content-Disposition":"inline","X-Aldeem-Document":z.uuid().parse(documentId),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  } catch { return new Response(null,{status:503}); }
}
