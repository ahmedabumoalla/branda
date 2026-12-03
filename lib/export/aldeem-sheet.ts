// Browser-side Excel export for Aldeem tables: right-to-left sheet, bold header, numbers kept as numbers.
// exceljs loads only when the button is pressed, so pages that never export never download it
export type SheetCell = string | number | null | undefined;

const clean = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

export async function downloadAldeemSheet(fileName: string, title: string, columns: string[], rows: SheetCell[][]) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.creator = "Branda";
  book.created = new Date();
  const sheet = book.addWorksheet(title.slice(0, 31), { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
  sheet.addRow(columns).eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF5B235F" } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });
  for (const row of rows) sheet.addRow(row.map(value => typeof value === "string" ? clean(value) : value ?? ""));
  sheet.columns.forEach((column, index) => {
    const longest = Math.max(columns[index]?.length ?? 8, ...rows.map(row => String(row[index] ?? "").length));
    column.width = Math.min(48, Math.max(10, longest + 3));
  });
  const buffer = await book.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileName}.xlsx`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
