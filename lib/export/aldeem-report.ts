// Browser-side report export for the Aldeem account: one Excel workbook and one printable page built from the rows the
// screen already loaded for the viewer, so a download never carries more than the screen shows. exceljs loads only
// when the button is pressed
export type ReportCell = string | number | boolean | null | undefined;
/** text: as is; number/quantity: plain numbers; money: two decimals; date: a day; datetime: a day and a time */
export type ReportKind = "text" | "number" | "quantity" | "money" | "date" | "datetime";
export type ReportColumn = { label: string; kind?: ReportKind; total?: boolean };
export type AldeemReport = {
  title: string;
  /** File name without the extension; the title and the export day are used when absent */
  fileName?: string;
  /** The period on screen, e.g. from periodLabel(from, to) */
  period?: string | null;
  /** The filters on screen, each as «label: value»; empty ones are dropped */
  filters?: (string | null | undefined | false)[];
  columns: (ReportColumn | string)[];
  rows: ReportCell[][];
  /** Label of the totals row, shown when a column is marked total */
  totalLabel?: string;
  /** Extra lines under the table, e.g. a closing balance */
  notes?: (string | null | undefined | false)[];
  /** Override of the brand line */
  brand?: string;
};

/** Fallback brand line, the account's registered name; the pages register the name read from the account record */
export const ALDEEM_BRAND = "سلسلة خيال الديم للحلويات";
let registeredBrand: string | null = null;
/** The account's registered name (cafes.name), set once by the page that opens the Aldeem dashboard, cashier or portal */
export function registerAldeemReportBrand(name: string | null | undefined) {
  const value = name?.trim();
  if (value) registeredBrand = value.slice(0, 120);
}
let brandRequest: Promise<void> | null = null;
/** Reads the registered name from the account record once per page; every export awaits it before building its header */
export function loadAldeemReportBrand() {
  if (registeredBrand || typeof window === "undefined") return Promise.resolve();
  brandRequest ??= import("@/app/actions/aldeem-report-brand").then(module => module.readAldeemReportBrandAction()).then(registerAldeemReportBrand, () => { brandRequest = null; });
  // A busy server must not hold the export: after a few seconds the file is built with the account's known name
  return Promise.race([brandRequest, new Promise<void>(resolve => setTimeout(resolve, 6000))]);
}
/** The brand line of every Aldeem report: the registered account name, whatever a screen passed */
export const aldeemReportBrand = (report?: Pick<AldeemReport, "brand">) => registeredBrand || report?.brand?.trim() || ALDEEM_BRAND;
const ZONE = "Asia/Riyadh";
const locale = "ar-SA-u-nu-latn-ca-gregory";
const clean = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const columnsOf = (report: AldeemReport): ReportColumn[] => report.columns.map(column => typeof column === "string" ? { label: column } : column);
const numeric = (kind: ReportKind | undefined) => kind === "number" || kind === "quantity" || kind === "money";

/** The Riyadh calendar day of a moment, as YYYY-MM-DD */
export function riyadhDay(value: Date | string | number = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(value));
}

/** «من … إلى …» of a date range on screen; «كل الفترات» when open on both ends */
export function periodLabel(from?: string | null, to?: string | null) {
  const show = (value: string) => formatDay(value);
  if (from && to) return from === to ? show(from) : `من ${show(from)} إلى ${show(to)}`;
  if (from) return `من ${show(from)}`;
  if (to) return `حتى ${show(to)}`;
  return "كل الفترات";
}

const dayOnly = /^\d{4}-\d{2}-\d{2}$/;
function formatDay(value: string) {
  const date = dayOnly.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { timeZone: dayOnly.test(value) ? "UTC" : ZONE, day: "numeric", month: "short", year: "numeric" }).format(date);
}
function formatDayTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { timeZone: ZONE, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

/** A cell as a number, or null when it is empty or not a number */
function toNumber(value: ReportCell) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return null;
  const parsed = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * A date cell as the wall-clock time of Riyadh stored as UTC, so Excel (which has no time zones) shows the same day
 * and time the screen shows. Null when the value is not a date
 */
function toExcelDate(value: ReportCell, withTime: boolean) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const text = String(value);
  if (dayOnly.test(text)) return new Date(`${text}T00:00:00Z`);
  const date = new Date(typeof value === "number" ? value : text);
  if (Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).map(part => [part.type, part.value]));
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day, withTime ? +parts.hour : 0, withTime ? +parts.minute : 0));
}

/** The totals of the columns marked total, over the rows given */
export function reportTotals(report: AldeemReport) {
  const columns = columnsOf(report);
  return columns.map((column, index) => column.total ? Math.round(report.rows.reduce((sum, row) => sum + (toNumber(row[index]) ?? 0), 0) * 1000) / 1000 : null);
}

const safeName = (value: string) => value.replace(/[\\/:*?"<>|#\u0000-\u001F]/g, "-").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 120);
const fileNameOf = (report: AldeemReport) => safeName(report.fileName || `${report.title}-${riyadhDay()}`);
const headerLines = (report: AldeemReport) => [
  report.period ? `الفترة: ${report.period}` : null,
  ...(report.filters ?? []).filter((line): line is string => !!line),
  `تاريخ الاستخراج: ${formatDayTime(new Date().toISOString())}`,
].filter((line): line is string => !!line);

/** Builds the workbook of a report; exported for the node checks */
export async function buildAldeemReportBook(report: AldeemReport) {
  const { default: ExcelJS } = await import("exceljs");
  const columns = columnsOf(report);
  const width = Math.max(columns.length, 1);
  const book = new ExcelJS.Workbook();
  book.creator = "Branda";
  book.created = new Date();
  // Excel and LibreOffice recompute the totals row when the file opens, whatever cached value it carries
  book.calcProperties = { ...book.calcProperties, fullCalcOnLoad: true };
  const sheet = book.addWorksheet(clean(report.title).replace(/[\\/?*[\]:]/g, "-").slice(0, 31) || "التقرير", { views: [{ rightToLeft: true }] });
  const title = (text: string, size: number, bold: boolean) => {
    const row = sheet.addRow([clean(text)]);
    if (width > 1) sheet.mergeCells(row.number, 1, row.number, width);
    row.getCell(1).font = { bold, size, color: { argb: bold ? "FF5B235F" : "FF5F4A63" } };
    row.getCell(1).alignment = { horizontal: "right", vertical: "middle" };
  };
  title(aldeemReportBrand(report), 15, true);
  title(report.title, 13, true);
  for (const line of headerLines(report)) title(line, 10, false);
  sheet.addRow([]);
  const head = sheet.addRow(columns.map(column => column.label));
  head.eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF5B235F" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: head.number }];
  const first = head.number + 1;
  for (const source of report.rows) {
    const row = sheet.addRow(columns.map((column, index) => {
      const value = source[index];
      if (numeric(column.kind)) return toNumber(value) ?? (value === null || value === undefined ? "" : String(value));
      if (column.kind === "date" || column.kind === "datetime") return toExcelDate(value, column.kind === "datetime") ?? (value === null || value === undefined ? "" : String(value));
      if (value === null || value === undefined) return "";
      if (typeof value === "boolean") return value ? "نعم" : "لا";
      return typeof value === "string" ? clean(value) : value;
    }));
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1);
      if (column.kind === "money") cell.numFmt = "#,##0.00";
      else if (column.kind === "quantity") cell.numFmt = "#,##0.###;-#,##0.###;0";
      else if (column.kind === "date") cell.numFmt = "yyyy-mm-dd";
      else if (column.kind === "datetime") cell.numFmt = "yyyy-mm-dd hh:mm";
    });
  }
  const last = sheet.rowCount;
  const totals = reportTotals(report);
  if (columns.some(column => column.total) && report.rows.length) {
    const labelAt = columns.findIndex(column => !column.total);
    const values = columns.map((column, index) => {
      if (!column.total) return index === labelAt ? report.totalLabel ?? "الإجمالي" : "";
      const letter = sheet.getColumn(index + 1).letter;
      return { formula: `SUM(${letter}${first}:${letter}${last})`, result: totals[index] ?? 0 };
    });
    const row = sheet.addRow(values);
    row.eachCell({ includeEmpty: true }, (cell, index) => {
      cell.font = { bold: true, color: { argb: "FF442B4E" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE9F1" } };
      cell.border = { top: { style: "thin", color: { argb: "FF5B235F" } } };
      const kind = columns[index - 1]?.kind;
      if (kind === "money") cell.numFmt = "#,##0.00";
      else if (kind === "quantity") cell.numFmt = "#,##0.###;-#,##0.###;0";
    });
  }
  for (const note of report.notes ?? []) if (note) { const row = sheet.addRow([clean(note)]); if (width > 1) sheet.mergeCells(row.number, 1, row.number, width); row.getCell(1).font = { italic: true, color: { argb: "FF5F4A63" } }; }
  if (report.rows.length) sheet.autoFilter = { from: { row: head.number, column: 1 }, to: { row: last, column: width } };
  columns.forEach((column, index) => {
    const longest = Math.max(column.label.length, ...report.rows.slice(0, 500).map(row => {
      const value = row[index];
      return column.kind === "money" ? 14 : column.kind === "date" ? 12 : column.kind === "datetime" ? 17 : String(value ?? "").length;
    }));
    sheet.getColumn(index + 1).width = Math.min(48, Math.max(10, longest + 3));
  });
  sheet.pageSetup = { orientation: columns.length > 7 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  return book;
}

export async function downloadAldeemReport(report: AldeemReport) {
  await loadAldeemReportBrand();
  const book = await buildAldeemReportBook(report);
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileNameOf(report)}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
const moneyText = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numberText = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
function printCell(value: ReportCell, kind: ReportKind | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "نعم" : "لا";
  if (numeric(kind)) { const number = toNumber(value); return number === null ? String(value) : kind === "money" ? moneyText.format(number) : numberText.format(number); }
  if (kind === "date") return formatDay(String(value));
  if (kind === "datetime") return formatDayTime(String(value));
  return String(value);
}

/** The printable page of a report; exported for the node checks */
export function aldeemReportHtml(report: AldeemReport) {
  const columns = columnsOf(report);
  const totals = reportTotals(report);
  const hasTotals = columns.some(column => column.total) && report.rows.length > 0;
  const labelAt = columns.findIndex(column => !column.total);
  const cellClass = (kind: ReportKind | undefined) => numeric(kind) ? ' class="n"' : "";
  // The Aldeem fonts from the site the page was opened from (the print window has no address of its own)
  const origin = typeof window !== "undefined" && /^https?:/.test(window.location.origin) ? window.location.origin : "";
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(`${report.title} - ${aldeemReportBrand(report)}`)}</title><style>
@page{size:A4 ${columns.length > 7 ? "landscape" : "portrait"};margin:12mm}
@font-face{font-family:Aldeem;src:url(${origin}/fonts/bistro-sans-regular-ar.woff2) format("woff2");font-weight:400}
@font-face{font-family:Aldeem;src:url(${origin}/fonts/bistro-sans-semibold-ar.woff2) format("woff2");font-weight:600 900}
@font-face{font-family:AldeemDisplay;src:url(${origin}/fonts/fawasel/Doran-ExtraBold.woff2) format("woff2");font-weight:800}
*{box-sizing:border-box}body{margin:0;padding:22px;font-family:Aldeem,Tajawal,"Segoe UI",Tahoma,system-ui,sans-serif;color:#442b4e;background:#fff}
.wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;padding-bottom:12px;margin-bottom:14px;border-bottom:3px solid #5b235f}
.brand{font-size:13px;font-weight:700;color:#a43a6a}h1{margin:2px 0 0;font-size:20px;color:#5b235f;font-family:AldeemDisplay,Aldeem,sans-serif;font-weight:800}
.meta{display:grid;gap:2px;font-size:11px;color:#766379;text-align:left}
table{width:100%;border-collapse:collapse;font-size:11.5px}th,td{padding:6px 8px;border:1px solid #eadde7;text-align:right;vertical-align:top}
thead th{background:#5b235f;color:#fff;font-weight:700}tbody tr:nth-child(even){background:#fff9fc}
td.n,th.n{text-align:left;font-variant-numeric:tabular-nums;white-space:nowrap;direction:ltr}
tfoot td{background:#fbe9f1;font-weight:700;border-top:2px solid #5b235f}
.empty{padding:28px;text-align:center;color:#766379}.notes{margin-top:12px;font-size:11px;color:#5f4a63}
thead{display:table-header-group}tr{break-inside:avoid}
@media (max-width:640px){body{padding:14px}header{flex-direction:column;align-items:stretch}.meta{text-align:right}}
@media print{body{padding:0}.wrap{overflow:visible}}
</style></head><body>
<header><div><div class="brand">${escapeHtml(aldeemReportBrand(report))}</div><h1>${escapeHtml(report.title)}</h1></div><div class="meta">${headerLines(report).map(line => `<span>${escapeHtml(line)}</span>`).join("")}<span>عدد السجلات: ${numberText.format(report.rows.length)}</span></div></header>
${report.rows.length ? `<div class="wrap"><table><thead><tr>${columns.map(column => `<th${cellClass(column.kind)}>${escapeHtml(column.label)}</th>`).join("")}</tr></thead>
<tbody>${report.rows.map(row => `<tr>${columns.map((column, index) => `<td${cellClass(column.kind)}>${escapeHtml(printCell(row[index], column.kind))}</td>`).join("")}</tr>`).join("")}</tbody>
${hasTotals ? `<tfoot><tr>${columns.map((column, index) => `<td${cellClass(column.kind)}>${column.total ? escapeHtml(printCell(totals[index], column.kind === "money" ? "money" : "number")) : index === labelAt ? escapeHtml(report.totalLabel ?? "الإجمالي") : ""}</td>`).join("")}</tr></tfoot>` : ""}</table></div>` : `<p class="empty">لا توجد سجلات مطابقة</p>`}
${(report.notes ?? []).filter(Boolean).map(note => `<p class="notes">${escapeHtml(String(note))}</p>`).join("")}
<script>window.onload=function(){setTimeout(function(){window.print()},150)}</script></body></html>`;
}

/** Opens the printable page, from which the browser prints or saves a PDF; false when the browser blocked the window */
export function printAldeemReport(report: AldeemReport, opened?: Window | null) {
  const view = opened ?? window.open("", "_blank", "width=1100,height=760");
  if (!view || view.closed) return false;
  view.document.open();
  view.document.write(aldeemReportHtml(report));
  view.document.close();
  return true;
}

/** A print window opened inside the click while a report that needs the network is prepared */
export function openAldeemPrintWindow() {
  const view = window.open("", "_blank", "width=1100,height=760");
  if (!view) return null;
  view.document.open();
  view.document.write('<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>جار تجهيز التقرير</title></head><body style="font-family:Tahoma,sans-serif;color:#5b235f;padding:40px;text-align:center">جار تجهيز التقرير</body></html>');
  view.document.close();
  return view;
}

/**
 * Reads every page of a paged register with the same reader the screen uses (so the database applies the same rights
 * and filters), up to a ceiling that keeps the browser responsive
 */
export async function collectPages<T>(read: (offset: number) => Promise<{ rows: T[]; more: boolean }>, ceiling = 5000) {
  const rows: T[] = [];
  for (let guard = 0; guard < 200; guard++) {
    const page = await read(rows.length);
    rows.push(...page.rows);
    if (!page.more || !page.rows.length || rows.length >= ceiling) return { rows: rows.slice(0, ceiling), capped: page.more && rows.length >= ceiling };
  }
  return { rows, capped: true };
}
