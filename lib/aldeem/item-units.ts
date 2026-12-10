// A barcode per unit of an Aldeem item and, where its unit template allows it, a price per unit
// (migrations 20261210110000_aldeem_item_units and 20261210116000_aldeem_item_units_barcodes_prices)
export type AldeemItemUnit = { name: string; factor: number; sale: boolean; barcode: string | null; price: number | null; effectivePrice: number };
export type AldeemItemUnits = { itemId: string; status?: "active" | "inactive" | "stopped"; baseUnit: string; saleUnit: string; allowPrices: boolean; units: AldeemItemUnit[] };
/** A unit row of the item form: the barcode as typed and the price as typed, empty when the unit has none */
export type AldeemItemUnitDraft = { name: string; barcode: string; price: string };
