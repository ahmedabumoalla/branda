# Account currency data

The mapping in `lib/currency/world-currencies.ts` follows the active tender territory entries in [Unicode CLDR supplemental currency data](https://github.com/unicode-org/cldr-json/blob/main/cldr-json/cldr-core/supplemental/currencyData.json) (CLDR 49) as of 2026-11-28. It covers the platform’s supported geographic numbering regions. Where more than one currency circulates, it uses the first current tender in CLDR, except that Lesotho uses the national loti. Existing Arabic account denominations are preserved, including ILS for Palestine.

Accounting minor units are from the [SIX ISO 4217 maintenance agency, List One](https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml), published 2026-09-17. Two decimal places are the default for currencies in this catalogue, with other precisions listed explicitly. Arabic names use the runtime’s localized currency names and explicit names for newer codes.

CLDR data is distributed under the [Unicode License](https://www.unicode.org/license.txt). The catalogue determines the display denomination. Existing amounts are never converted.
