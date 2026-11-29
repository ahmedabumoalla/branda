"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import { ARAB_ACCOUNT_CURRENCIES, currencyText, type AccountCurrency } from "@/lib/currency/account-currency";
import { formatSar } from "@/lib/format";

const BrandCurrencyContext = createContext<AccountCurrency>(ARAB_ACCOUNT_CURRENCIES.SA);

/** The server reads the currency from the brand’s registered country and hands it down once per page. */
export function BrandCurrencyProvider({ currency, children }: { currency: AccountCurrency; children: ReactNode }) {
  return <BrandCurrencyContext.Provider value={currency}>{children}</BrandCurrencyContext.Provider>;
}

/** The brand’s currency; the Saudi riyal where no provider is above, so existing pages read as before. */
export function useBrandCurrency() {
  return useContext(BrandCurrencyContext);
}

/** The same swap as an element, for pages rendered on the server: <CurrencyText>ر.س</CurrencyText>. */
export function CurrencyText({ children }: { children: string }) {
  return <>{currencyText(children, useContext(BrandCurrencyContext))}</>;
}

/** Wrap interface copy that names the riyal: it reads in the brand’s own currency and stays as written for Saudi brands. */
export function useCurrencyText() {
  const currency = useContext(BrandCurrencyContext);
  return useCallback((text: string) => currencyText(text, currency), [currency]);
}

/** formatSar for the brand on screen: the same number, followed by the brand's own currency. */
export function useBrandMoney() {
  const currency = useContext(BrandCurrencyContext);
  return useCallback((value: number) => currencyText(formatSar(value), currency), [currency]);
}
