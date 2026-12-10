"use client";
import { useEffect, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { downloadAldeemReport, loadAldeemReportBrand, openAldeemPrintWindow, printAldeemReport, type AldeemReport } from "@/lib/export/aldeem-report";
import s from "./report-export.module.css";

type Build = () => AldeemReport | null | Promise<AldeemReport | null>;

/**
 * «تحميل Excel» and «طباعة / PDF» of an Aldeem report. The report is built when a button is pressed, from the rows the
 * screen loaded for the viewer (or the same reader with the same filters), so it never carries more than the screen
 * shows. A build that needs the network (all pages of a register) is awaited before the print window opens
 */
export function AldeemReportExport({ build, disabled, print = true, excel = true, end, className }: { build: Build; disabled?: boolean; print?: boolean; excel?: boolean; end?: boolean; className?: string }) {
  const [busy, setBusy] = useState<"" | "excel" | "print">("");
  const [error, setError] = useState("");
  // The registered account name heads every report: read once per page, before any button is pressed
  useEffect(() => { void loadAldeemReportBrand(); }, []);
  async function run(kind: "excel" | "print") {
    if (busy) return;
    setError("");
    // A synchronous build keeps the print window inside the click, so the browser does not block it
    let immediate: ReturnType<Build>;
    try { immediate = build(); } catch { setError(kind === "excel" ? "تعذر تجهيز ملف Excel" : "تعذر تجهيز التقرير للطباعة"); return; }
    if (kind === "print" && !(immediate instanceof Promise)) {
      if (!immediate) return;
      if (!printAldeemReport(immediate)) setError("اسمح للمتصفح بفتح النوافذ المنبثقة لطباعة التقرير");
      return;
    }
    // A report read from the network opens its print window now and fills it when the rows arrive
    const view = kind === "print" ? openAldeemPrintWindow() : null;
    if (kind === "print" && !view) { setError("اسمح للمتصفح بفتح النوافذ المنبثقة لطباعة التقرير"); return; }
    setBusy(kind);
    try {
      const [report] = await Promise.all([immediate, loadAldeemReportBrand()]);
      if (!report) { view?.close(); return; }
      if (kind === "excel") await downloadAldeemReport(report);
      else if (!printAldeemReport(report, view)) setError("اسمح للمتصفح بفتح النوافذ المنبثقة لطباعة التقرير");
    } catch (cause) {
      view?.close();
      setError(cause instanceof Error && cause.message ? cause.message : kind === "excel" ? "تعذر تجهيز ملف Excel" : "تعذر تجهيز التقرير للطباعة");
    } finally { setBusy(""); }
  }
  return <div className={[s.bar, className ?? ""].join(" ")} data-end={end || undefined} data-no-help>
    {excel && <button type="button" className={s.button} disabled={disabled || !!busy} aria-busy={busy === "excel"} onClick={() => void run("excel")}><FileSpreadsheet aria-hidden="true" />{busy === "excel" ? "جار التجهيز" : "تحميل Excel"}</button>}
    {print && <button type="button" className={s.button} disabled={disabled || !!busy} aria-busy={busy === "print"} onClick={() => void run("print")}><Printer aria-hidden="true" />{busy === "print" ? "جار التجهيز" : "طباعة / PDF"}</button>}
    {error && <p className={s.error} role="alert">{error}</p>}
  </div>;
}
