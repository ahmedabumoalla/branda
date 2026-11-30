export type HekayaValue = number | readonly [number, number];

export type HekayaMenuItem = {
  name: string;
  price: HekayaValue;
  calories: HekayaValue | null;
  note?: string;
};

export type HekayaMenuSection = {
  id: string;
  name: string;
  page: "drinks" | "sweets";
  note?: string;
  items: readonly HekayaMenuItem[];
};

const item = (name: string, price: HekayaValue, calories: HekayaValue | null, note?: string): HekayaMenuItem =>
  note ? { name, price, calories, note } : { name, price, calories };

const hotLatte: HekayaValue = [13, 16];
const chilled: HekayaValue = [16, 18];

export const hekayaMenuSections: readonly HekayaMenuSection[] = [
  {
    id: "hot-drinks", name: "المشروبات الساخنة", page: "drinks",
    items: [
      item("اسبريسو", 10, 1),
      item("شكلاتة ساخنة", 15, 160),
      item("قهوة تركية", 12, 34),
      item("امريكانو", 12, 1),
      item("قهوة فرنسية", 12, 34),
      item("قهوة سعودية", [7, 17], null),
    ],
  },
  {
    id: "hot-latte", name: "لاتيه ساخن", page: "drinks",
    items: [
      item("زعفران لاتية", hotLatte, 120),
      item("روز لاتية", hotLatte, 205),
      item("فراولة لاتية", hotLatte, 205),
      item("سبانش لاتية", hotLatte, 330),
      item("توفي نت لاتية", hotLatte, 330),
      item("بستاشيو لاتية", hotLatte, 408),
      item("لوتس لاتية", hotLatte, 408),
      item("وايت موكا لاتية", hotLatte, 245),
      item("فانيلا لاتية", hotLatte, 330),
      item("كرميل ميكاتو", hotLatte, 245),
      item("موكا", hotLatte, 150),
      item("موكاتشينو", hotLatte, 245),
      item("بندق لاتية", hotLatte, 245),
      item("روبي لاتية", hotLatte, 330),
      item("رد فيلفت", hotLatte, 33),
    ],
  },
  {
    id: "iced-latte", name: "لاتيه بارد", page: "drinks",
    items: [
      item("لاتية", chilled, 160),
      item("زعفران", chilled, 391),
      item("روز", chilled, 391),
      item("سبانش", chilled, 391),
      item("فراولة", chilled, 391),
      item("فانيلا", chilled, 290),
      item("توفي", chilled, 266),
      item("بستاشيو", chilled, 475),
      item("لوتس", chilled, 160),
      item("نوتيلا", chilled, 391),
      item("بلو", chilled, 330),
      item("موكا", chilled, 330),
      item("وايت موكا", chilled, 330),
    ],
  },
  {
    id: "specialty-coffee", name: "القهوة المختصة", page: "drinks",
    items: [
      item("V60 فاخر", 16, 2),
      item("V60 اثيوبي", 14, 2),
      item("V60 كولمبي - سلفادور", 12, 2),
      item("V60 كلاسيك", 9, 2),
      item("لاتية", 14, 160),
      item("كابتشينو", 14, 150),
      item("كورتادو", 14, 60),
      item("فلايت وايت", 14, 60),
      item("افقاتو", 14, 16),
    ],
  },
  {
    id: "frappuccino", name: "فرابتشينو", page: "drinks",
    items: [
      item("فرابتشينو موكا", chilled, 330),
      item("ايسد كرميل ميكاتو", chilled, 330),
      item("موكا فرابتشينو بالاوريو", chilled, 432),
      item("ايس وايت تشوكلت", chilled, 432),
      item("دبل موكا ميكاتو", chilled, 330),
      item("ايس ساندويش", chilled, 432),
      item("كرميل فربتشينو", chilled, 391),
      item("لوتس فرابتشينو", chilled, 38),
    ],
  },
  {
    id: "hekaya-specials", name: "سبيشل حكاية", page: "drinks",
    items: [
      item("عوار قلب", 18, 432),
      item("عوار عيون", 18, 432),
      item("مخلوط حكاية", 18, 432),
      item("حكاية زوز", 19, 432),
      item("ايس شيكن", 19, 330),
      item("هاتونا", 19, 432),
      item("تاشيو", 19, 432),
      item("MG", 19, 330),
      item("ماتشا", 19, 25),
      item("ايس تي", 18, 8),
      item("كركدية كلاسيك", 12, 8),
      item("كركدية", 16, 15, "خوخ - رمان - توت - باشن فروت"),
    ],
  },
  {
    id: "slush", name: "سلاش", page: "drinks",
    items: [item("جميع النكهات", 18, 18)],
  },
  {
    id: "mojito", name: "موهيتو", page: "drinks",
    note: "فراولة - خوخ - بلو - رمان - ليمون - نعناع - مهيتو حكاية - توت - كرز - تفاح - جد",
    items: [
      item("موهيتو كودرد", 18, 365),
      item("موهيتو ريتا", 17, 355),
      item("موهيتو سفن", 16, 35),
    ],
  },
  {
    id: "milkshake", name: "ميلك شيك", page: "drinks",
    items: [
      item("مانجو", chilled, 432),
      item("فليك", chilled, 432),
      item("فراولة", chilled, 432),
      item("لوتس", chilled, 432),
      item("بستاشيو", chilled, 432),
      item("نوتيلا", chilled, 432),
      item("كندر", chilled, 432),
      item("رد فيلفت", chilled, 432),
      item("فانيلا", chilled, 43),
    ],
  },
  {
    id: "tea", name: "شاي", page: "drinks",
    items: [
      item("شاي كرك / كوب", [8, 26], 1),
      item("شاي حليب", [7, 20], 1),
      item("بكج الشاي", 28, 7),
      item("شاي بوعلي", 24, 40),
      item("شاي خدرة", 24, 40),
      item("كوب شاي قزاز", 9, 5),
      item("كوب شاي ورقي", 6, 5),
    ],
  },
  {
    id: "crepes", name: "الكريب", page: "sweets",
    items: [
      item("كريب مكس", 22, 369),
      item("كريب مكس فروت", 24, 291),
      item("كريب", 19, 21, "نوتيلا - لوتس - بستاشيو - موز - كندر"),
    ],
  },
  {
    id: "waffles", name: "وافل", page: "sweets",
    items: [
      item("وافل نوتيلا", 19, 290),
      item("وافل بستاشيو", 21, 269),
      item("وافل لوتس", 21, 280),
      item("وافل كندر", 21, 300),
      item("وافل مكس", 24, 360),
      item("وافل بلجيكي", 23, 370),
      item("وافل مكس فروت", 27, 380),
      item("ستيك وافل", 16, 290),
    ],
  },
  {
    id: "brownies", name: "براوني", page: "sweets",
    items: [
      item("براوني عادي", 17, 291),
      item("براوني آيس كرميل", 22, 365),
      item("براوني آيس ساندويش", 24, 40),
    ],
  },
  {
    id: "pancakes", name: "بانكيك", page: "sweets",
    items: [
      item("بانكيك مكس", 22, 238),
      item("بانكيك مكس فروت", 24, 290),
      item("بانكيك", 19, 24, "نوتيلا - بستاشيو - لوتس - كندر"),
    ],
  },
  {
    id: "cookies", name: "كوكيز", page: "sweets",
    items: [
      item("كوكيز الدلع", 22, 238),
      item("كوكيز محشي", 12, 219),
      item("كوكيز شكلت", 6, 209),
      item("كوكيز براوني", 6, 209),
      item("كوكيز رد فيلفت", 6, 209),
      item("كوكيز حساوي", 8, 238),
      item("كوكيز الكنافة بستاشو", 12, 23),
    ],
  },
  {
    id: "flowers", name: "فلاور", page: "sweets",
    items: [
      item("فلاور نوتيلا", 19, 307),
      item("فلاور بستاشيو", 21, 316),
      item("فلاور كندر", 21, 316),
      item("فلاور لوتس", 21, 316),
      item("فلاور مكس", 24, 36),
    ],
  },
  {
    id: "hekaya-signatures", name: "سفنتشر حكاية", page: "sweets",
    items: [
      item("لغويص", 24, 432),
      item("البركان", 24, 390),
      item("دلوع حكاية", 24, 340),
      item("البرنس", 24, 340),
      item("فوتشيني", 24, 219),
      item("سوشي كريب", 24, 343),
      item("كريب ساندويش", 26, 369),
      item("فالكينو", 26, 501),
      item("الملكي", 26, 340),
      item("رولات الفراولة", 26, 390),
      item("محشي دلع", 26, 470),
      item("سفنتشر بانكيك", 26, 300),
      item("الكنق", 27, 34),
    ],
  },
  {
    id: "hekaya-sweets", name: "سويتات حكاية", page: "sweets",
    items: [
      item("دونات", 8, 120),
      item("زعفران كيك", 16, 285),
      item("شيز كيك", 19, 300),
      item("كيك العسل", 16, 185),
      item("رد فيلفت كيك", 19, 340),
      item("اوريو كيك", 19, 385),
      item("فليك كيك", 19, 340),
      item("سان سباستيان", 19, 300),
      item("مولتن حكاية", 19, 285),
      item("كندر كيك", 19, 34),
      item("بيكان كيك", 19, 43),
      item("ديلوتشي اوريو", 19, 49),
      item("تشيز حكاية", 19, [150, 180], "كندر - لوتس - بيكان - نوتيلا - بستاشيو"),
    ],
  },
];

export const hekayaMenuNotes = {
  address: "طريق الجفر المركز - حي النور",
  phone: "0543643299",
  snapchat: "Coffeetales_22",
  instagram: "Mss1929",
  tagline: "حكاية أنت راويها",
} as const;
