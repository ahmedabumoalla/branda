/** The document kinds «قوالب الطباعة» opens, the same list the database checks (aldeem_people_private.print_template_kinds,
 *  migration 20261210124000). Payroll templates stay with «قوالب الرواتب» */
export const ALDEEM_PRINT_TEMPLATE_KINDS = [
  "invoice", "purchase", "expense", "receipt", "invoice_payment", "supplier_payment", "requisition", "stocktaking", "product_label",
  "customer", "journal", "manufacturing_plan", "manufacturing_workstation", "manufacturing_routing", "manufacturing_overhead",
] as const;
