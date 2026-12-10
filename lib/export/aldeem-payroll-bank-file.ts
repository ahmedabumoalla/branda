// Aldeem payroll run bank file: the approved payslips of a run as a salary transfer sheet in the layout Saudi banks and the
// wage protection service (Mudad) take, with a summary sheet and a notes sheet. The rows come from the database function
// aldeem_payroll_bank_file, which checks the payroll page's «تحصيل وسداد» tick and computes the amounts as posted to the journal.
// This module has no server or browser imports: the page builds the workbook in the browser and the rehearsal script in Node
import type ExcelJSNamespace from "exceljs";

export type PayrollBankRow = {
  payslipId: string; number: number; status: string; included: boolean; employeeId: string; code: string; name: string;
  idType: string; officialId: string; iban: string; currency: string; basic: number; housing: number; other: number; deductions: number; net: number;
};
export type PayrollBankData = {
  brand: string;
  run: { id: string; number: number; name: string; code: string | null; status: string; from: string; to: string; postingDate: string | null };
  rows: PayrollBankRow[];
};
export type PayrollBankIssue = { employeeId: string; code: string; name: string; message: string; blocking: boolean };

// The bank identifier in a Saudi IBAN (its fifth and sixth characters) with the bank's name and SWIFT code
// Every SWIFT code below was checked on 2026-12-09 against public sources and is written only where a source confirms it
//   [ANB] Arab National Bank, a SAMA licensed bank, "Local Banks BICs" table with clearing codes in its bulk payment API guide
//         https://connect.anb.com.sa/apis/api/bulk-payment
//   [GLEIF] the BIC to LEI mapping that GLEIF publishes with SWIFT, queried as https://api.gleif.org/api/v1/lei-records?filter[bic]=<BIC>XXX
// The bank code to bank pairing follows the ANB table. Codes 40 (Samba, merged into the Saudi National Bank in 2021) and 50 (Alawwal,
// merged into SABB in 2019) appear in neither source, so their SWIFT cell stays empty rather than guessed
export const saudiBanks: Record<string, { ar: string; en: string; bic: string }> = {
  "05": { ar: "مصرف الإنماء", en: "Alinma Bank", bic: "INMASARI" }, // ANB 05, GLEIF Alinma Bank
  "10": { ar: "البنك الأهلي السعودي", en: "Saudi National Bank", bic: "NCBKSAJE" }, // ANB 10, GLEIF The Saudi National Bank
  "15": { ar: "بنك البلاد", en: "Bank Albilad", bic: "ALBISARI" }, // ANB 15, GLEIF Albilad Bank
  "20": { ar: "بنك الرياض", en: "Riyad Bank", bic: "RIBLSARI" }, // ANB 20, GLEIF Riyad Bank
  "30": { ar: "البنك العربي الوطني", en: "Arab National Bank", bic: "ARNBSARI" }, // ANB 30, GLEIF Arab national bank
  "36": { ar: "بنك دال ثلاثمائة وستون", en: "D360 Bank", bic: "DBAKSARI" }, // ANB 36, GLEIF d360 Bank
  "40": { ar: "مجموعة سامبا المالية", en: "Samba Financial Group", bic: "" }, // in neither ANB nor GLEIF: left empty
  "45": { ar: "البنك السعودي الأول", en: "Saudi Awwal Bank (SAB)", bic: "SABBSARI" }, // ANB 45, GLEIF Saudi Awwal Bank
  "50": { ar: "البنك الأول", en: "Alawwal Bank", bic: "" }, // in neither ANB nor GLEIF: left empty
  "55": { ar: "البنك السعودي الفرنسي", en: "Banque Saudi Fransi", bic: "BSFRSARI" }, // GLEIF Banque Saudi Fransi, LEI 558600N07EDF4ATYR106
  "60": { ar: "بنك الجزيرة", en: "Bank AlJazira", bic: "BJAZSAJE" }, // ANB 60, GLEIF AlJazira Bank
  "65": { ar: "البنك السعودي للاستثمار", en: "Saudi Investment Bank", bic: "SIBCSARI" }, // ANB 65, GLEIF The Saudi Investment Bank
  "71": { ar: "بنك البحرين الوطني", en: "National Bank of Bahrain", bic: "NBOBSARI" }, // ANB 71, GLEIF National Bank of Bahrain branch
  "72": { ar: "بنك قطر الوطني", en: "Qatar National Bank", bic: "QNBASARI" }, // ANB 72, GLEIF Qatar National Bank
  "73": { ar: "بنك أبوظبي الأول", en: "First Abu Dhabi Bank", bic: "FABMSARI" }, // ANB 73, GLEIF First Abu Dhabi Bank Saudi Arabia Branch
  "75": { ar: "بنك الكويت الوطني", en: "National Bank of Kuwait", bic: "NBOKSAJE" }, // ANB 75, GLEIF National Bank of Kuwait
  "76": { ar: "بنك مسقط", en: "Bank Muscat", bic: "BMUSSARI" }, // ANB 76, GLEIF Bank Muscat
  "78": { ar: "بنك إس تي سي", en: "STC Bank", bic: "STCJSARI" }, // ANB 78, GLEIF STC Bank
  "79": { ar: "بنك العراق الوطني", en: "National Bank of Iraq", bic: "NBIQSARI" }, // ANB 79, GLEIF National Bank of Iraq branch
  "80": { ar: "مصرف الراجحي", en: "Al Rajhi Bank", bic: "RJHISARI" }, // ANB 80, GLEIF Al Rajhi Bank
  "81": { ar: "دويتشه بنك", en: "Deutsche Bank", bic: "DEUTSARI" }, // ANB 81, GLEIF Deutsche Bank AG Riyadh Branch
  "82": { ar: "البنك الوطني الباكستاني", en: "National Bank of Pakistan", bic: "NBPASARI" }, // GLEIF National Bank of Pakistan, LEI 558600ZCXHMK0GWNY556
  "84": { ar: "بنك زراعات التركي", en: "Ziraat Bankasi", bic: "TCZBSARI" }, // ANB 84, no GLEIF mapping
  "85": { ar: "بي إن بي باريبا", en: "BNP Paribas", bic: "BNPASARI" }, // ANB 85, GLEIF BNP Paribas international branch
  "86": { ar: "جي بي مورغان تشيس", en: "JPMorgan Chase Bank", bic: "CHASSARI" }, // ANB 86, GLEIF JPMorgan Chase Bank branch
  "88": { ar: "بنك إم يو إف جي", en: "MUFG Bank", bic: "BOTKSARI" }, // ANB 88, GLEIF MUFG Bank Riyadh Branch
  "90": { ar: "بنك الخليج الدولي", en: "Gulf International Bank", bic: "GULFSARI" }, // ANB 90, GLEIF Gulf International Bank-Saudi Arabia
  "91": { ar: "بنك ستاندرد تشارترد", en: "Standard Chartered Bank", bic: "SCBLSAR2" }, // ANB 91, GLEIF Standard Chartered Bank branch
  "92": { ar: "بنك صحار الدولي", en: "Sohar International Bank", bic: "BSHRSARI" }, // ANB 92, GLEIF Sohar International Bank
  "93": { ar: "بنك فيجن", en: "Vision Bank", bic: "VIIOSARI" }, // ANB 93, GLEIF Vision Bank
  "95": { ar: "بنك الإمارات دبي الوطني", en: "Emirates NBD", bic: "EBILSARI" }, // ANB 95, GLEIF Branch of Emirates NBD
};

// A Saudi IBAN is SA, two check digits and 20 more digits, and passes the ISO 13616 mod-97 check
export function saudiIbanValid(iban: string) {
  if (!/^SA\d{22}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const payrollBankMonth = (data: PayrollBankData) => String(data.run.to || data.run.from).slice(0, 7);

export function preparePayrollBankFile(data: PayrollBankData) {
  const issues: PayrollBankIssue[] = [];
  const rows = data.rows.filter(row => {
    const flag = (message: string, blocking = true) => issues.push({ employeeId: row.employeeId, code: row.code, name: row.name, message, blocking });
    if (!row.included) { flag("القسيمة غير معتمدة ولن تدخل ملف البنك", false); return false; }
    if (!row.iban) flag("رقم الآيبان غير مسجل في ملف الموظف");
    else if (!saudiIbanValid(row.iban)) flag("رقم الآيبان غير صحيح");
    else if (!saudiBanks[row.iban.slice(4, 6)]) flag("رمز البنك في الآيبان غير معروف");
    else if (!saudiBanks[row.iban.slice(4, 6)].bic) flag("رمز السويفت لهذا البنك غير موثق وترك فارغا في الملف وتأكد من الآيبان مع الموظف", false);
    const id = row.officialId.replace(/\s/g, "");
    if (!id) flag("رقم الهوية أو الإقامة غير مسجل في ملف الموظف");
    else if (!/^[12]\d{9}$/.test(id)) flag("رقم الهوية أو الإقامة يجب أن يكون 10 أرقام يبدأ بـ 1 أو 2");
    else if ((row.idType === "national_id" && id[0] !== "1") || (row.idType === "iqama" && id[0] !== "2")) flag("رقم الإثبات لا يطابق نوعه في ملف الموظف");
    if (round2(row.basic + row.housing + row.other - row.deductions) !== round2(row.net)) flag("مكونات الراتب لا تطابق صافي القسيمة");
    if (round2(row.net) <= 0) flag("صافي الراتب صفر أو أقل");
    return true;
  });
  if (!rows.length) issues.push({ employeeId: "", code: "", name: "", message: "لا توجد قسائم معتمدة في هذا المسير", blocking: true });
  const sum = (key: "basic" | "housing" | "other" | "deductions" | "net") => round2(rows.reduce((total, row) => total + Number(row[key]), 0));
  return {
    rows, issues, blocking: issues.some(issue => issue.blocking),
    totals: { employees: rows.length, basic: sum("basic"), housing: sum("housing"), other: sum("other"), deductions: sum("deductions"), net: sum("net") },
  };
}

// Arabic header, then the column code the bank's upload template uses
export const payrollBankColumns = [
  ["م", "SEQ"], ["رقم الموظف", "EMPLOYEE_NUMBER"], ["اسم الموظف", "EMPLOYEE_NAME"], ["نوع الإثبات", "ID_TYPE"], ["رقم الهوية أو الإقامة", "NATIONAL_ID"],
  ["رمز البنك", "BANK_CODE"], ["رمز السويفت", "BIC"], ["اسم البنك", "BANK_NAME"], ["رقم الآيبان", "IBAN"],
  ["الراتب الأساسي", "BASIC_SALARY"], ["بدل السكن", "HOUSING_ALLOWANCE"], ["بدلات أخرى", "OTHER_EARNINGS"], ["الاستقطاعات", "DEDUCTIONS"], ["صافي الراتب", "NET_SALARY"],
  ["العملة", "CURRENCY"], ["مرجع الدفع", "PAYMENT_REFERENCE"], ["وصف الدفع", "PAYMENT_DESCRIPTION"], ["شهر الراتب", "SALARY_MONTH"],
] as const;
const textColumns = new Set([2, 5, 6, 7, 9, 16, 17, 18]);
const moneyColumns = new Set([10, 11, 12, 13, 14]);
const idTypes: Record<string, string> = { national_id: "هوية وطنية", iqama: "إقامة", passport: "جواز سفر" };

export function payrollBankFileName(data: PayrollBankData) {
  return `payroll-bank-run-${data.run.number}-${payrollBankMonth(data)}`;
}

export function buildPayrollBankWorkbook(ExcelJS: typeof ExcelJSNamespace, data: PayrollBankData) {
  const prepared = preparePayrollBankFile(data), month = payrollBankMonth(data);
  const book = new ExcelJS.Workbook();
  book.creator = "Branda";
  book.created = new Date();
  const head = (row: ExcelJSNamespace.Row, fill: string, color = "FFFFFFFF") => row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: color } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });

  const sheet = book.addWorksheet("ملف البنك", { views: [{ rightToLeft: true, state: "frozen", ySplit: 2 }] });
  head(sheet.addRow(payrollBankColumns.map(([ar]) => ar)), "FF5B235F");
  head(sheet.addRow(payrollBankColumns.map(([, code]) => code)), "FFEEE5D1", "FF28231B");
  prepared.rows.forEach((row, index) => {
    const bankCode = row.iban.slice(4, 6), bank = saudiBanks[bankCode];
    sheet.addRow([index + 1, row.code, row.name, idTypes[row.idType] ?? "", row.officialId.replace(/\s/g, ""), bankCode, bank?.bic ?? "", bank?.ar ?? "", row.iban,
      round2(row.basic), round2(row.housing), round2(row.other), round2(row.deductions), round2(row.net),
      "SAR", `PR${data.run.number}-${row.number}`, `SALARY ${month}`, month]);
  });
  sheet.columns.forEach((column, index) => {
    const position = index + 1;
    column.width = [6, 14, 30, 13, 16, 10, 13, 24, 30, 15, 15, 15, 15, 15, 9, 18, 18, 12][index] ?? 14;
    if (textColumns.has(position)) column.numFmt = "@";
    if (moneyColumns.has(position)) column.numFmt = "#,##0.00";
  });
  sheet.eachRow((row, rowNumber) => { if (rowNumber > 2) textColumns.forEach(position => { const cell = row.getCell(position); cell.value = String(cell.value ?? ""); }); });

  const summary = book.addWorksheet("الملخص", { views: [{ rightToLeft: true }] });
  head(summary.addRow(["البيان", "القيمة"]), "FF5B235F");
  const line = (label: string, value: string | number, money = false) => { const row = summary.addRow([label, value]); if (money) row.getCell(2).numFmt = "#,##0.00"; };
  line("المنشأة", data.brand);
  line("رقم المسير", data.run.number);
  line("اسم المسير", data.run.name);
  line("الفترة", `${data.run.from} إلى ${data.run.to}`);
  line("تاريخ الترحيل", data.run.postingDate ?? "");
  line("شهر الراتب", month);
  line("عدد الموظفين في الملف", prepared.totals.employees);
  line("إجمالي الرواتب الأساسية", prepared.totals.basic, true);
  line("إجمالي بدل السكن", prepared.totals.housing, true);
  line("إجمالي البدلات الأخرى", prepared.totals.other, true);
  line("إجمالي الاستقطاعات", prepared.totals.deductions, true);
  line("إجمالي صافي الرواتب المحولة", prepared.totals.net, true);
  line("العملة", "SAR");
  line("قسائم خارج الملف", data.rows.length - prepared.rows.length);
  // Riyadh time, as the run dates and the bank read it
  line("تاريخ إنشاء الملف", new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).replace(", ", " "));
  summary.getColumn(1).width = 30;
  summary.getColumn(2).width = 34;

  const notes = book.addWorksheet("الملاحظات", { views: [{ rightToLeft: true }] });
  head(notes.addRow(["رقم الموظف", "اسم الموظف", "الملاحظة", "تمنع التحويل"]), "FF5B235F");
  for (const issue of prepared.issues) notes.addRow([issue.code, issue.name, issue.message, issue.blocking ? "نعم" : "لا"]);
  if (!prepared.issues.length) notes.addRow(["", "", "لا توجد ملاحظات", ""]);
  [14, 30, 48, 14].forEach((width, index) => { notes.getColumn(index + 1).width = width; });
  return { book, prepared };
}
