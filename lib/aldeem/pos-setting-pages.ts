export function linkedPosPage(section: string) {
  switch (section) {
    case "pos-setting-tax-customers":
    case "pos-setting-customer-group":
    case "pos-setting-delivery-companies": return "directories";
    case "pos-setting-counter-sellers":
    case "pos-setting-networks":
    case "pos-setting-counter-activity":
    case "pos-setting-transactions": return "operations";
    case "pos-setting-customers": return "customers";
    case "pos-setting-sms": return "messages";
    case "pos-setting-vouchers":
    case "pos-setting-discount-offers":
    case "pos-setting-promotions":
    case "pos-setting-bonus":
    case "pos-setting-bonus-groups":
    case "pos-setting-general-bonus": return "promotions";
  }
}
