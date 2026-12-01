/**
 * Localization architecture supporting English initially and ready for Urdu (RTL).
 */

export type Locale = "en" | "ur";

export const translations: Record<Locale, Record<string, string>> = {
  en: {
    appTitle: "Egg Distribution ERP",
    dashboard: "Dashboard",
    salesBilling: "Sales & Billing",
    salesHistory: "Sales History",
    customers: "Shops / Customers",
    customerPayments: "Customer Payments",
    customerLedgers: "Customer Ledgers",
    purchases: "Purchases",
    suppliers: "Suppliers",
    supplierPayments: "Supplier Payments",
    inventory: "Inventory / Stock",
    stockAdjustments: "Stock Adjustments",
    returnsDamages: "Returns & Damages",
    expenses: "Expenses",
    reports: "Reports",
    settings: "Settings",
    newSale: "New Sale",
    newPurchase: "New Purchase",
    receivePayment: "Receive Payment",
    addShop: "Add Shop",
    addStock: "Add Stock",
    addExpense: "Add Expense",
    thankYouFooter: "Thank you for your business!",
  },
  ur: {
    appTitle: "انڈوں کی تقسیم اور سیل پوائنٹ سسٹم",
    dashboard: "ڈیش بورڈ",
    salesBilling: "سیلز اور بلنگ",
    salesHistory: "سیلز ہسٹری",
    customers: "دکانیں / گاہک",
    customerPayments: "گاہکوں کی ادائیگیاں",
    customerLedgers: "گاہک کھاتہ",
    purchases: "خریداری",
    suppliers: "سپلائرز",
    supplierPayments: "سپلائر ادائیگیاں",
    inventory: "اسٹاک / انوینٹری",
    stockAdjustments: "اسٹاک ایڈجسٹمنٹ",
    returnsDamages: "واپسی اور ٹوٹے انڈے",
    expenses: "اخراجات",
    reports: "رپورٹس",
    settings: "سیٹنگز",
    newSale: "نیا بل",
    newPurchase: "نئی خریداری",
    receivePayment: "وصولی درج کریں",
    addShop: "نئی دکان شامل کریں",
    addStock: "اسٹاک شامل کریں",
    addExpense: "خرچ درج کریں",
    thankYouFooter: "آپ کے کاروبار کا شکریہ!",
  },
};

export function t(key: string, locale: Locale = "en"): string {
  return translations[locale]?.[key] || translations.en[key] || key;
}

export function isRTL(locale: Locale): boolean {
  return locale === "ur";
}
