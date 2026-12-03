export type GracePolicy={hours:number;revision:number};
export type BuyerCorrection={vat:string;name:string;address:string};
export type TaxPair={credit:string;replacement:string;buyer:BuyerCorrection;issued:string};
export type TaxState={first:string|null;until:string|null;allowed:boolean;pair:TaxPair|null;reason:string;documentId?:string;status?:string;direct?:boolean;reviewReason?:string};
export function validBuyer(b:BuyerCorrection) {
  return /^3[0-9]{13}3$/.test(b.vat)&&b.name.trim().length>=2&&b.name.trim().length<=150&&b.address.trim().length>=3&&b.address.trim().length<=400;
}
