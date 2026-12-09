export interface LorcaWork {
  slug: string;
  title: string;
  image: string;
  alt: string;
  description: string;
  sourceUrl: string;
  images: string[];
}

export const lorcaWorks: LorcaWork[] = [
  {
    slug: "light-suite",
    title: "جناح بخطوط من الضوء",
    image: "/lorca/light-suite.webp",
    alt: "غرفة نوم بدرجات برونزية وخطوط إضاءة تمتد من السقف إلى الجدار خلف السرير",
    description: "تمتد الخطوط المضيئة من السقف إلى خلفية السرير، وتنعكس على الزجاج الداكن بمحاذاة الجناح",
    sourceUrl: "https://www.youtube.com/shorts/NxsRxfA4xjo",
    images: ["/lorca/light-suite-detail.webp"],
  },
  {
    slug: "marble-lounge",
    title: "مجلس بدرجات الحجر",
    image: "/lorca/marble-lounge.webp",
    alt: "مجلس فاتح بأرضية ذات عروق حجرية ومقاعد خضراء وثريا حلقية",
    description: "تتكرر عروق الحجر في الأرضية والجدار، وتلتف المقاعد حول طاولة منخفضة تحت إضاءة حلقية",
    sourceUrl: "https://www.youtube.com/shorts/pcaSIEfBjUE",
    images: ["/lorca/marble-lounge-detail.webp"],
  },
  {
    slug: "microcement",
    title: "انحناءات المايكروسمنت",
    image: "/lorca/microcement.webp",
    alt: "سطح مايكروسمنت وجدار منحني مع تجاويف دائرية وإضاءة معلقة",
    description: "ملمس مطفأ يلتف حول التجاويف المستديرة ويمتد إلى منطقة المغسلة، وتبرز الإضاءة حدود الانحناءات",
    sourceUrl: "https://www.youtube.com/shorts/APfr8IJW7ac",
    images: ["/lorca/microcement-detail.webp", "/lorca/microcement-vanity.webp"],
  },
];
