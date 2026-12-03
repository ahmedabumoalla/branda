export const counterTypes = ["مبيعات", "مرتجعات", "مبيعات ومرتجعات"] as const;

export const transactionOptions = {
  lostSales: "تشغيل المبيعات المفقودة",
  customerDisplay: "استخدام شاشة العميل",
  receipts: "مقبوضات",
  payments: "مدفوعات",
  exchangeVoucher: "سند صرف لاستبدال",
  cashReturns: "مرتجعات نقدية",
};

export const operatingOptions = {
  sellerCard: "دخول البائع بالكرت",
  deliveryCompanies: "استخدام شركات التوصيل",
  sellerAttendance: "تتبع دخول وخروج البائع",
  searchMainPackage: "اعتماد العبوة الرئيسية في البحث",
  customerSms: "كود التفعيل للعملاء SMS",
};

export function emptyCounter() {
  return {
    id: "", revision: 0, number: "", name: "", center: "", priceType: "", priceListId: "", sequence: "0",
    device: "", invoiceCount: "1", graceDays: "",
    preventBackdating: false, fiscalStart: "", fiscalEnd: "", type: "مبيعات",
    lostSales: false, customerDisplay: false, receipts: false, payments: false,
    exchangeVoucher: false, cashReturns: false, port: "1",
    salesMessage: "", returnMessage: "", welcomeMessage: "",
    invoicePrinter: "", barcodePrinter: "", settlementCopies: "", printMain: true,
    defaultSale: "", printSlips: false, sellerCard: false, deliveryCompanies: false,
    sellerAttendance: false, searchMainPackage: false, customerSms: false,
  };
}

export type Counter = ReturnType<typeof emptyCounter>;
export type CounterCenter = { id: string; name: string };
export const exampleCenter = { id: "sample-sharai", name: "مركز بيع فرع مكة - الشرائع" };

export function exampleCounter(): Counter {
  return {
    ...emptyCounter(), id: "example-701", revision: 1, number: "701",
    name: "كاونتر مكة - الشرائع", center: exampleCenter.id, device: "SERVER-GS",
    cashReturns: true, deliveryCompanies: true,
    salesMessage: "مكة الشرائع", welcomeMessage: "أهلاً بكم في حلويات الديم",
  };
}

export function counterNumber(value: string) {
  return value.trim().replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 1776)).replace(/^0+(?=\d)/, "");
}

export function validateCounter(row: Counter, centers: CounterCenter[]) {
  if (!/^\d{1,16}$/.test(counterNumber(row.number))) return "أدخل رقم كاونتر صالحًا";
  if (!row.name.trim()) return "أدخل اسم الكاونتر";
  if (!centers.some(center => center.id === row.center)) return "اختر مركز البيع";
  if (row.fiscalStart && row.fiscalEnd && row.fiscalEnd < row.fiscalStart) return "يجب أن ينتهي العام المالي في تاريخ البدء أو بعده";
  if (row.customerDisplay && !row.port.trim()) return "حدّد منفذ شاشة العميل";
  return "";
}

// Each device has its own register. Unique numbers and revisions are checked
// within one IndexedDB write transaction, including when two tabs are open.
export function openCounterBook(scope: string, demo: boolean): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("aldeem-counter-definitions-v1:" + scope, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("counters", { keyPath: "id" });
      store.createIndex("number", "number", { unique: true });
      if (demo) store.add(exampleCounter());
    };
    request.onerror = () => reject(new Error("تعذر فتح سجل الكاونترات على هذا الجهاز"));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export async function readCounters(db: IDBDatabase): Promise<Counter[]> {
  return new Promise((resolve, reject) => {
    const read = db.transaction("counters").objectStore("counters").getAll();
    read.onerror = () => reject(new Error("تعذرت قراءة الكاونترات"));
    read.onsuccess = () => resolve((read.result as Counter[]).sort((a, b) => a.number.localeCompare(b.number, "en", {numeric: true})));
  });
}

export function changeCounter(db: IDBDatabase, draft: Counter, remove = false): Promise<Counter> {
  const next = { ...draft, name: draft.name.trim(), number: counterNumber(draft.number),
    id: draft.id || crypto.randomUUID(), revision: draft.revision + 1 };
  return new Promise((resolve, reject) => {
    const tx = db.transaction("counters", "readwrite");
    const store = tx.objectStore("counters");
    const read = store.get(next.id);
    let message = "تعذر حفظ التغيير على هذا الجهاز";
    read.onsuccess = () => {
      if ((read.result?.revision ?? 0) !== draft.revision) {
        message = "تغير هذا الكاونتر في تبويب آخر أعد تحميل السجل";
        tx.abort();
        return;
      }
      const write = remove ? store.delete(next.id) : store.put(next);
      write.onerror = () => {
        if (write.error?.name === "ConstraintError") message = "رقم الكاونتر مستخدم اختر رقمًا آخر";
      };
    };
    tx.onabort = () => reject(new Error(message));
    tx.oncomplete = () => resolve(next);
  });
}
