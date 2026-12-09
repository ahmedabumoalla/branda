// Browser-side Excel export for Aldeem tables: right-to-left sheet with the brand and title above a bold header,
// numbers kept as numbers. exceljs loads only when the button is pressed, so pages that never export never download it.
// The full report form (period, filters, totals, print) lives in ./aldeem-report
import { downloadAldeemReport } from "./aldeem-report";

export type SheetCell = string | number | null | undefined;

export async function downloadAldeemSheet(fileName: string, title: string, columns: string[], rows: SheetCell[][]) {
  await downloadAldeemReport({
    fileName, title, rows,
    // A column whose filled cells are all numbers keeps them as numbers; any other column stays text as before
    columns: columns.map((label, index) => {
      const filled = rows.map(row => row[index]).filter(value => value !== null && value !== undefined && value !== "");
      return { label, kind: filled.length && filled.every(value => typeof value === "number") ? "number" : "text" };
    }),
  });
}
