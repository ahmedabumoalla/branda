import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Counter, counterTypes } from "@/lib/aldeem/counter-definition";
import s from "./counter-definitions.module.css";

type Setting = Exclude<keyof Counter, "id" | "revision" | "type" | "priceType"> | (typeof counterTypes)[number];

const explanations = {
  number: "رقم خاص لجهاز الكاونتر يميّزه عن بقية الأجهزة، مثل 701",
  name: "اسم تعرف به الكاونتر عند اختياره، مثل كاونتر مكة - الشرائع",
  center: "الفرع أو مركز البيع الذي يتبع له هذا الكاونتر",
  priceListId: "قائمة الأسعار التي تختارها لهذا الكاونتر، مثل التجزئة أو الجملة للصنف نفسه. اختيار «بدون قائمة افتراضية» يترك الكاونتر دون قائمة محددة. يُحفظ الاختيار هنا، وتبقى أسعار البيع الفعلية كما هي حاليًا",
  sequence: "الرقم الترتيبي للكاونتر في تعريف نقاط البيع، ويمكن أن يختلف عن رقم الجهاز",
  device: "اسم جهاز الكمبيوتر الذي يعمل عليه الكاونتر لتتمكن من تمييزه عند الإعداد أو الصيانة",
  invoiceCount: "عدد الفواتير المحدد في تعريف الكاونتر وقيمته الأولية 1. هذا الرقم تدخله يدويًا ولا يحسب الفواتير المباعة",
  graceDays: "عدد الأيام الإضافية المسجّلة كمهلة لهذا الكاونتر",
  preventBackdating: "يحدد ما إذا كان المطلوب منع تسجيل فاتورة بتاريخ أسبق من يوم البيع",
  مبيعات: "اختره لجهاز مخصص لإصدار فواتير البيع",
  مرتجعات: "اختره لجهاز مخصص لتسجيل الأصناف التي يعيدها العملاء",
  "مبيعات ومرتجعات": "اختره إذا كان الجهاز نفسه مخصصًا للبيع واسترجاع المشتريات",
  fiscalStart: "أول يوم في السنة المالية المحددة لهذا الكاونتر",
  fiscalEnd: "آخر يوم في السنة المالية المحددة لهذا الكاونتر",
  lostSales: "لتحديد رغبتك في تسجيل الطلبات التي لم تتحول إلى بيع، مثل طلب صنف غير متوفر",
  customerDisplay: "يحدد أن للكاونتر شاشة مقابلة للعميل لعرض تفاصيل عملية البيع",
  receipts: "لتحديد أن الكاونتر مخصص أيضًا لتسجيل مبالغ يستلمها بسند قبض، مثل سداد عميل لمبلغ مستحق",
  payments: "لتحديد أن الكاونتر مخصص أيضًا لتسجيل مبالغ تخرج من الصندوق بسند صرف",
  exchangeVoucher: "لتحديد استخدام سند صرف لتوثيق المبلغ المصروف عند استبدال صنف",
  cashReturns: "لتحديد أن الكاونتر مخصص لرد قيمة المشتريات للعميل نقدًا عند الإرجاع",
  port: "رقم منفذ الاتصال الذي تستخدمه شاشة العميل المتصلة بجهاز الكاونتر",
  defaultSale: "طريقة الدفع المفضلة المسجّلة لهذا الكاونتر، مثل النقد أو الشبكة",
  salesMessage: "النص المخصص لعمليات البيع على هذا الكاونتر، مثل اسم الفرع أو عبارة شكر",
  returnMessage: "النص المخصص لعمليات الإرجاع، مثل تعليمات استرجاع المشتريات",
  welcomeMessage: "عبارة الترحيب المخصصة لعملاء هذا الكاونتر",
  invoicePrinter: "اسم الطابعة المخصصة لإيصالات البيع على جهاز الكاونتر",
  barcodePrinter: "اسم الطابعة المخصصة لملصقات الباركود على الأصناف",
  settlementCopies: "عدد النسخ الورقية المطلوبة من مستند تصفية عهدة الكاشير عند مطابقة وتسليم الصندوق",
  printMain: "يحدد ما إذا كنت تريد طباعة الفاتورة الرئيسية التي تجمع أصناف عملية البيع ومجموعها",
  printSlips: "يحدد ما إذا كنت تريد طباعة قصاصات منفصلة مرتبطة بعملية البيع",
  sellerCard: "لتحديد بطاقة الموظف كوسيلة تعريف البائع عند الدخول إلى الكاونتر",
  deliveryCompanies: "لتحديد أن الكاونتر يتعامل مع طلبات ترسل عن طريق شركات التوصيل",
  sellerAttendance: "لتحديد رغبتك في تتبع أوقات دخول البائع إلى الكاونتر وخروجه منه",
  searchMainPackage: "لتفضيل العبوة الرئيسية المسجّلة للصنف عند البحث عنه، مثل العلبة إذا كانت هي العبوة الأساسية",
  customerSms: "لتحديد استخدام رسالة نصية على جوال العميل لإرسال رمز التفعيل",
  saved: "اختر كاونترًا محفوظًا على هذا الجهاز لعرض تعريفه أو تعديله",
  create: "يفتح تعريفًا فارغًا لتسجيل كاونتر آخر",
  save: "يحفظ بيانات هذا الكاونتر وخياراته في المتصفح على هذا الجهاز",
  undo: "يتجاهل التعديلات التي أجريتها منذ آخر حفظ ويعيد عرض التعريف السابق",
  print: "يفتح نافذة الطباعة لطباعة بيانات تعريف الكاونتر المعروضة",
  remove: "يحذف تعريف الكاونتر المحدد من سجل هذا الجهاز بعد تأكيد الحذف",
} satisfies Record<Setting | "saved" | "create" | "save" | "undo" | "print" | "remove", string>;

export function CounterHelp({ setting, label, children }: { setting: keyof typeof explanations; label: string; children: ReactNode }) {
  return <SettingHelp label={label} explanation={explanations[setting]}>{children}</SettingHelp>;
}

export function SettingHelp({ label, explanation, children }: { label: string; explanation: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className={s.caption}>
    {children}
    <button type="button" className={s.helpArrow} aria-label={`شرح ${label}`} aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    <p className={s.explanation} id={id} hidden={!open}>{explanation}</p>
  </div>;
}
